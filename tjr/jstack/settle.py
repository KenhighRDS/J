"""Replay trades on minute bars: when they filled, which side of a range broke first, and whether the stop or the
target came first, which an hour bar cannot tell.

Each trade is replayed from the hour it was entered in, with the plan it carries (sim.Trade.plan). A replay can move
a trade's exit; in the Donchian run that could let the next trade start a little earlier or later, which is not
replayed (range trades are one a day, so it does not arise there).
"""
from __future__ import annotations

from dataclasses import replace

import numpy as np

from .sim import COSTS, Bars, Run, Trade, walk


def replay(tr: Trade, M: Bars) -> Trade:
    """The trade again on the minute bars M. Returns it unchanged when the minutes do not show the fill (data gap)."""
    p = tr.plan or {}
    slip = COSTS[tr.symbol]["slip"]
    a, b = np.searchsorted(M.t, tr.t_in), np.searchsorted(M.t, tr.t_in + 3600)
    ks = range(a, b)
    if a == b:
        return tr
    side, k = tr.side, None
    if p["fill"] == "market":
        k = a
        e = M.ao[k] if side > 0 else M.bo[k]
    else:
        for j in ks:
            if p["fill"] == "range":
                up, dn = M.ah[j] >= p["hi"], M.bl[j] <= p["lo"]
                if up and dn:
                    up = (p["hi"] - M.ao[j]) <= (M.bo[j] - p["lo"])
                    dn = not up
                if up or dn:
                    side, k = (1 if up else -1), j
                    break
            elif p["fill"] == "stop":
                if (side > 0 and M.ah[j] >= p["level"]) or (side < 0 and M.bl[j] <= p["level"]):
                    k = j
                    break
            elif p["fill"] == "limit":
                if (side < 0 and M.bh[j] >= p["level"]) or (side > 0 and M.al[j] <= p["level"]):
                    k = j
                    break
        if k is None:
            return tr
        if p["fill"] == "range":
            e = max(p["hi"], M.ao[k]) * (1 + slip) if side > 0 else min(p["lo"], M.bo[k]) * (1 - slip)
        elif p["fill"] == "stop":
            e = max(p["level"], M.ao[k]) * (1 + slip) if side > 0 else min(p["level"], M.bo[k]) * (1 - slip)
        else:
            e = min(p["level"], M.ao[k]) if side > 0 else max(p["level"], M.bo[k])
    if p["fill"] == "range":
        stop, target = (p["lo"] if side > 0 else p["hi"]), None
    elif p["fill"] == "limit":
        stop, target = e - side * p["dist"], e + side * p["dist"] / 2
    else:
        stop, target = e - side * p["sl_pct"] * e, e + side * p["tp_pct"] * e
    if side * (e - stop) <= 0:
        return tr
    new = replace(tr, side=side, t_in=int(M.t[k]), p_in=e, risk=abs(e - stop), unsure=False, reason="")
    new, _ = walk(M, new, k, stop, target, p["t_exit"], "worst", True, p["trail"])
    if new.unsure:  # a single minute held both the stop and the target: rare, and counted as the stop
        new.unsure = False
    return new


def settle(run: Run, M: Bars, all_trades: bool = False) -> tuple[Run, dict]:
    """Replace the unsure trades (or every trade) by their minute replays."""
    out, n = [], 0
    for t in run.trades:
        if t.unsure or all_trades or (t.plan or {}).get("trail"):
            out.append(replay(t, M))
            n += 1
        else:
            out.append(t)
    return Run(out), {"replayed": n, "of": len(run.trades)}
