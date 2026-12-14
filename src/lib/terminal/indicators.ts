// Array indicators for the terminal. Pure functions, no dependencies.
//
// Every function returns an array of the same length as its input, aligned bar for bar,
// with `null` until there is enough data. The value at index i uses only inputs 0..i
// (nothing from later bars), so a value never changes when more bars are appended.
// Window sums are recomputed per bar (not carried as a running total), so a value also
// does not depend on how much history precedes its window.

import type { Bar } from "./types.ts";

export type Series = (number | null)[];

function checkPeriod(period: number, name: string): void {
  if (!Number.isInteger(period) || period < 1) throw new RangeError(`${name}: period must be a whole number >= 1, got ${period}`);
}

/** Close prices of the bars. */
export function closes(bars: readonly Bar[]): number[] {
  return bars.map((b) => b.c);
}

/** Simple moving average. First value at index `period - 1`. */
export function sma(values: readonly number[], period: number): Series {
  checkPeriod(period, "sma");
  const out: Series = Array.from({ length: values.length }, () => null);
  for (let i = period - 1; i < values.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += values[j];
    out[i] = sum / period;
  }
  return out;
}

/**
 * Exponential moving average, k = 2 / (period + 1), seeded with the SMA of the first `period`
 * values. First value at index `period - 1`.
 */
export function ema(values: readonly number[], period: number): Series {
  checkPeriod(period, "ema");
  const out: Series = Array.from({ length: values.length }, () => null);
  if (values.length < period) return out;
  let sum = 0;
  for (let j = 0; j < period; j++) sum += values[j];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/**
 * Wilder's RSI. The first average gain / loss is the plain mean of the first `period` changes,
 * so the first value is at index `period`. No losses gives 100, no movement at all gives 50
 * (the same convention as MT5).
 */
export function rsi(closePrices: readonly number[], period = 14): Series {
  checkPeriod(period, "rsi");
  const out: Series = Array.from({ length: closePrices.length }, () => null);
  if (closePrices.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closePrices[i] - closePrices[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  const value = (g: number, l: number) => (l !== 0 ? 100 - 100 / (1 + g / l) : g !== 0 ? 100 : 50);
  out[period] = value(gain, loss);
  for (let i = period + 1; i < closePrices.length; i++) {
    const d = closePrices[i] - closePrices[i - 1];
    gain = (gain * (period - 1) + (d > 0 ? d : 0)) / period;
    loss = (loss * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = value(gain, loss);
  }
  return out;
}

/**
 * True range: max(high, previous close) - min(low, previous close).
 * Index 0 has no previous close and is high - low; `atr` and `atrWilder` never read index 0.
 */
export function trueRange(bars: readonly Bar[]): number[] {
  return bars.map((b, i) => (i === 0 ? b.h - b.l : Math.max(b.h, bars[i - 1].c) - Math.min(b.l, bars[i - 1].c)));
}

/**
 * ATR as MetaTrader 5's iATR computes it: the simple average of the last `period` true ranges.
 * First value at index `period` (the true ranges of bars 1..period), exactly like MT5.
 */
export function atr(bars: readonly Bar[], period = 14): Series {
  checkPeriod(period, "atr");
  const tr = trueRange(bars);
  const out: Series = Array.from({ length: bars.length }, () => null);
  for (let i = period; i < bars.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += tr[j];
    out[i] = sum / period;
  }
  return out;
}

/**
 * Wilder's ATR (the textbook one, NOT what MT5's iATR shows): seeded at index `period` with the
 * mean of the true ranges of bars 1..period, then atr = (previous * (period - 1) + tr) / period.
 */
export function atrWilder(bars: readonly Bar[], period = 14): Series {
  checkPeriod(period, "atrWilder");
  const tr = trueRange(bars);
  const out: Series = Array.from({ length: bars.length }, () => null);
  if (bars.length <= period) return out;
  let sum = 0;
  for (let j = 1; j <= period; j++) sum += tr[j];
  let prev = sum / period;
  out[period] = prev;
  for (let i = period + 1; i < bars.length; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

/**
 * MACD: macd = EMA(fast) - EMA(slow), first value at index `slow - 1`;
 * signal = EMA(signal) of the macd line seeded with the SMA of its first `signal` values,
 * first value at index `slow + signal - 2`; hist = macd - signal.
 * Note: this is the classic MACD. MT5's stock MACD window smooths the signal line with an SMA.
 */
export function macd(closePrices: readonly number[], fast = 12, slow = 26, signal = 9): { macd: Series; signal: Series; hist: Series } {
  checkPeriod(fast, "macd fast");
  checkPeriod(slow, "macd slow");
  checkPeriod(signal, "macd signal");
  if (fast >= slow) throw new RangeError(`macd: fast (${fast}) must be smaller than slow (${slow})`);
  const n = closePrices.length;
  const f = ema(closePrices, fast);
  const s = ema(closePrices, slow);
  const line: Series = Array.from({ length: n }, () => null);
  const sig: Series = Array.from({ length: n }, () => null);
  const hist: Series = Array.from({ length: n }, () => null);
  const defined: number[] = [];
  for (let i = slow - 1; i < n; i++) {
    const fi = f[i];
    const si = s[i];
    if (fi === null || si === null) continue;
    line[i] = fi - si;
    defined.push(fi - si);
  }
  const sigOfDefined = ema(defined, signal);
  for (let k = 0; k < defined.length; k++) {
    const i = slow - 1 + k;
    const sv = sigOfDefined[k];
    if (sv === null) continue;
    sig[i] = sv;
    hist[i] = defined[k] - sv;
  }
  return { macd: line, signal: sig, hist };
}

/**
 * Bollinger bands: mid = SMA(period), upper / lower = mid +- mult x standard deviation,
 * where the deviation is the POPULATION one (divide by `period`) around the SMA, as in MT5.
 */
export function bollinger(closePrices: readonly number[], period = 20, mult = 2): { mid: Series; upper: Series; lower: Series } {
  checkPeriod(period, "bollinger");
  const n = closePrices.length;
  const mid = sma(closePrices, period);
  const upper: Series = Array.from({ length: n }, () => null);
  const lower: Series = Array.from({ length: n }, () => null);
  for (let i = period - 1; i < n; i++) {
    const m = mid[i];
    if (m === null) continue;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (closePrices[j] - m) ** 2;
    const sd = Math.sqrt(sq / period);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { mid, upper, lower };
}
