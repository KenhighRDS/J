import { test } from "node:test";
import assert from "node:assert/strict";
import { findPivots, PATTERN_RULES, scanPatterns } from "../src/lib/terminal/patterns.ts";
import { atr } from "../src/lib/terminal/indicators.ts";
import type { Bar, Pattern, PatternKind, ScanOptions } from "../src/lib/terminal/types.ts";

// ---------------------------------------------------------------------------------------------
// Synthetic series
// ---------------------------------------------------------------------------------------------

const WICK = 0.2;

/**
 * Straight legs between swing closes: `[bars, close]` means "reach this close in this many bars".
 * Every bar opens at the previous close and has a 0.2 wick on both ends, so a swing high prints
 * 0.2 above its close and a swing low 0.2 below. Bar 0 sits at `start`.
 */
function legs(start: number, swings: [number, number][]): Bar[] {
  const bars: Bar[] = [{ t: 1_700_000_000, o: start, h: start + WICK, l: start - WICK, c: start, v: 1 }];
  let prev = start;
  for (const [n, target] of swings) {
    const from = prev;
    for (let k = 1; k <= n; k++) {
      const c = from + ((target - from) * k) / n;
      bars.push({ t: 1_700_000_000 + bars.length * 900, o: prev, h: Math.max(prev, c) + WICK, l: Math.min(prev, c) - WICK, c, v: 1 });
      prev = c;
    }
  }
  return bars;
}

/** The same chart upside down: every price p becomes `around - p`. */
function mirror(bars: Bar[], around: number): Bar[] {
  return bars.map((b) => ({ t: b.t, o: around - b.o, h: around - b.l, l: around - b.h, c: around - b.c, v: b.v }));
}

/** mulberry32: a tiny deterministic PRNG, uniform in [0, 1). */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A driftless random walk: each close is the previous one plus a uniform step in [-2, 2]. */
function randomWalk(seed: number, n: number): Bar[] {
  const r = prng(seed);
  const bars: Bar[] = [];
  let prev = 2000;
  for (let k = 0; k < n; k++) {
    const c = prev + (r() - 0.5) * 4;
    bars.push({ t: 1_700_000_000 + k * 900, o: prev, h: Math.max(prev, c) + r(), l: Math.min(prev, c) - r(), c, v: 1 });
    prev = c;
  }
  return bars;
}

/** Flat noise: every close is drawn afresh around 2000, so price goes nowhere. */
function flatNoise(seed: number, n: number): Bar[] {
  const r = prng(seed);
  const bars: Bar[] = [];
  let prev = 2000;
  for (let k = 0; k < n; k++) {
    const c = 2000 + (r() - 0.5) * 4;
    bars.push({ t: 1_700_000_000 + k * 900, o: prev, h: Math.max(prev, c) + r(), l: Math.min(prev, c) - r(), c, v: 1 });
    prev = c;
  }
  return bars;
}

// left shoulder 104, head 108, right shoulder 104.3 over a neckline near 99, after a rise from 90
const HS_SHAPE: [number, number][] = [[20, 104], [8, 99], [12, 108], [12, 99.5], [8, 104.3]];
const HS = legs(90, [...HS_SHAPE, [12, 95], [12, 94]]);                 // breaks the neckline, then drifts
const HS_FAILED = legs(90, [...HS_SHAPE, [5, 101], [14, 111], [8, 112]]);   // rallies through the head instead
// a box between 100 and 106 entered from below, left through the top
const RECT = legs(95, [[14, 106], [8, 100], [8, 106], [8, 100], [8, 106], [8, 100.5], [12, 110], [10, 111]]);
// flat top at 110 over lows at 100, 104 and 106.4 that sit on one rising line
const TRI_SHAPE: [number, number][] = [[6, 100], [14, 110], [8, 104], [8, 110], [5, 106.4]];
const TRI_UP = legs(104, [...TRI_SHAPE, [6, 109], [6, 114], [10, 115]]);
const TRI_DOWN = legs(104, [...TRI_SHAPE.slice(0, 4), [16, 99], [10, 98]]);
// higher highs and higher lows, 20 times
const TREND = legs(100, Array.from({ length: 20 }, (_, k): [number, number][] => [[10, 108 + 6 * k], [6, 104 + 6 * k]]).flat());

const of = (ps: Pattern[], kind: PatternKind) => ps.filter((p) => p.kind === kind);
const idx = (p: Pattern) => p.points.map((x) => x.i);
const near = (a: number, b: number, label = "") => assert.ok(Math.abs(a - b) < 1e-9, `${label}: got ${a}, expected ${b}`);
const prices = (p: Pattern, expected: number[]) => {
  assert.equal(p.points.length, expected.length);
  expected.forEach((e, k) => near(p.points[k].p, e, `point ${k}`));
};

// ---------------------------------------------------------------------------------------------
// THE REPLAY RULE
// ---------------------------------------------------------------------------------------------

const key = (p: Pattern) => `${p.kind}|${p.points.map((x) => `${x.i}@${x.p}`).join(",")}`;

type Track = { last: Pattern; gone: boolean; bornAt: number; confirmed: boolean };

/**
 * Replays a series bar by bar: for every k, scans only the first k bars (the future does not exist
 * for that call) and checks what it says against what it said before.
 *
 *  - swings: `findPivots` on the first k bars is exactly the swings of the full series known by bar
 *    k - 1. So a swing is never reported early, never changes and never disappears.
 *  - a pattern holds nothing from bar k on: no point, no line end, no knownAt, no confirmation.
 *  - a pattern first shows up in the very scan where its last swing became known (k = knownAt + 1),
 *    never later: if it showed up later, something after `knownAt` would have helped find it.
 *  - once reported, a pattern (same kind, same points) is reported unchanged in every later scan
 *    until it is gone: kind, points, lines, indices, knownAt and height never change; the only
 *    change allowed is forming -> confirmed, on the bar that was just added, after which it is frozen.
 *  - once gone (aged out, invalidated, or replaced by a taller one of its kind) it never returns.
 */
function assertReplay(bars: Bar[], opts: ScanOptions = {}): Map<string, Track> {
  const span = opts.pivotSpan ?? 5;
  const allPivots = findPivots(bars, span);
  const seen = new Map<string, Track>();

  for (let k = 0; k <= bars.length; k++) {
    const prefix = bars.slice(0, k);
    const last = k - 1;

    const pivots = findPivots(prefix, span);
    for (const p of pivots) {
      assert.equal(p.knownAt, p.i + span);
      assert.ok(p.knownAt <= last, `swing at ${p.i} reported at bar ${last}, before it was known`);
    }
    assert.deepEqual(pivots, allPivots.filter((p) => p.knownAt <= last), `swings at prefix ${k}`);

    const now = scanPatterns(prefix, opts);
    const present = new Set<string>();
    for (let n = 0; n < now.length; n++) {
      const p = now[n];
      const id = key(p);
      const where = `${id} at prefix ${k}`;
      assert.ok(!present.has(id), `reported twice: ${where}`);
      present.add(id);
      if (n > 0) assert.ok(now[n - 1].knownAt >= p.knownAt, `newest first: ${where}`);

      // nothing from the future, and every field filled consistently
      for (const pt of [...p.points, ...p.lines.flatMap((l) => [l.from, l.to])]) {
        assert.ok(Number.isInteger(pt.i) && pt.i >= 0 && pt.i <= last, `point from the future: ${where}`);
        assert.equal(pt.t, bars[pt.i].t, where);
        assert.ok(Number.isFinite(pt.p), where);
      }
      // a double top has three points (top, valley, top), every other shape at least four
      assert.ok(p.points.length >= (p.kind === "double_top" || p.kind === "double_bottom" ? 3 : 4) && p.lines.length >= 1, where);
      for (let m = 1; m < p.points.length; m++) assert.ok(p.points[m].i >= p.points[m - 1].i, `oldest first: ${where}`);
      assert.equal(p.startIndex, p.points[0].i, where);
      assert.equal(p.endIndex, p.points[p.points.length - 1].i, where);
      assert.equal(p.knownAt, p.endIndex + span, where);
      assert.ok(p.knownAt <= last, `known in the future: ${where}`);
      assert.ok(p.height > 0 && p.heightAtr >= PATTERN_RULES.minHeightAtr, where);
      near(p.heightAtr, p.height / (atr(prefix, opts.atrPeriod ?? 14)[p.knownAt] ?? Number.NaN), where);
      // a flag is short by nature (a pole and a brief pause); every other shape has the minimum width
      if (p.kind === "bull_flag" || p.kind === "bear_flag") assert.ok(p.endIndex - p.startIndex <= (PATTERN_RULES.flagPoleMaxSpans + PATTERN_RULES.flagMaxSpans) * span, where);
      else assert.ok(p.endIndex - p.startIndex >= PATTERN_RULES.minWidthSpans * span, where);
      if (p.state === "confirmed") {
        assert.ok(p.confirmedAt !== undefined && Number.isInteger(p.confirmedAt), where);
        assert.ok(p.confirmedAt > p.endIndex && p.confirmedAt <= last, `confirmed in the future: ${where}`);
        assert.ok(last - p.confirmedAt <= (opts.keepConfirmedBars ?? 10), `kept too long: ${where}`);
        assert.ok(p.breakout === "up" || p.breakout === "down", where);
        assert.equal(p.bias, p.breakout === "up" ? "bullish" : "bearish", where);
      } else {
        assert.equal(p.state, "forming", where);
        assert.equal(p.confirmedAt, undefined, where);
        assert.equal(p.breakout, undefined, where);
        assert.ok(last - p.endIndex <= (opts.maxAgeBars ?? 60), `kept too long: ${where}`);
      }

      const before = seen.get(id);
      if (before === undefined) {
        assert.equal(k, p.knownAt + 1, `first seen later than it was knowable: ${where}`);
        if (p.state === "confirmed") assert.ok((p.confirmedAt ?? Infinity) <= p.knownAt, where);
        seen.set(id, { last: p, gone: false, bornAt: k, confirmed: p.state === "confirmed" });
        continue;
      }
      assert.ok(!before.gone, `came back after it was dropped: ${where}`);
      if (before.last.state === "confirmed") {
        assert.deepEqual(p, before.last, `changed after confirmation: ${where}`);
      } else {
        const frozen = (x: Pattern) => ({ kind: x.kind, points: x.points, lines: x.lines, startIndex: x.startIndex, endIndex: x.endIndex, knownAt: x.knownAt, height: x.height, heightAtr: x.heightAtr });
        assert.deepEqual(frozen(p), frozen(before.last), `repainted: ${where}`);
        if (p.state === "confirmed") {
          assert.equal(p.confirmedAt, last, `confirmed on a bar other than the one just closed: ${where}`);
          before.confirmed = true;
        } else {
          assert.equal(p.bias, before.last.bias, `bias changed while forming: ${where}`);
        }
      }
      before.last = p;
    }
    for (const [id, track] of seen) if (!present.has(id)) track.gone = true;
  }
  return seen;
}

test("patterns replay: nothing is taken from the future and nothing repaints (synthetic shapes)", () => {
  const series: Record<string, Bar[]> = {
    HS, HS_FAILED, RECT, TRI_UP, TRI_DOWN, TREND,
    HS_INVERSE: mirror(HS, 200), HS_INVERSE_FAILED: mirror(HS_FAILED, 200), RECT_DOWN: mirror(RECT, 206), TRI_DESC: mirror(TRI_UP, 210), TRI_DESC_UP: mirror(TRI_DOWN, 210),
  };
  for (const [name, bars] of Object.entries(series)) {
    const seen = assertReplay(bars);
    if (name !== "TREND") assert.ok(seen.size > 0, `${name} found nothing to replay`);
  }
});

test("patterns replay: a 600-bar random walk, and other spans and windows", () => {
  const walk = randomWalk(1, 600);
  const seen = assertReplay(walk);
  const tracks = [...seen.values()];
  const kinds = new Set(tracks.map((x) => x.last.kind));
  // the replay must have had real work to do: every kind, births, confirmations and removals
  // this walk has every kind but a bull flag; the walk of seed 16 has one, and is replayed too
  for (const k of seen.values()) kinds.add(k.last.kind);
  for (const k of assertReplay(randomWalk(16, 300)).values()) kinds.add(k.last.kind);
  assert.equal(kinds.size, 9, `kinds seen: ${[...kinds].join(", ")}`);
  assert.ok(tracks.some((x) => x.confirmed), "something was confirmed");
  assert.ok(tracks.some((x) => x.gone && !x.confirmed), "something forming was dropped");
  assert.ok(tracks.some((x) => x.gone && x.confirmed), "something confirmed aged out");

  assert.ok(assertReplay(randomWalk(11, 300), { pivotSpan: 3, atrPeriod: 10, maxAgeBars: 30, keepConfirmedBars: 5 }).size > 0);
  assert.ok(assertReplay(randomWalk(23, 300), { pivotSpan: 8, atrPeriod: 20, maxAgeBars: 80, keepConfirmedBars: 20 }).size > 0);
  assert.ok(assertReplay(flatNoise(5, 300)).size > 0);
});

// ---------------------------------------------------------------------------------------------
// Swings
// ---------------------------------------------------------------------------------------------

test("pivots: a swing needs `span` bars on both sides and is known `span` bars later", () => {
  const bars = legs(100, [[6, 106], [6, 100], [6, 106]]);   // closes peak at bar 6, trough at 12, peak at 18 (the last bar)
  assert.deepEqual(findPivots(bars, 3), [
    { i: 6, t: bars[6].t, p: 106 + WICK, kind: "high", knownAt: 9 },
    { i: 12, t: bars[12].t, p: 100 - WICK, kind: "low", knownAt: 15 },
  ]);
  // the peak at bar 6 is invisible until bar 9 has closed
  assert.deepEqual(findPivots(bars.slice(0, 9), 3), []);
  assert.equal(findPivots(bars.slice(0, 10), 3).length, 1);
  // the last `span` bars can never hold a swing: bar 18 is the highest of the lot and is not one
  assert.equal(findPivots(bars, 3).some((p) => p.i > bars.length - 1 - 3), false);
  assert.deepEqual(findPivots([], 3), []);
  assert.deepEqual(findPivots(bars.slice(0, 6), 3), []);
  assert.throws(() => findPivots(bars, 0), RangeError);
  assert.throws(() => findPivots(bars, 2.5), RangeError);
});

test("pivots: of equal highs (or lows) in a row the first is the swing", () => {
  const flat = (h: number, l: number, i: number): Bar => ({ t: i, o: (h + l) / 2, h, l, c: (h + l) / 2, v: 1 });
  //            0            1            2            3            4            5            6
  const bars = [flat(10, 8, 0), flat(11, 9, 1), flat(12, 9, 2), flat(12, 9.5, 3), flat(11, 9, 4), flat(10, 7, 5), flat(10.5, 7, 6), flat(11, 8, 7), flat(11.5, 9, 8)];
  // highs: 12 at bars 2 and 3 -> bar 2. lows: 7 at bars 5 and 6 -> bar 5.
  assert.deepEqual(findPivots(bars, 2).map((p) => `${p.kind}${p.i}@${p.p}`), ["high2@12", "low5@7"]);
});

// ---------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------

test("patterns: head and shoulders is forming once the right shoulder is known, confirmed on the close below the neckline", () => {
  // swings (close +- 0.2 wick): LS 104.2 @20, neck 98.8 @28, head 108.2 @40, neck 99.3 @52, RS 104.5 @60
  assert.deepEqual(of(scanPatterns(HS.slice(0, 65)), "head_shoulders"), []);   // bar 64: the right shoulder is not a swing yet

  const forming = of(scanPatterns(HS.slice(0, 66)), "head_shoulders");
  assert.equal(forming.length, 1);
  const p = forming[0];
  assert.equal(p.state, "forming");
  assert.equal(p.bias, "bearish");
  assert.deepEqual(idx(p), [20, 28, 40, 52, 60]);
  prices(p, [104.2, 98.8, 108.2, 99.3, 104.5]);
  assert.deepEqual(p.points.map((x) => x.t), [20, 28, 40, 52, 60].map((i) => HS[i].t));
  assert.equal(p.startIndex, 20);
  assert.equal(p.endIndex, 60);
  assert.equal(p.knownAt, 65);
  assert.equal(p.confirmedAt, undefined);
  assert.equal(p.breakout, undefined);
  assert.equal(p.lines.length, 1);
  assert.equal(p.lines[0].role, "neckline");
  assert.deepEqual([p.lines[0].from, p.lines[0].to], [p.points[1], p.points[3]]);
  // neckline rises 0.5 over 24 bars; under the head (12 bars in) it is at 98.8 + 0.25 = 99.05
  near(p.height, 108.2 - 99.05, "height");
  near(p.heightAtr, p.height / (atr(HS)[65] ?? Number.NaN), "heightAtr");

  // bar 66 closes at 99.65, the neckline is at 98.8 + 38 x 0.5/24 = 99.59: still above it
  assert.equal(of(scanPatterns(HS.slice(0, 67)), "head_shoulders")[0].state, "forming");
  // bar 67 closes at 98.875, below 99.61
  const confirmed = of(scanPatterns(HS.slice(0, 68)), "head_shoulders")[0];
  assert.equal(confirmed.state, "confirmed");
  assert.equal(confirmed.confirmedAt, 67);
  assert.equal(confirmed.breakout, "down");
  assert.equal(confirmed.bias, "bearish");
  assert.deepEqual(confirmed.points, p.points);
  assert.deepEqual(confirmed.lines, p.lines);

  // kept for keepConfirmedBars (10) bars after the breakout, then dropped
  assert.equal(of(scanPatterns(HS.slice(0, 78)), "head_shoulders").length, 1);   // last bar 77 = 67 + 10
  assert.equal(of(scanPatterns(HS.slice(0, 79)), "head_shoulders").length, 0);
  assert.equal(of(scanPatterns(HS.slice(0, 79), { keepConfirmedBars: 30 }), "head_shoulders").length, 1);
  assert.equal(of(scanPatterns(HS), "inverse_head_shoulders").length, 0);
});

test("patterns: inverse head and shoulders is the mirror image", () => {
  const bars = mirror(HS, 200);
  const forming = of(scanPatterns(bars.slice(0, 66)), "inverse_head_shoulders");
  assert.equal(forming.length, 1);
  assert.equal(forming[0].state, "forming");
  assert.equal(forming[0].bias, "bullish");
  assert.deepEqual(idx(forming[0]), [20, 28, 40, 52, 60]);
  prices(forming[0], [95.8, 101.2, 91.8, 100.7, 95.5]);
  assert.equal(forming[0].lines[0].role, "neckline");
  near(forming[0].height, 108.2 - 99.05, "height");

  const confirmed = of(scanPatterns(bars.slice(0, 68)), "inverse_head_shoulders")[0];
  assert.equal(confirmed.state, "confirmed");
  assert.equal(confirmed.confirmedAt, 67);
  assert.equal(confirmed.breakout, "up");
  assert.equal(confirmed.bias, "bullish");
  assert.equal(of(scanPatterns(bars), "head_shoulders").length, 0);
});

test("patterns: a close beyond the head before confirmation drops the pattern for good", () => {
  // after the right shoulder price dips to 101 (never below the neckline) and rallies 5/7 a bar:
  // bar 75 closes at 108.14 (head 108.2), bar 76 at 108.86
  assert.equal(of(scanPatterns(HS_FAILED.slice(0, 76)), "head_shoulders")[0].state, "forming");
  for (let k = 77; k <= HS_FAILED.length; k++) assert.deepEqual(of(scanPatterns(HS_FAILED.slice(0, k)), "head_shoulders"), [], `prefix ${k}`);

  const inverse = mirror(HS_FAILED, 200);
  assert.equal(of(scanPatterns(inverse.slice(0, 76)), "inverse_head_shoulders")[0].state, "forming");
  for (let k = 77; k <= inverse.length; k++) assert.deepEqual(of(scanPatterns(inverse.slice(0, k)), "inverse_head_shoulders"), [], `prefix ${k}`);
});

test("patterns: rectangle is neutral while price stays inside, then takes the side of the breakout", () => {
  // tops 106.2 @14, 30, 46; bottoms 99.8 @22, 38
  assert.deepEqual(of(scanPatterns(RECT.slice(0, 43)), "rectangle"), []);   // only 3 touches known
  const four = of(scanPatterns(RECT.slice(0, 44)), "rectangle");
  assert.equal(four.length, 1);
  assert.deepEqual(idx(four[0]), [14, 22, 30, 38]);
  assert.equal(four[0].state, "forming");
  assert.equal(four[0].bias, "neutral");

  // the fifth touch makes a box of the same height that reaches further: it replaces the first one
  const five = of(scanPatterns(RECT.slice(0, 52)), "rectangle");
  assert.equal(five.length, 1);
  const p = five[0];
  assert.deepEqual(idx(p), [14, 22, 30, 38, 46]);
  prices(p, [106.2, 99.8, 106.2, 99.8, 106.2]);
  assert.equal(p.state, "forming");
  assert.equal(p.bias, "neutral");
  assert.deepEqual([p.startIndex, p.endIndex, p.knownAt], [14, 46, 51]);
  assert.deepEqual(p.lines.map((l) => l.role), ["resistance", "support"]);
  assert.deepEqual(p.lines.map((l) => [l.from.i, l.to.i]), [[14, 46], [14, 46]]);
  near(p.lines[0].from.p, 106.2); near(p.lines[0].to.p, 106.2);
  near(p.lines[1].from.p, 99.8); near(p.lines[1].to.p, 99.8);
  near(p.height, 6.4, "height");

  // rally from 100.5 at 19/24 a bar: bar 61 closes at 106.04 (inside), bar 62 at 106.83 (> 106.2 + 0.1 ATR)
  assert.equal(of(scanPatterns(RECT.slice(0, 62)), "rectangle")[0].state, "forming");
  const up = of(scanPatterns(RECT.slice(0, 63)), "rectangle")[0];
  assert.deepEqual([up.state, up.confirmedAt, up.breakout, up.bias], ["confirmed", 62, "up", "bullish"]);
  assert.deepEqual(up.points, p.points);
  assert.deepEqual(up.lines, p.lines);

  const down = of(scanPatterns(mirror(RECT, 206).slice(0, 63)), "rectangle")[0];
  assert.deepEqual(idx(down), [14, 22, 30, 38, 46]);
  assert.deepEqual([down.state, down.confirmedAt, down.breakout, down.bias], ["confirmed", 62, "down", "bearish"]);
});

test("patterns: a close that pokes out by less than 0.1 ATR is not a breakout", () => {
  // same box, then price returns to the top and bar 46 closes at 106.25: 0.05 above the top (106.2),
  // while 0.1 ATR is about 0.12
  const bars = legs(95, [[14, 106], [8, 100], [8, 106], [8, 100], [8, 106.25], [6, 103]]);
  const after = of(scanPatterns(bars.slice(0, 47)), "rectangle");
  assert.equal(after.length, 1);
  assert.deepEqual(idx(after[0]), [14, 22, 30, 38]);
  assert.equal(after[0].state, "forming");
  assert.ok(bars[46].c > after[0].lines[0].to.p, "the close really was above the top");
  assert.ok(bars[46].c < after[0].lines[0].to.p + PATTERN_RULES.breakAtr * (atr(bars)[43] ?? Number.NaN), "but by less than 0.1 ATR");
  for (let k = 0; k <= bars.length; k++) assert.equal(scanPatterns(bars.slice(0, k)).some((p) => p.kind === "rectangle" && p.state === "confirmed"), false, `prefix ${k}`);
});

test("patterns: ascending triangle, breakout up", () => {
  // top 110.2 @20, 36; rising lows 99.8 @6, 103.8 @28, 106.2 @41
  const first = of(scanPatterns(TRI_UP.slice(0, 42)), "ascending_triangle");
  assert.equal(first.length, 1);
  assert.deepEqual(idx(first[0]), [6, 20, 28, 36]);
  assert.equal(first[0].state, "forming");
  assert.equal(first[0].bias, "bullish");

  // the third low sits on the line and extends the triangle
  const second = of(scanPatterns(TRI_UP.slice(0, 47)), "ascending_triangle");
  assert.equal(second.length, 1);
  const p = second[0];
  assert.deepEqual(idx(p), [6, 20, 28, 36, 41]);
  prices(p, [99.8, 110.2, 103.8, 110.2, 106.2]);
  assert.equal(p.state, "forming");
  assert.equal(p.bias, "bullish");
  assert.deepEqual([p.startIndex, p.endIndex, p.knownAt], [6, 41, 46]);
  assert.deepEqual(p.lines.map((l) => l.role), ["resistance", "support"]);
  assert.deepEqual(p.lines.map((l) => [l.from.i, l.to.i]), [[6, 41], [6, 41]]);
  near(p.lines[0].from.p, 110.2); near(p.lines[0].to.p, 110.2);
  assert.deepEqual([p.lines[1].from, p.lines[1].to], [p.points[0], p.points[4]]);   // the sloped side joins the first and last low
  near(p.height, 110.2 - 99.8, "height");

  // bar 48 closes at 109.83 (under the top), bar 49 at 110.67
  assert.equal(of(scanPatterns(TRI_UP.slice(0, 49)), "ascending_triangle")[0].state, "forming");
  const done = of(scanPatterns(TRI_UP.slice(0, 50)), "ascending_triangle");
  assert.equal(done.length, 1);
  assert.deepEqual([done[0].state, done[0].confirmedAt, done[0].breakout, done[0].bias], ["confirmed", 49, "up", "bullish"]);
  assert.deepEqual(done[0].points, p.points);
  assert.deepEqual(done[0].lines, p.lines);
});

test("patterns: ascending triangle that breaks its rising support turns bearish", () => {
  // after the second top price falls 11/16 a bar: bar 41 closes at 106.56, bar 42 at 105.875.
  // the support (99.8 @6 -> 103.8 @28, 2/11 a bar) is at 106.16 on bar 41 and 106.35 on bar 42
  const forming = of(scanPatterns(TRI_DOWN.slice(0, 42)), "ascending_triangle");
  assert.equal(forming.length, 1);
  assert.deepEqual(idx(forming[0]), [6, 20, 28, 36]);
  assert.deepEqual([forming[0].state, forming[0].bias], ["forming", "bullish"]);

  const broken = of(scanPatterns(TRI_DOWN.slice(0, 50)), "ascending_triangle");
  assert.equal(broken.length, 1);
  const p = broken[0];
  assert.deepEqual(idx(p), [6, 20, 28, 36]);
  assert.deepEqual([p.state, p.confirmedAt, p.breakout, p.bias], ["confirmed", 42, "down", "bearish"]);
  assert.deepEqual(p.points, forming[0].points);
  assert.deepEqual(p.lines, forming[0].lines);
});

test("patterns: descending triangle is the mirror image", () => {
  const down = mirror(TRI_UP, 210);   // flat bottom 99.8, falling highs 110.2, 106.2, 103.8
  const forming = of(scanPatterns(down.slice(0, 47)), "descending_triangle");
  assert.equal(forming.length, 1);
  const p = forming[0];
  assert.deepEqual(idx(p), [6, 20, 28, 36, 41]);
  prices(p, [110.2, 99.8, 106.2, 99.8, 103.8]);
  assert.deepEqual([p.state, p.bias], ["forming", "bearish"]);
  assert.deepEqual(p.lines.map((l) => l.role), ["resistance", "support"]);
  assert.deepEqual([p.lines[0].from, p.lines[0].to], [p.points[0], p.points[4]]);   // falling resistance
  near(p.lines[1].from.p, 99.8); near(p.lines[1].to.p, 99.8);                       // flat support

  const done = of(scanPatterns(down.slice(0, 50)), "descending_triangle");
  assert.equal(done.length, 1);
  assert.deepEqual([done[0].state, done[0].confirmedAt, done[0].breakout, done[0].bias], ["confirmed", 49, "down", "bearish"]);

  // and the one that breaks UP through its falling resistance turns bullish
  const up = of(scanPatterns(mirror(TRI_DOWN, 210).slice(0, 50)), "descending_triangle");
  assert.equal(up.length, 1);
  assert.deepEqual([up[0].state, up[0].confirmedAt, up[0].breakout, up[0].bias], ["confirmed", 42, "up", "bullish"]);
  for (let k = 0; k <= down.length; k++) assert.equal(of(scanPatterns(down.slice(0, k)), "ascending_triangle").length, 0);
});

test("patterns: a forming pattern ages out after maxAgeBars and does not come back", () => {
  // the box, then price just sits in the middle of it
  const bars = legs(95, [[14, 106], [8, 100], [8, 106], [8, 100], [4, 103], [80, 103.5]]);
  // last touch at bar 38, known at 43: reported while bar <= 38 + 60
  assert.equal(of(scanPatterns(bars.slice(0, 99)), "rectangle").length, 1);
  assert.equal(of(scanPatterns(bars.slice(0, 100)), "rectangle").length, 0);
  assert.equal(of(scanPatterns(bars.slice(0, 60), { maxAgeBars: 10 }), "rectangle").length, 0);
  assert.equal(of(scanPatterns(bars), "rectangle").length, 0);
});

test("patterns: a pure trend has no head and shoulders (nor anything else)", () => {
  assert.equal(findPivots(TREND, 5).length > 30, true);   // plenty of swings to choose from
  for (let k = 0; k <= TREND.length; k++) assert.deepEqual(scanPatterns(TREND.slice(0, k)), [], `prefix ${k}`);
  const falling = mirror(TREND, 400);
  for (let k = 0; k <= falling.length; k++) assert.deepEqual(scanPatterns(falling.slice(0, k)), [], `prefix ${k}`);
});

test("patterns: flat noise has no head and shoulders", () => {
  // Price drawn afresh around one level on every bar: swings are all about one ATR apart, so no head
  // can stand out. NOTE this is not true of a random WALK: a walk wanders like a market and does
  // print the odd head and shoulders (see the replay test), which is a property of walks, not a bug.
  const bars = flatNoise(42, 600);
  for (let k = 0; k <= bars.length; k++) {
    const hs = scanPatterns(bars.slice(0, k)).filter((p) => p.kind === "head_shoulders" || p.kind === "inverse_head_shoulders");
    assert.deepEqual(hs, [], `prefix ${k}`);
  }
});

test("patterns: too little data and bad options", () => {
  assert.deepEqual(scanPatterns([]), []);
  assert.deepEqual(scanPatterns(HS.slice(0, 10)), []);
  assert.throws(() => scanPatterns(HS, { pivotSpan: 0 }), RangeError);
  assert.throws(() => scanPatterns(HS, { atrPeriod: 1.5 }), RangeError);
  assert.throws(() => scanPatterns(HS, { maxAgeBars: -1 }), RangeError);
  // the input is not touched
  const copy = structuredClone(HS);
  scanPatterns(HS);
  assert.deepEqual(HS, copy);
});

// ---- found by fuzzing random walks: each shape says which side every point is on, a shape never comes back after
// its breakout, and a flat side is flat ----
function fuzzRng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function walk(seed: number, n: number): Bar[] {
  const r = fuzzRng(seed); let c = 100, drift = 0; const out: Bar[] = [];
  for (let i = 0; i < n; i++) {
    if (i % 40 === 0) drift = (r() - 0.5) * 0.3;
    const o = c; c = o + drift + (r() - 0.5) * 2;
    out.push({ t: 1_700_000_000 + i * 3600, o, h: Math.max(o, c) + r() * 0.8, l: Math.min(o, c) - r() * 0.8, c, v: 1 });
  }
  return out;
}
const SEEDS = Array.from({ length: 300 }, (_, k) => k + 1);

test("fuzz: every point says whether it is a high or a low, and sits on that bar's high or low", () => {
  let checked = 0;
  for (const seed of SEEDS) {
    const bars = walk(seed, 400);
    for (const p of scanPatterns(bars)) for (const q of p.points) {
      assert.equal(typeof q.high, "boolean", `${p.kind} seed ${seed}`);
      assert.equal(q.p, q.high ? bars[q.i].h : bars[q.i].l, `${p.kind} seed ${seed} point ${q.i}`);
      checked++;
    }
  }
  assert.ok(checked > 400, `only ${checked} points checked`);
});

test("fuzz: a shape is never listed again over its own breakout", () => {
  for (const seed of [72, 200, 58, 225, ...SEEDS]) {
    const bars = walk(seed, 400);
    for (let end = 200; end <= 400; end += 10) {
      const list = scanPatterns(bars.slice(0, end));
      for (const a of list) for (const b of list) {
        if (a === b || a.kind !== b.kind || a.confirmedAt === undefined) continue;
        assert.ok(!(b.startIndex <= a.confirmedAt && a.confirmedAt <= b.endIndex), `${a.kind} seed ${seed} at ${end}: ${b.state} shape spans the breakout at ${a.confirmedAt}`);
      }
    }
  }
});

test("fuzz: a shape rebuilt over a breakout does not come back once the broken shape has aged out", () => {
  for (const seed of [72, 200, 58, 225, ...SEEDS.slice(0, 120)]) {
    const bars = walk(seed, 400), breaks: Pattern[] = [];
    for (let end = 120; end <= 400; end += 3) for (const p of scanPatterns(bars.slice(0, end))) {
      if (p.confirmedAt !== undefined && !breaks.some((x) => x.kind === p.kind && x.confirmedAt === p.confirmedAt)) breaks.push(p);
      for (const x of breaks) {
        if (x.kind !== p.kind || x.startIndex === p.startIndex && x.endIndex === p.endIndex) continue;
        assert.ok(!(p.startIndex <= x.confirmedAt! && x.confirmedAt! <= p.endIndex), `${p.kind} seed ${seed} at ${end}`);
      }
    }
  }
});

test("fuzz: the flat side of a triangle and both sides of a rectangle move less than the tolerance from first to last touch", () => {
  for (const seed of [66, ...SEEDS]) {
    for (const p of scanPatterns(walk(seed, 400))) {
      if (p.kind !== "rectangle" && p.kind !== "ascending_triangle" && p.kind !== "descending_triangle") continue;
      const a = p.height / p.heightAtr, tol = PATTERN_RULES.flatTolAtr * a + 1e-9;
      const sides: boolean[] = p.kind === "rectangle" ? [true, false] : [p.kind === "ascending_triangle"];
      for (const high of sides) {
        const touch = p.points.filter((q) => q.high === high);
        assert.ok(Math.abs(touch[touch.length - 1].p - touch[0].p) <= tol, `${p.kind} seed ${seed}: flat side drifts ${(Math.abs(touch[touch.length - 1].p - touch[0].p) / a).toFixed(2)} ATR`);
      }
    }
  }
});

// ---- double top / bottom ----
// a rise from 90 to a top at 106, a valley at 98, a second top at 106.2
const DT_SHAPE: [number, number][] = [[20, 106], [10, 98], [10, 106.2]];
const lastOf = (bars: Bar[], kind: PatternKind) => { let found: Pattern | undefined; for (let k = 30; k <= bars.length; k++) { const p = of(scanPatterns(bars.slice(0, k)), kind)[0]; if (p) found = p; } return found; };

test("double top: listed with top, valley, top; confirmed on a close through the valley", () => {
  const bars = legs(90, [...DT_SHAPE, [8, 103], [8, 96], [6, 95]]);
  const forming = of(scanPatterns(bars.slice(0, 46)), "double_top")[0];
  assert.ok(forming, "listed once the second top is known");
  assert.equal(forming.state, "forming");
  assert.deepEqual(idx(forming), [20, 30, 40]);
  prices(forming, [106.2, 97.8, 106.4]);
  assert.deepEqual(forming.points.map((p) => p.high), [true, false, true]);
  assert.equal(forming.lines[0].role, "neckline");
  near(forming.lines[0].from.p, 97.8); near(forming.lines[0].to.p, 97.8);
  const done = lastOf(bars, "double_top")!;
  assert.equal(done.state, "confirmed"); assert.equal(done.breakout, "down");
  assert.ok(bars[done.confirmedAt!].c < 97.8);
  assert.equal(done.confirmedT, bars[done.confirmedAt!].t);
});

test("double top: dropped when price closes above the tops first", () => {
  const bars = legs(90, [...DT_SHAPE, [6, 103], [8, 109], [6, 110]]);
  assert.ok(of(scanPatterns(bars.slice(0, 46)), "double_top").length === 1);
  assert.equal(of(scanPatterns(bars), "double_top").length, 0);
});

test("double top: not listed when the valley is shallow or the tops are far apart", () => {
  assert.equal(lastOf(legs(90, [[20, 106], [10, 105.4], [10, 106.2], [8, 100]]), "double_top"), undefined, "shallow");
  assert.equal(lastOf(legs(90, [[20, 106], [10, 98], [10, 108.5], [8, 100]]), "double_top"), undefined, "tops 2.5 apart");
});

test("double bottom: the same shape upside down", () => {
  const bars = mirror(legs(90, [...DT_SHAPE, [8, 103], [8, 96], [6, 95]]), 200);
  const p = lastOf(bars, "double_bottom")!;
  assert.ok(p); assert.equal(p.bias, "bullish"); assert.equal(p.breakout, "up");
  assert.deepEqual(p.points.map((x) => x.high), [false, true, false]);
});

// ---- flags ----
// a pole from 100 to 112 in 10 bars, then a channel drifting down: 110, 111.5, 109.5, then a slow
// drift inside the channel until the last swing is known (5 bars after it)
const FLAG_SHAPE: [number, number][] = [[10, 100], [10, 112], [5, 110], [5, 111.5], [5, 109.5], [6, 110.3]];

test("bull flag: pole and channel listed; confirmed on a close above the upper side", () => {
  const bars = legs(104, [...FLAG_SHAPE, [8, 114], [6, 116]]);
  const forming = of(scanPatterns(bars.slice(0, 41)), "bull_flag")[0];
  assert.ok(forming, "listed when the last channel swing is known");
  assert.equal(forming.state, "forming");
  assert.deepEqual(idx(forming), [10, 20, 25, 30, 35]);
  assert.deepEqual(forming.points.map((p) => p.high), [false, true, false, true, false]);
  assert.deepEqual(forming.lines.map((l) => l.role), ["resistance", "support"]);
  near(forming.height, 112.2 - 99.8, "the pole");
  const done = lastOf(bars, "bull_flag")!;
  assert.equal(done.state, "confirmed"); assert.equal(done.breakout, "up");
});

test("bull flag: dropped on a close below the lower side, and when the channel runs too long", () => {
  const failed = legs(104, [...FLAG_SHAPE, [10, 106], [6, 105]]);
  assert.equal(of(scanPatterns(failed.slice(0, 41)), "bull_flag").length, 1);
  assert.equal(of(scanPatterns(failed), "bull_flag").length, 0);
  const long = legs(104, [...FLAG_SHAPE.slice(0, 5), [5, 111], [5, 109.2], [5, 110.6], [5, 109], [5, 110.4], [6, 110]]);
  assert.equal(of(scanPatterns(long), "bull_flag").filter((p) => p.state === "forming").length, 0);
});

test("bull flag: not listed after a slow pole or a deep pullback", () => {
  assert.equal(lastOf(legs(104, [[10, 100], [40, 112], [5, 110], [5, 111.5], [5, 109.5], [6, 110.3], [8, 114]]), "bull_flag"), undefined, "pole took 40 bars");
  assert.equal(lastOf(legs(104, [[10, 100], [10, 112], [5, 105], [5, 111.5], [5, 104.5], [6, 105.5], [10, 113]]), "bull_flag"), undefined, "gives back more than half");
});

test("bear flag: the same shape upside down", () => {
  const p = lastOf(mirror(legs(104, [...FLAG_SHAPE, [8, 114], [6, 116]]), 220), "bear_flag")!;
  assert.ok(p); assert.equal(p.bias, "bearish"); assert.equal(p.breakout, "down");
  assert.deepEqual(p.lines.map((l) => l.role), ["support", "resistance"]);
});
