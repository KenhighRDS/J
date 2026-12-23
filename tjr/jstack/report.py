"""Numbers for a list of trades, in R and in % of the account at a fixed risk per trade.

    python -m jstack.report            # every strategy at the video's settings: worst and best case on hour bars, then
                                       # settled on minute bars (the result to believe)
"""
from __future__ import annotations

import argparse
import json
import math
from dataclasses import asdict

import numpy as np
import pandas as pd

from .settle import settle
from .sim import STRATEGIES, Trade, load

SPLIT = "2022-01-01"      # settings may be chosen on the years before; the years after are looked at, not tuned on
VIDEO_END = "2026-10-01"  # the video's backtests end here: what follows is new to its author too


def stats(trades: list[Trade], risk_pct: float = 0.5) -> dict:
    """Count, win rate, profit factor, average and total R, the worst drawdown in R, and the same in % of the account
    when every trade risks `risk_pct`% of it (compounded)."""
    r = np.array([t.r for t in trades], dtype=float)
    if len(r) == 0:
        return {"trades": 0}
    eq_r = np.cumsum(r)
    dd_r = float(np.max(np.maximum.accumulate(np.concatenate([[0.0], eq_r]))[1:] - eq_r)) if len(r) else 0.0
    acct = np.cumprod(1 + r * risk_pct / 100)
    peak = np.maximum.accumulate(np.concatenate([[1.0], acct]))[1:]
    years = max(1e-9, (trades[-1].t_out - trades[0].t_in) / (365.25 * 86400))
    gain = r[r > 0].sum()
    loss = -r[r < 0].sum()
    return {
        "trades": int(len(r)),
        "per_year": round(len(r) / years, 1),
        "win_pct": round(100 * float((r > 0).mean()), 1),
        "pf": round(gain / loss, 2) if loss > 0 else math.inf,
        "avg_r": round(float(r.mean()), 3),
        "total_r": round(float(r.sum()), 1),
        "max_dd_r": round(dd_r, 1),
        "net_pct": round(100 * (acct[-1] - 1), 1),
        "max_dd_pct": round(100 * float(np.max(1 - acct / peak)), 1),
        "unsure_pct": round(100 * float(np.mean([t.unsure for t in trades])), 1),
    }


def shuffled_dd(trades: list[Trade], risk_pct: float = 0.5, n: int = 2000, seed: int = 7) -> dict:
    """The same trades in random orders: the drawdown a different luck of the order would have given (median, 95th)."""
    r = np.array([t.r for t in trades], dtype=float) * risk_pct / 100
    if len(r) == 0:
        return {}
    rng = np.random.default_rng(seed)
    dds = []
    for _ in range(n):
        acct = np.cumprod(1 + rng.permutation(r))
        dds.append(float(np.max(1 - acct / np.maximum.accumulate(np.concatenate([[1.0], acct]))[1:])))
    return {"dd_median_pct": round(100 * float(np.median(dds)), 1), "dd_95_pct": round(100 * float(np.percentile(dds, 95)), 1)}


def by_year(trades: list[Trade]) -> dict[int, float]:
    s = pd.Series([t.r for t in trades], index=pd.to_datetime([t.t_out for t in trades], unit="s", utc=True))
    return {int(y): round(float(v), 1) for y, v in s.groupby(s.index.year).sum().items()}


def split(trades: list[Trade], at: str) -> tuple[list[Trade], list[Trade]]:
    cut = pd.Timestamp(at, tz="UTC").timestamp()
    return [t for t in trades if t.t_in < cut], [t for t in trades if t.t_in >= cut]


def run(name: str, mode: str = "worst", symbol: str | None = None, **kw) -> tuple[list[Trade], dict]:
    """The strategy's trades from 2016 on (the months before only warm the indicators up). mode "minutes": found on
    hour bars, then every trade an hour could not decide (and every trailing one) replayed on minute bars.
    symbol: run it on another market than the one it was made for."""
    sym, fn = STRATEGIES[name]
    sym = symbol or sym
    r = fn(load(sym), mode="worst" if mode == "minutes" else mode, **kw)
    info = {}
    if mode == "minutes":
        r, info = settle(r, load(sym, "m1"))
    start = pd.Timestamp("2016-01-01", tz="UTC").timestamp()
    return [t for t in r.trades if t.t_in >= start], info


def daily_move(symbol: str, start: str = "2016-01-01", end: str = SPLIT) -> float:
    """Median day's high-to-low as a share of the price, over [start, end) (the tuning years only by default)."""
    B = load(symbol, start=start, end=end)
    d = pd.DataFrame({"h": B.bh, "l": B.bl, "c": B.bc}, index=pd.to_datetime(B.t, unit="s", utc=True))
    day = d.resample("1D").agg({"h": "max", "l": "min", "c": "last"}).dropna()
    return float(((day.h - day.l) / day.c).median())


def donchian_scaled(symbol: str, mode: str = "minutes") -> tuple[list[Trade], dict, float]:
    """Donchian on `symbol` with stop, target and trail stretched by its daily move relative to gold's (2016-2021)."""
    k = daily_move(symbol) / daily_move("XAUUSD")
    kw = {"sl": 0.005 * k, "tp": 0.01 * k, "trail_start": 0.005 * k, "trail_dist": 0.001 * k}
    tr, info = run("donchian", mode, symbol=symbol, **kw)
    return tr, info, k


def summary(name: str, mode: str = "worst", risk_pct: float = 0.5, **kw) -> dict:
    sym = STRATEGIES[name][0]
    trades, info = run(name, mode, **kw)
    tune, look = split(trades, SPLIT)
    video, after = split(trades, VIDEO_END)
    return {"strategy": name, "symbol": sym, "mode": mode, "settings": kw, "replayed": info, "all": stats(video, risk_pct),
            "2016-2021": stats(tune, risk_pct), "2022-on": stats([t for t in look if t.t_in < pd.Timestamp(VIDEO_END, tz="UTC").timestamp()], risk_pct),
            "after_video": stats(after, risk_pct), "shuffled": shuffled_dd(video, risk_pct), "years": by_year(video)}


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("names", nargs="*", default=list(STRATEGIES))
    ap.add_argument("--risk", type=float, default=0.5)
    ap.add_argument("--modes", default="worst,best,minutes")
    a = ap.parse_args(argv)
    for n in a.names:
        for mode in a.modes.split(","):
            print(json.dumps(summary(n, mode, a.risk)))


if __name__ == "__main__":
    main()
