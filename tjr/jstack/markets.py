"""Donchian on one market, as the video set it and scaled to the market's daily move; $1,000 compounded.

    python -m jstack.markets XAUUSD        # one JSON line per version
"""
import json
import sys

import numpy as np
import pandas as pd

from .report import SPLIT, donchian_scaled, run, shuffled_dd, stats

def money(tr, risk):
    """$1,000 risking `risk`% of the balance on every trade: final, worst drop, lowest, and each year's end."""
    r = np.array([t.r for t in tr]); eq = 1000 * np.cumprod(1 + r * risk / 100)
    peak = np.maximum.accumulate(np.r_[1000, eq])[1:]
    s = pd.Series(eq, index=pd.to_datetime([t.t_out for t in tr], unit="s"))
    return {"end": round(float(eq[-1])), "dd": round(100 * float((1 - eq / peak).max()), 1), "low": round(float(eq.min())),
            "years": {int(y): round(float(v)) for y, v in s.groupby(s.index.year).last().items()}}

def main(sym: str) -> None:
    cut = pd.Timestamp(SPLIT, tz="UTC").timestamp()
    for kind in ("video", "scaled"):
        if kind == "video":
            tr, _ = run("donchian", "minutes", symbol=sym); k = 1.0
        else:
            tr, _, k = donchian_scaled(sym)
        print(json.dumps({"sym": sym, "kind": kind, "k": round(k, 2), "all": stats(tr), "tune": stats([t for t in tr if t.t_in < cut]),
                          "look": stats([t for t in tr if t.t_in >= cut]), "shuf": shuffled_dd(tr, 1.0),
                          "m05": money(tr, 0.5), "m1": money(tr, 1.0)}), flush=True)


if __name__ == "__main__":
    main(sys.argv[1])
