"""Which markets are worth watching: daily range, spread, spread spikes and 1-minute shocks over the last 12 months of
Dukascopy minute data, ranked by how many spreads a normal day moves. Run from tjr: python3 jstack/watch_rank.py data/dukascopy"""
import numpy as np, glob, os, sys
base = sys.argv[1]
months = [f"{y}-{m:02d}" for y, m in [(2025, 12)] + [(2026, k) for k in range(1, 12)]]
rows = []
for sym in sorted(os.listdir(f"{base}/m1")):
    T, B, A = [], [], []
    for mo in months:
        f = f"{base}/m1/{sym}/{mo}.npz"
        if not os.path.exists(f): continue
        z = np.load(f); T.append(z["t"]); B.append(z["bid"]); A.append(z["ask"])
    if not T: continue
    t = np.concatenate(T); b = np.concatenate(B); a = np.concatenate(A)
    ok = (b[:, 3] > 0) & (a[:, 3] > 0); t, b, a = t[ok], b[ok], a[ok]
    hour = (t // 3600) % 24; dow = ((t // 86400) + 4) % 7          # 0 = Sunday
    wk = (dow >= 1) & (dow <= 5)
    day = t // 86400
    # daily range (bid high - low) as % of price, weekdays
    d_ids, inv = np.unique(day[wk], return_inverse=True)
    hi = np.full(len(d_ids), -np.inf); lo = np.full(len(d_ids), np.inf); cl = np.zeros(len(d_ids)); n = np.zeros(len(d_ids))
    np.maximum.at(hi, inv, b[wk, 1]); np.minimum.at(lo, inv, b[wk, 2]); np.add.at(n, inv, 1); cl[inv] = b[wk, 3]
    full = n > 600                                              # a real trading day
    rng = np.median((hi[full] - lo[full]) / cl[full]) * 100
    # spread in the liquid hours (07-20 UTC), % of price
    liq = wk & (hour >= 7) & (hour < 20)
    sp = (a[liq, 3] - b[liq, 3]) / b[liq, 3] * 100
    sp_med = np.median(sp); sp_spike = np.percentile(sp, 99) / sp_med if sp_med > 0 else np.nan
    # shock share: the biggest 1-minute bar of the day as a share of the day's range (median over days)
    m1r = b[wk, 1] - b[wk, 2]
    mx = np.zeros(len(d_ids)); np.maximum.at(mx, inv, m1r)
    shock = np.median(mx[full] / (hi[full] - lo[full])) * 100
    rows.append((sym, rng, sp_med, rng / sp_med, sp_spike, shock, int(full.sum())))
rows.sort(key=lambda r: -r[3])
print(f"{'symbol':14} {'day range %':>11} {'spread %':>9} {'range/spread':>12} {'spread p99/med':>14} {'1-min shock %':>13} {'days':>5}")
for r in rows: print(f"{r[0]:14} {r[1]:11.3f} {r[2]:9.4f} {r[3]:12.0f} {r[4]:14.1f} {r[5]:13.1f} {r[6]:5d}")
