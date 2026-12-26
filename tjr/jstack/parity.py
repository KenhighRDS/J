"""Gold Breakout parity: the EA's trades in the MT5 Strategy Tester against jstack's `donchian` on the same months.

    python -m jstack.parity <J_GoldBreakout_trades.csv> [--symbol XAUUSD] [--hours-only]

The CSV is what J_GoldBreakout.mq5 writes in tester mode (common files folder), one closed trade per line:
    open_time,side,entry,close_time,close_price,reason,profit,r
with times on the MT5 server clock ("2024.03.05 14:00:00"), taken here as UTC+2, or UTC+3 while New York is on
summer time (the usual gold broker clock, the same one jstack's "server" range strategies use).

Tolerance (from the spec): trade count within 5%, at least 90% of entries matching in hour and side, profit factor
within 0.05. Backtest only: neither side of this comparison is a live track record.
"""
from __future__ import annotations

import argparse
import csv
import math
from collections import Counter
from dataclasses import dataclass

import pandas as pd

COUNT_TOL, MATCH_MIN, PF_TOL = 0.05, 0.90, 0.05


@dataclass
class Entry:
    t_in: int    # UTC epoch seconds
    side: int    # +1 buy, -1 sell
    r: float     # result in R


def server_to_utc(stamp: str) -> int:
    """An MT5 server time ("2024.03.05 14:00:00") as UTC epoch seconds (UTC+2, UTC+3 in New York summer time)."""
    local = pd.Timestamp(stamp.replace(".", "-", 2))
    guess = (local - pd.Timedelta(hours=2)).tz_localize("UTC")
    summer = guess.tz_convert("America/New_York").dst().total_seconds() > 0
    return int((local - pd.Timedelta(hours=3 if summer else 2)).tz_localize("UTC").timestamp())


def read_ea(path: str) -> list[Entry]:
    with open(path, newline="", encoding="utf-8-sig") as f:
        return [Entry(server_to_utc(row["open_time"]), 1 if row["side"].strip().lower() == "buy" else -1, float(row["r"]))
                for row in csv.DictReader(f)]


def pf(rs: list[float]) -> float:
    gain = sum(r for r in rs if r > 0)
    loss = -sum(r for r in rs if r < 0)
    return round(gain / loss, 2) if loss > 0 else math.inf


def compare(ea: list[Entry], js: list[Entry]) -> dict:
    """Count, entries matching in (UTC hour, side), and profit factor for both, with the verdict for each tolerance.
    Each entry matches at most once; the match rate is over the larger of the two counts, so missing and extra trades
    both lower it."""
    key = lambda e: (e.t_in // 3600, e.side)  # noqa: E731
    matched = sum((Counter(map(key, ea)) & Counter(map(key, js))).values())
    n_ea, n_js = len(ea), len(js)
    rate = matched / max(n_ea, n_js) if max(n_ea, n_js) else 1.0
    pf_ea, pf_js = pf([e.r for e in ea]), pf([e.r for e in js])
    count_ok = n_js > 0 and abs(n_ea - n_js) / n_js <= COUNT_TOL
    pf_ok = (math.isinf(pf_ea) and math.isinf(pf_js)) or abs(pf_ea - pf_js) <= PF_TOL
    return {"ea_trades": n_ea, "jstack_trades": n_js, "count_ok": count_ok,
            "matched": matched, "match_rate": round(rate, 3), "match_ok": rate >= MATCH_MIN,
            "ea_pf": pf_ea, "jstack_pf": pf_js, "pf_ok": pf_ok, "ok": count_ok and rate >= MATCH_MIN and pf_ok}


def jstack_entries(symbol: str, start: int, end: int, mode: str) -> list[Entry]:
    from jstack.report import run   # needs the downloaded market data, so only loaded when comparing for real
    trades, _ = run("donchian", mode, symbol=symbol)
    return [Entry(t.t_in, t.side, t.r) for t in trades if start <= t.t_in < end]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("csv")
    ap.add_argument("--symbol", default="XAUUSD")
    ap.add_argument("--hours-only", action="store_true", help="jstack on hour bars only (fast, less exact than minutes)")
    a = ap.parse_args()
    ea = read_ea(a.csv)
    if not ea:
        raise SystemExit("no trades in the CSV")
    # the months the tester covered: from the first entry's month to the end of the last entry's month
    first = pd.Timestamp(min(e.t_in for e in ea), unit="s", tz="UTC")
    last = pd.Timestamp(max(e.t_in for e in ea), unit="s", tz="UTC")
    start = int(first.normalize().replace(day=1).timestamp())
    end = int((last.normalize().replace(day=1) + pd.offsets.MonthBegin(1)).timestamp())
    res = compare(ea, jstack_entries(a.symbol, start, end, "worst" if a.hours_only else "minutes"))
    span = f"{first:%Y-%m} to {last:%Y-%m}"
    print(f"Gold Breakout parity, {span} (backtests, not live results)")
    print(f"  trades        EA {res['ea_trades']:>5}   jstack {res['jstack_trades']:>5}   {'ok' if res['count_ok'] else 'OUT (5%)'}")
    print(f"  entries match {res['matched']} = {res['match_rate']:.1%}   {'ok' if res['match_ok'] else 'OUT (90%)'}")
    print(f"  profit factor EA {res['ea_pf']}   jstack {res['jstack_pf']}   {'ok' if res['pf_ok'] else 'OUT (0.05)'}")
    print("  WITHIN TOLERANCE" if res["ok"] else "  OUTSIDE TOLERANCE: explain or fix before members get the channel")


if __name__ == "__main__":
    main()
