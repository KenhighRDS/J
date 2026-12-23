"""jstack fills and rules on small hand-made candles (not market data)."""
import numpy as np
import pandas as pd

from jstack import sim
from jstack.report import stats


def bars(rows, start="2024-01-08 00:00", step=3600, spread=0.0, symbol="XAUUSD"):
    """rows of bid (open, high, low, close); the ask is the bid plus `spread`."""
    a = np.array(rows, float)
    t = (pd.Timestamp(start, tz="UTC").timestamp() + step * np.arange(len(a))).astype(np.int64)
    return sim.Bars(symbol, t, a[:, 0], a[:, 1], a[:, 2], a[:, 3], a[:, 0] + spread, a[:, 1] + spread, a[:, 2] + spread, a[:, 3] + spread, step)


def no_costs(monkeypatch):
    monkeypatch.setitem(sim.COSTS, "XAUUSD", {"comm": 0.0, "slip": 0.0})
    monkeypatch.setitem(sim.COSTS, "USDJPY", {"comm": 0.0, "slip": 0.0})


def test_long_target_and_stop_in_R(monkeypatch):
    no_costs(monkeypatch)
    B = bars([(100, 100, 100, 100), (100, 101, 99.9, 100.5), (100.5, 103.6, 100.4, 103)])
    tr = sim.Trade("x", "XAUUSD", 1, 0, 100.0, 0, 0.0, 0.5, "")
    tr, j = sim.walk(B, tr, 1, 99.5, 103.5, None, "worst", False)
    assert (tr.reason, j, round(tr.r, 6)) == ("tp", 2, 7.0)
    tr = sim.Trade("x", "XAUUSD", 1, 0, 100.0, 0, 0.0, 0.5, "")
    tr, _ = sim.walk(bars([(100, 100, 100, 100), (100, 100.2, 99.4, 99.6)]), tr, 1, 99.5, 103.5, None, "worst", False)
    assert (tr.reason, round(tr.r, 6)) == ("sl", -1.0)


def test_a_bar_with_stop_and_target_follows_the_mode(monkeypatch):
    no_costs(monkeypatch)
    B = bars([(100, 100, 100, 100), (100, 104, 99, 100)])
    for mode, want in (("worst", "sl"), ("best", "tp")):
        tr = sim.Trade("x", "XAUUSD", 1, 0, 100.0, 0, 0.0, 0.5, "")
        tr, _ = sim.walk(B, tr, 1, 99.5, 103.5, None, mode, False)
        assert tr.reason == want and tr.unsure


def test_a_gap_through_the_stop_fills_at_the_open(monkeypatch):
    no_costs(monkeypatch)
    B = bars([(100, 100, 100, 100), (100, 100.1, 99.8, 100), (98, 98.5, 97.5, 98)])
    tr = sim.Trade("x", "XAUUSD", 1, 0, 100.0, 0, 0.0, 0.5, "")
    tr, _ = sim.walk(B, tr, 1, 99.5, 103.5, None, "worst", False)
    assert (tr.reason, tr.p_out, round(tr.r, 6)) == ("sl", 98.0, -4.0)


def test_costs_come_off_every_trade():
    B = bars([(100, 100, 100, 100), (100, 103.6, 100, 103)])
    tr = sim.Trade("x", "XAUUSD", 1, 0, 100.0, 0, 0.0, 0.5, "")
    tr, _ = sim.walk(B, tr, 1, 99.5, 103.5, None, "worst", False)
    assert tr.r < 7.0 and round(tr.r, 4) == round((3.5 - sim.COSTS["XAUUSD"]["comm"] * 100) / 0.5, 4)


def test_the_spread_is_paid():
    B = bars([(100, 100, 100, 100)] * 3, spread=0.2)
    assert sim._market(B, 1, 1) == 100.2 and sim._market(B, 1, -1) == 100.0


def test_atr_breakout_follows_a_strong_close_only(monkeypatch):
    no_costs(monkeypatch)
    calm = [(100, 100.5, 99.5, 100)] * 30
    up_strong = [(100, 104, 99.8, 103.8)]
    B = bars(calm + up_strong + [(103.8, 104, 103.6, 103.9)] * 5)
    r = sim.atr_breakout(B, atr_n=10)
    assert [t.side for t in r.trades] == [1] and r.trades[0].p_in == 103.8
    weak = [(100, 104, 99.8, 101.9)]
    assert sim.atr_breakout(bars(calm + weak + [(101.9, 102, 101.8, 101.9)] * 5), atr_n=10).trades == []


def test_range_breakout_one_trade_a_day_and_out_at_the_hour(monkeypatch):
    no_costs(monkeypatch)
    # 2024-01-08 is a Monday; Bucharest is UTC+2 in winter: the 00:00-06:00 range is 22:00-04:00 UTC of the day before
    rows = [(150, 150.2, 149.8, 150)] * 6 + [(150, 150.5, 149.9, 150.4)] + [(150.4, 150.6, 150.3, 150.5)] * 20
    B = bars(rows, start="2024-01-07 22:00", symbol="USDJPY")
    r = sim.daily_range(B)
    assert len(r.trades) == 1
    t = r.trades[0]
    assert t.side == 1 and t.p_in == 150.2 and t.reason == "time"
    assert pd.Timestamp(t.t_out, unit="s", tz="UTC").tz_convert("Europe/Bucharest").hour == 21


def test_stats_in_R_and_percent():
    tr = [sim.Trade("x", "X", 1, 0, 1, 86400 * 365, 1, 1, "tp", r=2.0), sim.Trade("x", "X", 1, 0, 1, 86400 * 365, 1, 1, "sl", r=-1.0)]
    s = stats(tr, risk_pct=1.0)
    assert (s["trades"], s["pf"], s["total_r"], s["max_dd_r"]) == (2, 2.0, 1.0, 1.0)
    assert s["net_pct"] == round(100 * (1.02 * 0.99 - 1), 1)


def test_minute_replay_decides_what_the_hour_could_not(monkeypatch):
    no_costs(monkeypatch)
    from jstack.settle import replay
    # one hour bar touched both 99.5 (stop) and 103.6 (target); the minutes show the target came first
    H = bars([(100, 100, 100, 100), (100, 103.6, 99.4, 100)])
    tr = sim.Trade("x", "XAUUSD", 1, int(H.t[1]), 100.0, 0, 0.0, 0.5, "",
                   plan={"fill": "market", "sl_pct": 0.005, "tp_pct": 0.035, "t_exit": None, "trail": None})
    tr, _ = sim.walk(H, tr, 1, 99.5, 103.5, None, "worst", False)
    assert tr.unsure and tr.reason == "sl"
    mins = [(100, 100.1, 99.9, 100)] * 10 + [(100, 103.6, 100, 103.5)] + [(103.5, 103.5, 99.4, 99.6)] + [(99.6, 99.7, 99.5, 99.6)] * 48
    M = bars(mins, start=pd.Timestamp(H.t[1], unit="s", tz="UTC").strftime("%Y-%m-%d %H:%M"), step=60)
    t2 = replay(tr, M)
    assert (t2.reason, t2.unsure, round(t2.r, 6)) == ("tp", False, 7.0)


def test_hour_bars_are_built_from_minutes(tmp_path, monkeypatch):
    t0 = int(pd.Timestamp("2024-01-08", tz="UTC").timestamp())
    t = t0 + 60 * np.arange(120)
    bid = np.column_stack([100 + np.arange(120), 101 + np.arange(120), 99 + np.arange(120), 100.5 + np.arange(120)])
    (tmp_path / "m1" / "XAUUSD").mkdir(parents=True)
    np.savez(tmp_path / "m1" / "XAUUSD" / "2024-01.npz", t=t, bid=bid, ask=bid + 0.3)
    monkeypatch.setattr(sim, "ROOT", tmp_path)
    H = sim.load("XAUUSD")
    assert list(H.t) == [t0, t0 + 3600]
    assert (H.bo[0], H.bh[0], H.bl[0], H.bc[0]) == (100, 160, 99, 159.5)
    assert H.ao[1] == 160.3


def test_fetch_asks_for_the_right_side(monkeypatch):
    from jstack import fetch
    seen = []
    monkeypatch.setattr(fetch, "_get", lambda q: seen.append(q["offer_side"]) or "_cb([])")
    fetch._piece("XAUUSD", "BID", 0)
    fetch._piece("XAUUSD", "ASK", 0)
    assert seen == ["B", "A"]


def test_build_refuses_an_ask_equal_to_the_bid(tmp_path, monkeypatch):
    import pytest
    from jstack import fetch
    monkeypatch.setattr(fetch, "ROOT", tmp_path)
    a = np.column_stack([60.0 * np.arange(5), np.full((5, 4), 100.0)])
    for side in ("BID", "ASK"):
        (tmp_path / "raw" / "XAUUSD" / side).mkdir(parents=True)
        np.save(tmp_path / "raw" / "XAUUSD" / side / "0.npy", a)
    with pytest.raises(RuntimeError, match="spread"):
        fetch.build("XAUUSD")
