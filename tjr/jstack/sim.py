"""The five strategies and the fills they get, on bid/ask candles.

Signals read bid prices (what an MT5 chart shows). A buy fills at the ask and is closed at the bid; a sell the other
way round, so the spread Dukascopy recorded is paid on every trade. On top of it: a commission per round trip and a
slippage on every stop (entry stops and stop losses), as a share of the price (see COSTS).

Results are in R: the profit or loss of a trade divided by the distance from its entry to its first stop. Sizing is
applied later (report.py), so one strategy cannot look better than another by trading bigger.

When the candles are an hour long, a bar that reaches both the stop and the target (or the entry and the stop) does
not say which came first. `mode="worst"` takes the stop, `mode="best"` the target; minute candles settle it.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1] / "data" / "dukascopy"

# round-trip commission and per-stop slippage, as a share of the price (a raw-spread account at about $7 a lot)
COSTS = {
    "XAUUSD": {"comm": 0.00004, "slip": 0.00002},
    "USDJPY": {"comm": 0.00007, "slip": 0.00002},
    "USA500IDXUSD": {"comm": 0.00002, "slip": 0.00002},
    "XAGUSD": {"comm": 0.00005, "slip": 0.00003},
    **{fx: {"comm": 0.00007, "slip": 0.00002} for fx in ("EURUSD", "GBPUSD", "GBPJPY", "AUDUSD", "USDCAD")},
    **{ix: {"comm": 0.00002, "slip": 0.00002} for ix in ("USA30IDXUSD", "USATECHIDXUSD", "DEUIDXEUR")},
    "LIGHTCMDUSD": {"comm": 0.00004, "slip": 0.00003},
    # Bybit perpetuals: 0.055% taker fee each way (a stop entry and a stop exit both take)
    **{c: {"comm": 0.0011, "slip": 0.0002} for c in ("BTCUSD", "ETHUSD", "ETHUSDT", "BTCUSDT")},
}


# Traded on Bybit perpetuals, whose spread is a tick: the mid price is used and the cost is the fee in COSTS
# (Dukascopy's own crypto spread is 50-150 times wider and would count the cost twice).
MID_ONLY = {"BTCUSD", "ETHUSD"}


@dataclass
class Bars:
    symbol: str
    t: np.ndarray  # bar open time, seconds since 1970 (UTC)
    bo: np.ndarray
    bh: np.ndarray
    bl: np.ndarray
    bc: np.ndarray
    ao: np.ndarray
    ah: np.ndarray
    al: np.ndarray
    ac: np.ndarray
    step: int  # seconds per bar

    def __len__(self) -> int:
        return len(self.t)

    def local(self, tz: str) -> pd.DatetimeIndex:
        return pd.to_datetime(self.t, unit="s", utc=True).tz_convert(tz)


def load(symbol: str, tf: str = "h1", start: str | None = None, end: str | None = None) -> Bars:
    """Bid/ask bars from the minute files. tf "h1": hour bars built from those minutes (UTC hours, which are also whole
    hours on an MT5 server clock); "m1": the minutes themselves."""
    files = sorted((ROOT / "m1" / symbol).glob("*.npz")) or sorted((ROOT.parent / "binance" / "m1" / symbol).glob("*.npz"))
    if not files:
        raise FileNotFoundError(f"no minute data for {symbol}: run python -m jstack.fetch {symbol}")
    parts = [np.load(f) for f in files]
    t = np.concatenate([p["t"] for p in parts])
    bid = np.concatenate([p["bid"] for p in parts])
    ask = np.concatenate([p["ask"] for p in parts])
    keep = np.ones(len(t), bool)
    if start:
        keep &= t >= pd.Timestamp(start, tz="UTC").timestamp()
    if end:
        keep &= t < pd.Timestamp(end, tz="UTC").timestamp()
    t, bid, ask = t[keep], bid[keep], ask[keep]
    if symbol in MID_ONLY:
        bid = ask = (bid + ask) / 2
    if tf == "m1":
        return Bars(symbol, t, *bid.T, *ask.T, 60)
    hour = t // 3600
    first = np.r_[0, np.flatnonzero(np.diff(hour)) + 1]
    last = np.r_[first[1:] - 1, len(t) - 1]

    def agg(x: np.ndarray) -> list[np.ndarray]:
        return [x[first, 0], np.maximum.reduceat(x[:, 1], first), np.minimum.reduceat(x[:, 2], first), x[last, 3]]

    return Bars(symbol, hour[first] * 3600, *agg(bid), *agg(ask), 3600)


@dataclass
class Trade:
    strategy: str
    symbol: str
    side: int  # +1 long, -1 short
    t_in: int
    p_in: float
    t_out: int
    p_out: float
    risk: float  # price distance entry -> first stop
    reason: str  # sl, tp, time, trail, end
    r: float = 0.0  # result in R, costs included
    unsure: bool = False  # an hour bar could not tell the order of events; the result follows `mode`
    plan: dict | None = None  # how it was entered and managed, so settle.py can replay it on minute bars


@dataclass
class Run:
    trades: list[Trade] = field(default_factory=list)


def wilder_atr(B: Bars, n: int) -> np.ndarray:
    """ATR on bid candles, Wilder's smoothing; value i uses bars up to and including i."""
    prev = np.roll(B.bc, 1)
    prev[0] = B.bc[0]
    tr = np.maximum(B.bh - B.bl, np.maximum(abs(B.bh - prev), abs(B.bl - prev)))
    out = np.full(len(tr), np.nan)
    if len(tr) < n:
        return out
    out[n - 1] = tr[:n].mean()
    for i in range(n, len(tr)):
        out[i] = out[i - 1] + (tr[i] - out[i - 1]) / n
    return out


def _close(tr: Trade, B: Bars, j: int, price: float, reason: str, t: int | None = None) -> Trade:
    c = COSTS[B.symbol]
    if reason in ("sl", "trail"):
        price -= tr.side * c["slip"] * price  # a stop fills a little worse
    tr.t_out, tr.p_out, tr.reason = int(B.t[j] if t is None else t), price, reason
    tr.r = (tr.side * (tr.p_out - tr.p_in) - c["comm"] * tr.p_in) / tr.risk
    return tr


def walk(B: Bars, tr: Trade, i: int, stop: float, target: float | None, t_exit: int | None, mode: str,
         entry_in_bar: bool, trail: tuple[float, float] | None = None) -> tuple[Trade, int]:
    """Carry an open trade from bar i (the bar it was filled in) to its exit. Returns the trade and the exit bar.

    entry_in_bar: the fill happened inside bar i (a stop entry), so its high and low may come from before the fill.
    trail: (start, distance) as shares of the entry price: once the best price is `start` away, the stop follows it
           at `distance` (applied from the next bar).
    """
    long = tr.side > 0
    peak = tr.p_in
    n = len(B)
    j = i
    while j < n:
        if t_exit is not None and B.t[j] >= t_exit and j > i:
            return _close(tr, B, j, B.bo[j] if long else B.ao[j], "time"), j
        # the side a long is closed at is the bid, a short at the ask
        o, h, lo = (B.bo[j], B.bh[j], B.bl[j]) if long else (B.ao[j], B.ah[j], B.al[j])
        first = j == i
        if not first:
            if (long and o <= stop) or (not long and o >= stop):
                return _close(tr, B, j, o, "sl" if stop == tr.p_in - tr.side * tr.risk else "trail"), j
            if target is not None and ((long and o >= target) or (not long and o <= target)):
                return _close(tr, B, j, o, "tp"), j
        hit_sl = lo <= stop if long else h >= stop
        hit_tp = target is not None and (h >= target if long else lo <= target)
        if first and entry_in_bar and hit_sl:
            # the stop may have been touched before the entry (a breakout from the far side of a range): unknowable on hours
            tr.unsure = True
            if mode == "best":
                hit_sl = False
        if hit_sl and hit_tp:
            tr.unsure = True
            if mode == "best":
                hit_sl = False
            else:
                hit_tp = False
        if hit_sl:
            return _close(tr, B, j, stop, "sl" if stop == tr.p_in - tr.side * tr.risk else "trail"), j
        if hit_tp:
            return _close(tr, B, j, target, "tp"), j
        if trail is not None:
            peak = max(peak, h) if long else min(peak, lo)
            if tr.side * (peak - tr.p_in) >= trail[0] * tr.p_in:
                ns = peak - tr.side * trail[1] * tr.p_in
                stop = max(stop, ns) if long else min(stop, ns)
        j += 1
    return _close(tr, B, n - 1, B.bc[n - 1] if long else B.ac[n - 1], "end"), n - 1


def _market(B: Bars, i: int, side: int) -> float:
    return B.ao[i] if side > 0 else B.bo[i]


# ---------------------------------------------------------------- 1. ATR candle breakout (gold)

def atr_breakout(B: Bars, mult: float = 2.5, atr_n: int = 200, strong: float = 0.25, sl: float = 0.005, tp: float = 0.035,
                 mode: str = "worst") -> Run:
    """An hour candle longer than `mult` x ATR(atr_n) of the bars before it, closing in its top (bottom) `strong` share:
    buy (sell) at the next open. Stop `sl`, target `tp`, as shares of the entry."""
    atr = wilder_atr(B, atr_n)
    run, i, n = Run(), atr_n + 1, len(B)
    while i < n - 1:
        rng = B.bh[i] - B.bl[i]
        if rng > mult * atr[i - 1] and rng > 0:
            pos = (B.bc[i] - B.bl[i]) / rng
            side = 1 if pos >= 1 - strong else -1 if pos <= strong else 0
            if side:
                e = _market(B, i + 1, side)
                tr = Trade("atr_breakout", B.symbol, side, int(B.t[i + 1]), e, 0, 0.0, sl * e, "",
                           plan={"fill": "market", "sl_pct": sl, "tp_pct": tp, "t_exit": None, "trail": None})
                tr, j = walk(B, tr, i + 1, e - side * sl * e, e + side * tp * e, None, mode, False)
                run.trades.append(tr)
                i = j + 1
                continue
        i += 1
    return run


# ---------------------------------------------------------------- 2 and 5. range breakouts (USDJPY)

def _days(B: Bars, tz: str) -> pd.DataFrame:
    """Each bar's local day, hour and weekday. tz "server": the usual MT5 server clock, UTC+2 and UTC+3 while New York
    is on summer time (so New York's 17:00 close is midnight)."""
    if tz == "server":
        utc = B.local("UTC")
        summer = np.array([x.dst().total_seconds() > 0 for x in B.local("America/New_York")])
        loc = utc + pd.to_timedelta(np.where(summer, 3, 2), unit="h")
    else:
        loc = B.local(tz)
    return pd.DataFrame({"i": np.arange(len(B)), "day": loc.date, "hour": loc.hour + loc.minute / 60.0, "wd": loc.weekday})


def range_breakout(B: Bars, tz: str, r_from: float, r_to: float, out: float, name: str, once: bool = True,
                   mode: str = "worst") -> Run:
    """High and low of [r_from, r_to) local time (tz); after r_to, a buy stop at the high and a sell stop at the low.
    The stop is the other side of the range; whatever is open at `out` local time is closed. `once`: one trade a day."""
    d = _days(B, tz)
    run = Run()
    for day, g in d.groupby("day", sort=True):
        if g.wd.iloc[0] >= 5:
            continue
        rng = g[(g.hour >= r_from) & (g.hour < r_to)]
        after = g[(g.hour >= r_to) & (g.hour < out)]
        if len(rng) < max(1, int((r_to - r_from) * 3600 / B.step * 0.8)) or after.empty:
            continue  # a range with missing bars is no range
        hi, lo = B.bh[rng.i].max(), B.bl[rng.i].min()
        if hi <= lo:
            continue
        end_rows = g[g.hour >= out]
        t_exit = int(B.t[end_rows.i.iloc[0]]) if len(end_rows) else int(B.t[after.i.iloc[-1]] + B.step)
        k = int(after.i.iloc[0])
        last = int(after.i.iloc[-1])
        while k <= last:
            up = B.ah[k] >= hi   # a buy stop triggers on the ask
            dn = B.bl[k] <= lo   # a sell stop on the bid
            if up and dn:
                # both sides in one bar: on hours the first is unknown; take the one nearer the open
                up = (hi - B.ao[k]) <= (B.bo[k] - lo)
                dn = not up
            if not (up or dn):
                k += 1
                continue
            side = 1 if up else -1
            c = COSTS[B.symbol]["slip"]
            if side > 0:
                e = max(hi, B.ao[k]) * (1 + c)
                stop = lo
            else:
                e = min(lo, B.bo[k]) * (1 - c)
                stop = hi
            if side * (e - stop) <= 0:
                k += 1
                continue
            tr = Trade(name, B.symbol, side, int(B.t[k]), e, 0, 0.0, abs(e - stop), "",
                       plan={"fill": "range", "hi": hi, "lo": lo, "t_exit": t_exit, "trail": None})
            tr, j = walk(B, tr, k, stop, None, t_exit, mode, True)
            run.trades.append(tr)
            if once:
                break
            k = j + 1
    return run


def daily_range(B: Bars, mode: str = "worst", **kw) -> Run:
    """2. Six hours to 06:00 Bucharest, out 21:00 Bucharest."""
    p = {"r_from": 0.0, "r_to": 6.0, "out": 21.0} | kw
    return range_breakout(B, "Europe/Bucharest", p["r_from"], p["r_to"], p["out"], "daily_range", p.get("once", True), mode)


def range_0306(B: Bars, mode: str = "worst", **kw) -> Run:
    """5. 03:00-06:00 server time, out 18:00 server time."""
    p = {"r_from": 3.0, "r_to": 6.0, "out": 18.0} | kw
    return range_breakout(B, "server", p["r_from"], p["r_to"], p["out"], "range_0306", p.get("once", True), mode)


# ---------------------------------------------------------------- 3. Donchian channel scalper (gold)

def donchian(B: Bars, n: int = 175, sl: float = 0.005, tp: float = 0.01, trail_start: float = 0.005, trail_dist: float = 0.001,
             mode: str = "worst") -> Run:
    """Highest high / lowest low of the `n` hour bars before; a stop entry at either. Stop `sl`, target `tp`; after a
    move of `trail_start` the stop trails at `trail_dist` (shares of the entry)."""
    hh = pd.Series(B.bh).rolling(n).max().shift(1).to_numpy()
    ll = pd.Series(B.bl).rolling(n).min().shift(1).to_numpy()
    run, i, nb = Run(), n + 1, len(B)
    c = COSTS[B.symbol]["slip"]
    while i < nb:
        up = B.ah[i] >= hh[i] and B.ao[i] < hh[i]
        dn = B.bl[i] <= ll[i] and B.bo[i] > ll[i]
        if up or dn:
            side = 1 if up else -1
            e = (hh[i] * (1 + c)) if side > 0 else (ll[i] * (1 - c))
            tr = Trade("donchian", B.symbol, side, int(B.t[i]), e, 0, 0.0, sl * e, "",
                       plan={"fill": "stop", "level": hh[i] if side > 0 else ll[i], "sl_pct": sl, "tp_pct": tp, "t_exit": None,
                             "trail": (trail_start, trail_dist)})
            tr, j = walk(B, tr, i, e - side * sl * e, e + side * tp * e, None, mode, True, (trail_start, trail_dist))
            run.trades.append(tr)
            i = j + 1
            continue
        i += 1
    return run


# ---------------------------------------------------------------- 4. 4H failed-break retest (S&P 500)

def failed_break(B: Bars, atr_n: int = 14, sl_atr: float = 4.0, mode: str = "worst") -> Run:
    """The 02:00-06:00 New York range. A bar that trades beyond one side and closes back inside is a failed break;
    between 10:00 and 14:00 New York, a return to that side is faded (sell at the high, buy at the low). Stop
    `sl_atr` x ATR(atr_n) on hours, target half that distance. Whatever is open at 16:00 New York is closed."""
    atr = wilder_atr(B, atr_n)
    d = _days(B, "America/New_York")
    run = Run()
    for day, g in d.groupby("day", sort=True):
        if g.wd.iloc[0] >= 5:
            continue
        rng = g[(g.hour >= 2) & (g.hour < 6)]
        if len(rng) < max(1, int(4 * 3600 / B.step * 0.8)):
            continue
        hi, lo = B.bh[rng.i].max(), B.bl[rng.i].min()
        swept_hi = swept_lo = False
        for k, hour in zip(g.i[(g.hour >= 6) & (g.hour < 14)], g.hour[(g.hour >= 6) & (g.hour < 14)]):
            k = int(k)
            if hour >= 10 and (swept_hi or swept_lo):
                side = 0
                if swept_hi and B.bh[k] >= hi and B.bo[k] < hi:
                    side, e = -1, hi
                elif swept_lo and B.al[k] <= lo and B.ao[k] > lo:
                    side, e = 1, lo
                if side and not np.isnan(atr[k - 1]):
                    dist = sl_atr * atr[k - 1]
                    end_rows = g[g.hour >= 16]
                    t_exit = int(B.t[end_rows.i.iloc[0]]) if len(end_rows) else None
                    tr = Trade("failed_break", B.symbol, side, int(B.t[k]), e, 0, 0.0, dist, "",
                               plan={"fill": "limit", "level": e, "dist": dist, "t_exit": t_exit, "trail": None})
                    tr, _ = walk(B, tr, k, e - side * dist, e + side * dist / 2, t_exit, mode, True)
                    run.trades.append(tr)
                    break
            if B.bh[k] > hi and B.bc[k] < hi:
                swept_hi = True
            if B.bl[k] < lo and B.bc[k] > lo:
                swept_lo = True
    return run


STRATEGIES = {
    "atr_breakout": ("XAUUSD", atr_breakout),
    "daily_range": ("USDJPY", daily_range),
    "donchian": ("XAUUSD", donchian),
    "failed_break": ("USA500IDXUSD", failed_break),
    "range_0306": ("USDJPY", range_0306),
}
