"""parity.py on a hand-made tester CSV (not market data)."""
import pandas as pd

from jstack import parity
from jstack.parity import Entry


def utc(s):
    return int(pd.Timestamp(s, tz="UTC").timestamp())


CSV = """open_time,side,entry,close_time,close_price,reason,profit,r
2024.01.08 10:00:00,buy,2040.10,2024.01.08 15:12:00,2060.50,tp,40.80,2.00
2024.01.09 04:30:00,sell,2030.00,2024.01.09 06:00:00,2040.15,sl,-20.30,-1.00
2024.07.02 16:59:00,buy,2330.00,2024.07.02 20:00:00,2341.50,trail,21.90,0.94
2024.07.03 09:00:00,sell,2340.00,2024.07.03 11:00:00,2351.70,sl,-23.40,-1.00
"""


def test_server_clock_to_utc_follows_new_york_summer_time():
    assert parity.server_to_utc("2024.01.08 10:00:00") == utc("2024-01-08 08:00")   # winter: UTC+2
    assert parity.server_to_utc("2024.07.02 16:59:00") == utc("2024-07-02 13:59")   # summer: UTC+3


def test_reads_the_ea_csv(tmp_path):
    p = tmp_path / "t.csv"; p.write_text(CSV)
    ea = parity.read_ea(str(p))
    assert [(e.side, e.r) for e in ea] == [(1, 2.0), (-1, -1.0), (1, 0.94), (-1, -1.0)]
    assert ea[1].t_in == utc("2024-01-09 02:30")


def test_known_result(tmp_path):
    p = tmp_path / "t.csv"; p.write_text(CSV)
    ea = parity.read_ea(str(p))
    js = [Entry(utc("2024-01-08 08:20"), 1, 2.0),      # same hour and side: match
          Entry(utc("2024-01-09 02:05"), -1, -1.0),     # match
          Entry(utc("2024-07-02 13:00"), 1, 1.0),       # match (13:59 UTC is in the 13:00 hour)
          Entry(utc("2024-07-03 06:00"), 1, -1.0)]      # wrong side: no match
    res = parity.compare(ea, js)
    assert (res["ea_trades"], res["jstack_trades"], res["matched"]) == (4, 4, 3)
    assert res["match_rate"] == 0.75 and not res["match_ok"]
    assert res["count_ok"]
    assert res["ea_pf"] == 1.47 and res["jstack_pf"] == 1.5 and res["pf_ok"]
    assert not res["ok"]


def test_within_tolerance_and_count_out_of_it():
    js = [Entry(3600 * k, 1 if k % 2 else -1, 1.0 if k % 3 else -1.0) for k in range(1, 101)]
    assert parity.compare(list(js), js)["ok"]
    res = parity.compare(js[:94], js)   # 6% fewer trades
    assert not res["count_ok"] and not res["ok"]
