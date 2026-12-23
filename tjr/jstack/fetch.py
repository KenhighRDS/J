"""Download Dukascopy minute candles (bid and ask) into tjr/data/dukascopy/m1/<SYMBOL>/<YYYY-MM>.npz.

Source: Dukascopy's chart service (freeserv.dukascopy.com), which answers 20,000 minutes a request; the raw datafeed
(one file a day) drops most connections from here. Each symbol and side is fetched as a chain of requests, kept in
pieces so a stopped run resumes; `build` then joins bid and ask by minute into monthly files.

    python -m jstack.fetch XAUUSD USDJPY USA500IDXUSD --start 2015-06-01 --end 2026-12-01
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
import requests

ROOT = Path(__file__).resolve().parents[1] / "data" / "dukascopy"
NAMES = {"XAUUSD": "XAU/USD", "USDJPY": "USD/JPY", "USA500IDXUSD": "USA500.IDX/USD", "XAGUSD": "XAG/USD",
         "EURUSD": "EUR/USD", "GBPUSD": "GBP/USD", "GBPJPY": "GBP/JPY", "AUDUSD": "AUD/USD", "USDCAD": "USD/CAD",
         "USA30IDXUSD": "USA30.IDX/USD", "USATECHIDXUSD": "USATECH.IDX/USD", "DEUIDXEUR": "DEU.IDX/EUR",
         "LIGHTCMDUSD": "LIGHT.CMD/USD", "BTCUSD": "BTC/USD", "ETHUSD": "ETH/USD"}
URL = "https://freeserv.dukascopy.com/2.0/"
CHUNK = 20000


def _get(params: dict[str, str], tries: int = 30) -> str:
    """One answer from the chart service (always the fixed https URL above; only the query varies)."""
    err: Exception | None = None
    for k in range(tries):
        try:
            r = requests.get(URL, params=params, timeout=90,
                             headers={"User-Agent": "Mozilla/5.0", "Referer": "https://freeserv.dukascopy.com/"})
            if r.status_code == 200:
                return r.text
            err = RuntimeError(f"HTTP {r.status_code}")
        except requests.RequestException as e:  # dropped connection, timeout
            err = e
        time.sleep(min(20.0, 2.0 + k))
    raise RuntimeError(f"{params}: {err}")


def _piece(symbol: str, side: str, from_ms: int) -> np.ndarray:
    """Up to CHUNK minute candles from `from_ms` on: rows [t seconds, open, high, low, close]."""
    # the service wants B or A; any other value (BID, ASK) silently gets the bid
    q = {"path": "chart/json3", "instrument": NAMES[symbol], "offer_side": {"BID": "B", "ASK": "A"}[side], "interval": "1MIN", "splits": "true",
         "stocks": "true", "limit": str(CHUNK), "time_direction": "N", "timestamp": str(from_ms), "jsonp": "_cb"}
    text = _get(q)
    rows = json.loads(text[text.index("(") + 1: text.rindex(")")]) if "(" in text else []
    a = np.array([r[:5] for r in rows], dtype=np.float64).reshape(-1, 5)
    a[:, 0] = a[:, 0] / 1000.0
    return a


def chain(symbol: str, side: str, start: str, end: str) -> int:
    """Fetch one side of one symbol from start to end, in resumable pieces. Returns the number of minutes."""
    d = ROOT / "raw" / symbol / side
    d.mkdir(parents=True, exist_ok=True)
    stop = pd.Timestamp(end, tz="UTC").timestamp()
    done = sorted(d.glob("*.npy"))
    t = np.load(done[-1])[-1, 0] + 60 if done else pd.Timestamp(start, tz="UTC").timestamp()
    total = sum(len(np.load(p)) for p in done)
    while t < stop:
        a = _piece(symbol, side, int(t * 1000))
        a = a[a[:, 0] < stop]
        if len(a) == 0:
            break
        np.save(d / f"{int(a[0, 0])}.npy", a)
        total += len(a)
        t = a[-1, 0] + 60
        print(f"{symbol} {side} to {pd.Timestamp(t, unit='s')} ({total} minutes)", flush=True)
    return total


def build(symbol: str) -> None:
    """Join bid and ask by minute into monthly files m1/<SYMBOL>/<YYYY-MM>.npz (t, bid[o,h,l,c], ask[o,h,l,c])."""
    side = {}
    for s in ("BID", "ASK"):
        parts = [np.load(p) for p in sorted((ROOT / "raw" / symbol / s).glob("*.npy"))]
        a = np.concatenate(parts)
        a = a[np.unique(a[:, 0], return_index=True)[1]]
        side[s] = a
    t, ib, ia = np.intersect1d(side["BID"][:, 0], side["ASK"][:, 0], return_indices=True)
    bid, ask = side["BID"][ib, 1:], side["ASK"][ia, 1:]
    spread = np.median(ask[:, 3] - bid[:, 3])
    if not spread > 0:
        raise RuntimeError(f"{symbol}: median spread {spread}: the ask side is not the ask; delete raw/{symbol}/ASK and fetch again")
    month = pd.to_datetime(t, unit="s", utc=True).strftime("%Y-%m").to_numpy()
    out = ROOT / "m1" / symbol
    out.mkdir(parents=True, exist_ok=True)
    for m in np.unique(month):
        k = month == m
        np.savez_compressed(out / f"{m}.npz", t=t[k].astype(np.int64), bid=bid[k], ask=ask[k])
    print(f"{symbol}: {len(t)} minutes, {len(np.unique(month))} months", flush=True)


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("symbols", nargs="+")
    ap.add_argument("--start", default="2015-06-01")
    ap.add_argument("--end", default="2026-12-01")
    a = ap.parse_args(argv)
    with ThreadPoolExecutor(2 * len(a.symbols)) as pool:
        list(pool.map(lambda job: chain(job[0], job[1], a.start, a.end), [(s, side) for s in a.symbols for side in ("BID", "ASK")]))
    for s in a.symbols:
        build(s)


if __name__ == "__main__":
    sys.exit(main())
