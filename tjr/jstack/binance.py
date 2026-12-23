"""Minute candles of a Binance USDT perpetual (data.binance.vision, public monthly files) into
tjr/data/binance/m1/<SYMBOL>/<YYYY-MM>.npz, in the same layout as the Dukascopy files. These are traded prices, one
per minute, so bid and ask are both that price; a perpetual's spread is a tick and the cost is the fee (sim.COSTS).

    python -m jstack.binance ETHUSDT --start 2020-01 --end 2026-11
"""
from __future__ import annotations

import argparse
import io
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd
import requests

from .fetch import ROOT

OUT = ROOT.parent / "binance" / "m1"
URL = "https://data.binance.vision/data/futures/um/monthly/klines/{s}/1m/{s}-1m-{m}.zip"


def month(symbol: str, m: str) -> str:
    path = OUT / symbol / f"{m}.npz"
    if path.exists():
        return "had"
    for k in range(10):
        try:
            r = requests.get(URL.format(s=symbol, m=m), timeout=120)
            if r.status_code == 404:
                return "none"
            r.raise_for_status()
            break
        except requests.RequestException:
            time.sleep(2 + k)
    else:
        raise RuntimeError(f"{symbol} {m}: no answer")
    z = zipfile.ZipFile(io.BytesIO(r.content))
    df = pd.read_csv(z.open(z.namelist()[0]), header=None, usecols=range(5))
    df = df[pd.to_numeric(df[0], errors="coerce").notna()].astype(float)  # some months carry a header row
    t = (df[0].to_numpy() // 1000).astype(np.int64)
    if t.max() > 1e11:  # a few later files are in microseconds
        t //= 1000
    ohlc = df[[1, 2, 3, 4]].to_numpy()
    path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(path, t=t, bid=ohlc, ask=ohlc)
    return "ok"


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("symbol")
    ap.add_argument("--start", default="2020-01")
    ap.add_argument("--end", default="2026-11")
    a = ap.parse_args(argv)
    months = pd.period_range(a.start, a.end, freq="M").strftime("%Y-%m")
    with ThreadPoolExecutor(8) as pool:
        got = list(pool.map(lambda m: month(a.symbol, m), months))
    print(a.symbol, {k: got.count(k) for k in set(got)})


if __name__ == "__main__":
    main()
