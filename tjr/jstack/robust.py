"""How solid is the volatility-scaled Donchian on one market? Settings around it, costs, sides, years.

    python -m jstack.robust ETHUSD
    python -m jstack.robust ETHUSDT ETHUSD     # Binance perpetual prices, scaled as Dukascopy's ETH
"""
from __future__ import annotations

import itertools
import json
import sys
from multiprocessing import Pool

import numpy as np
import pandas as pd

from . import sim
from .report import SPLIT, daily_move, run, stats

NS = [100, 150, 175, 200, 250]          # channel length, hours
SCALE = [0.5, 0.75, 1.0, 1.25, 1.5]     # stop, target and trail all stretched by this on top of the volatility scale
TP = [1.5, 2.0, 3.0]                    # target as a multiple of the stop (the video's is 2)


def _kw(k: float, m: float, tp: float) -> dict:
    sl = 0.005 * k * m
    return {"sl": sl, "tp": sl * tp, "trail_start": sl, "trail_dist": 0.001 * k * m}


def _one(args: tuple) -> dict:
    sym, k, n, m, tp = args
    tr, _ = run("donchian", "minutes", symbol=sym, n=n, **_kw(k, m, tp))
    cut = pd.Timestamp(SPLIT, tz="UTC").timestamp()
    a, b = stats([t for t in tr if t.t_in < cut]), stats([t for t in tr if t.t_in >= cut])
    return {"n": n, "m": m, "tp": tp, "pf": stats(tr).get("pf"), "tune_pf": a.get("pf"), "look_pf": b.get("pf"), "trades": len(tr)}


def funding_r(tr: list[sim.Trade], rate: float = 0.0001) -> np.ndarray:
    """Funding paid on a perpetual, in R: `rate` of the position every 8 hours held, always against the trade (the
    worst case: in fact the side in the crowd pays and the other side is paid)."""
    held = np.array([(t.t_out - t.t_in) / (8 * 3600) for t in tr])
    return np.array([rate * t.p_in / t.risk for t in tr]) * np.ceil(held)


def main(sym: str, scale_from: str | None = None) -> None:
    """scale_from: take the volatility scale from another feed of the same market (one with the 2016-2021 years)."""
    k = daily_move(scale_from or sym) / daily_move("XAUUSD")
    with Pool(4) as pool:
        grid = pool.map(_one, [(sym, k, n, m, tp) for n, m, tp in itertools.product(NS, SCALE, TP)])
    for g in grid:
        print(json.dumps({"grid": g}), flush=True)
    base = _kw(k, 1.0, 2.0)
    tr, _ = run("donchian", "minutes", symbol=sym, **base)
    r = np.array([t.r for t in tr])
    out = {"k": round(k, 2), "base": stats(tr)}
    fund = funding_r(tr)
    out["with_funding"] = round(float((r - fund).sum()), 1)
    out["funding_r"] = round(float(fund.sum()), 1)
    gain, loss = (r - fund)[(r - fund) > 0].sum(), -(r - fund)[(r - fund) < 0].sum()
    out["pf_with_funding"] = round(float(gain / loss), 2)
    out["long"] = stats([t for t in tr if t.side > 0])
    out["short"] = stats([t for t in tr if t.side < 0])
    out["hours_held_median"] = round(float(np.median([(t.t_out - t.t_in) / 3600 for t in tr])), 1)
    s = pd.Series(r, index=pd.to_datetime([t.t_out for t in tr], unit="s"))
    out["years_r"] = {int(y): round(float(v), 1) for y, v in s.groupby(s.index.year).sum().items()}
    out["years_pf"] = {int(y): round(float(g[g > 0].sum() / -g[g < 0].sum()), 2) for y, g in s.groupby(s.index.year)}
    old = dict(sim.COSTS[sym])
    sim.COSTS[sym] = {"comm": old["comm"] * 2, "slip": old["slip"] * 2}
    out["double_costs"] = stats(run("donchian", "minutes", symbol=sym, **base)[0])
    sim.COSTS[sym] = old
    print(json.dumps({"summary": out}), flush=True)


if __name__ == "__main__":
    main(*sys.argv[1:3])
