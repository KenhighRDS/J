"""Hourly return correlation between markets, to drop near-copies from the watchlist.
Run from tjr: python3 jstack/watch_corr.py data/dukascopy USATECHIDXUSD USA500IDXUSD EURUSD GBPUSD ..."""
import numpy as np, os, sys
base = sys.argv[1]; syms = sys.argv[2:]
months = [f"{y}-{m:02d}" for y, m in [(2025, 12)] + [(2026, k) for k in range(1, 12)]]
ser = {}
for s in syms:
    T, C = [], []
    for mo in months:
        f = f"{base}/m1/{s}/{mo}.npz"
        if os.path.exists(f): z = np.load(f); T.append(z["t"]); C.append(z["bid"][:, 3])
    t = np.concatenate(T); c = np.concatenate(C); h = t // 3600
    last = {}
    for hh, cc in zip(h, c): last[hh] = cc
    ser[s] = last
common = sorted(set.intersection(*[set(v) for v in ser.values()]))
M = np.array([[ser[s][h] for h in common] for s in syms]); R = np.diff(np.log(M), axis=1)
C = np.corrcoef(R)
short = [s[:8] for s in syms]
print(" " * 9 + " ".join(f"{x:>8}" for x in short))
for i, s in enumerate(short): print(f"{s:8} " + " ".join(f"{C[i, j]:8.2f}" for j in range(len(syms))))
