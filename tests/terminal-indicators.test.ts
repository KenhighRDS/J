import { test } from "node:test";
import assert from "node:assert/strict";
import { atr, atrWilder, bollinger, closes, ema, macd, rsi, sma, trueRange } from "../src/lib/terminal/indicators.ts";
import type { Series } from "../src/lib/terminal/indicators.ts";
import type { Bar } from "../src/lib/terminal/types.ts";

/** Compare a series with expected numbers: nulls must match exactly, numbers to 1e-9. */
function close(actual: Series, expected: (number | null)[], label = "") {
  assert.equal(actual.length, expected.length, `${label} length`);
  expected.forEach((e, i) => {
    const a = actual[i];
    if (e === null || a === null) assert.equal(a, e, `${label}[${i}]`);
    else assert.ok(Math.abs(a - e) < 1e-9, `${label}[${i}]: got ${a}, expected ${e}`);
  });
}

const bar = (h: number, l: number, c: number, i: number): Bar => ({ t: 1_700_000_000 + i * 60, o: c, h, l, c, v: 1 });
// true ranges worked out by hand in the atr test below
const BARS: Bar[] = [bar(10, 8, 9, 0), bar(11, 9.5, 10, 1), bar(10.5, 9, 9.5, 2), bar(12, 11, 11.5, 3), bar(11.6, 11, 11.2, 4)];

test("indicators: sma is aligned and null until it has a full window", () => {
  // (1+2+3)/3 = 2, (2+3+4)/3 = 3, (3+4+5)/3 = 4
  close(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  close(sma([1, 2], 3), [null, null]);
  close(sma([], 3), []);
  close(sma([4, 6], 1), [4, 6]);
  assert.deepEqual(closes(BARS), [9, 10, 9.5, 11.5, 11.2]);
});

test("indicators: ema is seeded with the sma of the first window", () => {
  // period 3 -> k = 2/4 = 0.5. seed = (2+4+6)/3 = 4; then 8*0.5 + 4*0.5 = 6; then 12*0.5 + 6*0.5 = 9
  close(ema([2, 4, 6, 8, 12], 3), [null, null, 4, 6, 9]);
  close(ema([2, 4], 3), [null, null]);
});

test("indicators: rsi is Wilder's", () => {
  // period 2, changes: +1, -0.5, +1, 0
  // i=2: avg gain = (1+0)/2 = 0.5, avg loss = (0+0.5)/2 = 0.25 -> RS 2 -> 100 - 100/3 = 66.666...
  // i=3: gain = (0.5*1 + 1)/2 = 0.75, loss = (0.25*1 + 0)/2 = 0.125 -> RS 6 -> 100 - 100/7 = 85.714...
  // i=4: gain = (0.75 + 0)/2 = 0.375, loss = 0.125/2 = 0.0625 -> RS 6 -> 85.714...
  close(rsi([10, 11, 10.5, 11.5, 11.5], 2), [null, null, 100 - 100 / 3, 100 - 100 / 7, 100 - 100 / 7]);
  close(rsi([1, 2, 3, 4], 2), [null, null, 100, 100]);   // never fell
  close(rsi([4, 3, 2, 1], 2), [null, null, 0, 0]);       // never rose
  close(rsi([5, 5, 5, 5], 2), [null, null, 50, 50]);     // never moved
  assert.equal(rsi([1, 2, 3], 14).every((x) => x === null), true);
  assert.equal(rsi(Array.from({ length: 30 }, (_, i) => i), 14).findIndex((x) => x !== null), 14);   // default period: first value at index 14
});

test("indicators: true range and the two ATRs", () => {
  // TR0 = 10 - 8                         = 2    (no previous close)
  // TR1 = max(11, 9)    - min(9.5, 9)    = 2
  // TR2 = max(10.5, 10) - min(9, 10)     = 1.5
  // TR3 = max(12, 9.5)  - min(11, 9.5)   = 2.5  (gap up: the gap counts)
  // TR4 = max(11.6, 11.5) - min(11, 11.5) = 0.6
  close(trueRange(BARS), [2, 2, 1.5, 2.5, 0.6]);
  // MT5 iATR(2): first value at index 2 = (TR1 + TR2)/2 = 1.75; (1.5 + 2.5)/2 = 2; (2.5 + 0.6)/2 = 1.55
  close(atr(BARS, 2), [null, null, 1.75, 2, 1.55]);
  // Wilder(2): seed 1.75; (1.75*1 + 2.5)/2 = 2.125; (2.125*1 + 0.6)/2 = 1.3625
  close(atrWilder(BARS, 2), [null, null, 1.75, 2.125, 1.3625]);
  // TR0 is never used: change bar 0's range and nothing moves
  const other = [bar(50, 1, 9, 0), ...BARS.slice(1)];
  assert.deepEqual(atr(other, 2), atr(BARS, 2));
  assert.deepEqual(atrWilder(other, 2), atrWilder(BARS, 2));
  assert.equal(atr(BARS).every((x) => x === null), true);   // default period 14 needs 15 bars
  assert.equal(atr(BARS, 5).every((x) => x === null), true);
});

test("indicators: macd", () => {
  // fast 2 (k = 2/3), slow 3 (k = 1/2), signal 2 (k = 2/3) on 1 2 3 4 5 7
  // ema2: seed (1+2)/2 = 1.5 at i=1; 2.5; 3.5; 4.5; 7*2/3 + 4.5/3 = 37/6
  // ema3: seed 2 at i=2; 3; 4; 7/2 + 4/2 = 5.5
  // macd: 0.5, 0.5, 0.5, 37/6 - 33/6 = 2/3              (from i=2)
  // signal: seed (0.5+0.5)/2 = 0.5 at i=3; 0.5; (2/3)*(2/3) + 0.5/3 = 11/18
  // hist: 0, 0, 2/3 - 11/18 = 1/18
  const m = macd([1, 2, 3, 4, 5, 7], 2, 3, 2);
  close(m.macd, [null, null, 0.5, 0.5, 0.5, 2 / 3], "macd");
  close(m.signal, [null, null, null, 0.5, 0.5, 11 / 18], "signal");
  close(m.hist, [null, null, null, 0, 0, 1 / 18], "hist");
  const d = macd(Array.from({ length: 40 }, (_, i) => 100 + Math.sin(i)));
  assert.equal(d.macd.findIndex((x) => x !== null), 25);     // slow - 1
  assert.equal(d.signal.findIndex((x) => x !== null), 33);   // slow + signal - 2
  assert.equal(d.hist.findIndex((x) => x !== null), 33);
  assert.throws(() => macd([1, 2, 3], 26, 12, 9), RangeError);
});

test("indicators: bollinger uses the population deviation", () => {
  // window 2 4 4 6: mean 4, squared deviations 4 0 0 4 -> variance 8/4 = 2 -> sd = sqrt(2)
  // window 4 4 6 8: mean 5.5, squared deviations 2.25 2.25 0.25 6.25 -> variance 11/4 = 2.75
  const b = bollinger([2, 4, 4, 6, 8], 4, 2);
  close(b.mid, [null, null, null, 4, 5.5], "mid");
  close(b.upper, [null, null, null, 4 + 2 * Math.SQRT2, 5.5 + 2 * Math.sqrt(2.75)], "upper");
  close(b.lower, [null, null, null, 4 - 2 * Math.SQRT2, 5.5 - 2 * Math.sqrt(2.75)], "lower");
});

test("indicators: a bad period is an error, not a silent wrong number", () => {
  assert.throws(() => sma([1, 2, 3], 0), RangeError);
  assert.throws(() => ema([1, 2, 3], 1.5), RangeError);
  assert.throws(() => rsi([1, 2, 3], -1), RangeError);
  assert.throws(() => atr(BARS, 0), RangeError);
  assert.throws(() => bollinger([1, 2, 3], Number.NaN), RangeError);
});

test("indicators: the value at a bar never changes when later bars arrive", () => {
  // deterministic wobbly series
  const bars: Bar[] = [];
  let prev = 100;
  for (let i = 0; i < 120; i++) {
    const c = 100 + 5 * Math.sin(i / 7) + 2 * Math.cos(i * 1.3);
    bars.push({ t: 1_700_000_000 + i * 60, o: prev, h: Math.max(prev, c) + 0.3, l: Math.min(prev, c) - 0.4, c, v: 1 });
    prev = c;
  }
  const cs = closes(bars);
  const all: Record<string, (b: Bar[], c: number[]) => Series> = {
    sma: (_b, c) => sma(c, 10),
    ema: (_b, c) => ema(c, 10),
    rsi: (_b, c) => rsi(c),
    atr: (b) => atr(b),
    atrWilder: (b) => atrWilder(b),
    macd: (_b, c) => macd(c).macd,
    signal: (_b, c) => macd(c).signal,
    hist: (_b, c) => macd(c).hist,
    bbMid: (_b, c) => bollinger(c).mid,
    bbUpper: (_b, c) => bollinger(c).upper,
    bbLower: (_b, c) => bollinger(c).lower,
  };
  for (const [name, f] of Object.entries(all)) {
    const full = f(bars, cs);
    assert.equal(full.length, bars.length, name);
    assert.ok(full.some((x) => x !== null), `${name} produced values`);
    for (let k = 0; k <= bars.length; k++) {
      // the series for the first k bars is exactly the first k values of the full series
      assert.deepEqual(f(bars.slice(0, k), cs.slice(0, k)), full.slice(0, k), `${name} at prefix ${k}`);
    }
  }
});

test("chart lines: new charts get EMA 20/50/200, the old untouched default is upgraded, own choices are kept", async () => {
  const { startLines } = await import("../src/lib/terminal/indicators.ts");
  assert.deepEqual(startLines(null), ["ema20", "ema50", "ema200"]);
  assert.deepEqual(startLines(["ema20", "ema50"]), ["ema20", "ema50", "ema200"]);
  assert.deepEqual(startLines(["ema50"]), ["ema50"]);
  assert.deepEqual(startLines([]), []);
  assert.deepEqual(startLines(["ema20", "bb", 3]), ["ema20", "bb"]);
  assert.deepEqual(startLines("junk"), ["ema20", "ema50", "ema200"]);
});
