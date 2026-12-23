"""Settings next to the video's, and the strategies together.

    python -m jstack.sweep grid atr_breakout      # each setting moved up and down: does the edge hold, or is it one lucky value?
    python -m jstack.sweep mix                    # the strategies' monthly results side by side: how alike are they, and the mix

Every sweep is scored on 2016-2021 only, and shows 2022 to Sep 2026 next to it for reading, never for choosing.
"""
from __future__ import annotations

import argparse
import itertools
import json

import numpy as np
import pandas as pd

from .report import SPLIT, VIDEO_END, stats
from .sim import STRATEGIES, load

GRIDS = {
    "atr_breakout": {"mult": [2.0, 2.25, 2.5, 2.75, 3.0], "atr_n": [100, 150, 200, 300], "strong": [0.2, 0.25, 0.33], "tp": [0.02, 0.035, 0.05]},
    "daily_range": {"r_from": [0.0, 1.0, 2.0, 3.0], "out": [17.0, 19.0, 21.0, 23.0]},
    "range_0306": {"r_from": [1.0, 2.0, 3.0, 4.0], "out": [14.0, 16.0, 18.0, 20.0]},
    "donchian": {"n": [100, 150, 175, 200, 250], "tp": [0.0075, 0.01, 0.015], "trail_start": [0.004, 0.005, 0.006]},
    "failed_break": {"sl_atr": [2.0, 3.0, 4.0, 5.0], "atr_n": [14, 24]},
}


def _cut(trades, a: str | None, b: str | None):
    lo = pd.Timestamp(a, tz="UTC").timestamp() if a else -np.inf
    hi = pd.Timestamp(b, tz="UTC").timestamp() if b else np.inf
    return [t for t in trades if lo <= t.t_in < hi]


def grid(name: str, mode: str) -> list[dict]:
    sym, fn = STRATEGIES[name]
    B = load(sym)
    keys = list(GRIDS[name])
    rows = []
    for vals in itertools.product(*(GRIDS[name][k] for k in keys)):
        kw = dict(zip(keys, vals))
        tr = fn(B, mode=mode, **kw).trades
        a, b = stats(_cut(tr, "2016-01-01", SPLIT)), stats(_cut(tr, SPLIT, VIDEO_END))
        rows.append({**kw, "tune_pf": a.get("pf"), "tune_r": a.get("total_r"), "tune_n": a.get("trades"),
                     "look_pf": b.get("pf"), "look_r": b.get("total_r"), "look_n": b.get("trades")})
    return rows


def monthly(mode: str, settings: dict[str, dict] | None = None) -> pd.DataFrame:
    """R per calendar month for each strategy, 2016 to Sep 2026."""
    cols = {}
    for name, (sym, fn) in STRATEGIES.items():
        tr = _cut(fn(load(sym), mode=mode, **(settings or {}).get(name, {})).trades, "2016-01-01", VIDEO_END)
        s = pd.Series([t.r for t in tr], index=pd.to_datetime([t.t_out for t in tr], unit="s", utc=True))
        cols[name] = s.groupby(s.index.to_period("M")).sum()
    return pd.DataFrame(cols).fillna(0.0)


def mix(m: pd.DataFrame, names: list[str], risk_pct: float = 0.5) -> dict:
    """The named strategies together, each trade risking `risk_pct`% (not compounded within a month)."""
    pct = m[names].sum(axis=1) * risk_pct / 100
    acct = (1 + pct).cumprod()
    dd = float((1 - acct / acct.cummax()).max())
    years = len(m) / 12
    return {"names": names, "net_pct": round(100 * (acct.iloc[-1] - 1), 1), "max_dd_pct": round(100 * dd, 1),
            "cagr_pct": round(100 * (acct.iloc[-1] ** (1 / years) - 1), 2), "worst_month_pct": round(100 * float(pct.min()), 2),
            "losing_months_pct": round(100 * float((pct < 0).mean()), 1)}


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=("grid", "mix"))
    ap.add_argument("name", nargs="?")
    ap.add_argument("--mode", default="worst")
    a = ap.parse_args(argv)
    if a.what == "grid":
        for r in grid(a.name, a.mode):
            print(json.dumps(r))
        return
    m = monthly(a.mode)
    print(m.corr().round(2).to_string())
    for k in range(1, len(m.columns) + 1):
        for names in itertools.combinations(m.columns, k):
            print(json.dumps(mix(m, list(names))))


if __name__ == "__main__":
    main()
