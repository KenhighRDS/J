// Chart pattern scanner. Pure, deterministic, and built so that it cannot repaint.
//
// HOW LOOK-AHEAD IS RULED OUT
// The scan is a replay: it walks the bars once, oldest to newest, and at bar j it only reads
// bars 0..j. A swing at bar i is used from bar i + span on (its `knownAt`), never earlier. A shape is
// "born" at the bar where its last swing becomes known; everything that defines it (points, lines,
// height, ATR) is fixed at that bar and never recomputed. After that only its state can change:
// forming -> confirmed, or forming / confirmed -> gone (and gone is for good). So the result for
// the first k bars is exactly the state this replay had after bar k - 1 of any longer series.
//
// Swings are NOT merged into an alternating zigzag: "keep the higher of two highs in a row" would
// replace a swing that was already reported once a later one appears. Shapes are searched directly
// over the raw swing list instead.
//
// Only closed bars may be passed in; the last bar is treated as closed.

import type { Bar, Pattern, PatternKind, PatternLine, PatternPoint, ScanOptions } from "./types.ts";
import { atr } from "./indicators.ts";

export type Pivot = {
  /** bar index of the swing */
  i: number;
  /** that bar's time */
  t: number;
  /** the swing price: the bar's high for a swing high, its low for a swing low */
  p: number;
  kind: "high" | "low";
  /** index of the bar at whose close the swing is known: i + span */
  knownAt: number;
};

/**
 * Every tolerance below is a multiple of ATR (MT5 iATR, period `atrPeriod`) taken at the bar where
 * the shape became known, except the entries marked "ratio" / "bars", which compare the shape with
 * itself (time symmetry, width) and have no price unit.
 */
export const PATTERN_RULES = {
  /** minimum height of any shape, in ATR. Smaller swings are ordinary noise of ~1 ATR bars. */
  minHeightAtr: 1.5,
  /** bars: minimum width of a shape = this x pivotSpan (first to last swing). */
  minWidthSpans: 4,
  /** bars: maximum width of a shape = this x pivotSpan. Bounds the search; 200 bars at the default span. */
  maxWidthSpans: 40,

  /** head and shoulders: the head is beyond EACH shoulder by at least this many ATR. */
  hsHeadAboveAtr: 0.5,
  /** head and shoulders: the two shoulders are within this many ATR of each other. */
  hsShoulderTolAtr: 1.0,
  /** head and shoulders: each shoulder stands off the neckline (at its own bar) by at least this many ATR. */
  hsShoulderOffNeckAtr: 0.5,
  /** ratio: the longer of (left shoulder -> head) and (head -> right shoulder), in bars, is at most this x the shorter. */
  hsTimeSymmetry: 2.5,
  /**
   * ratio: prior move. The left shoulder must stand at least this x the pattern height beyond the
   * extreme of the bars before the pattern (as many bars as the pattern is wide, or all there are).
   */
  hsPriorMoveHeights: 1.0,
  /** head and shoulders: a close has to be beyond the neckline by more than this many ATR (0 = any close beyond). */
  hsNeckBreakAtr: 0,

  /** flat side of a rectangle / triangle: every touch is within this many ATR of the touches' average. */
  flatTolAtr: 0.5,
  /** rectangle / triangle: a close beyond a side by MORE than this many ATR is the breakout. */
  breakAtr: 0.1,
  /**
   * sloped side of a triangle: each later swing is beyond the previous one by at least this many ATR,
   * and the first-to-last change is more than 2 x flatTolAtr (so a sloped side can never also pass as flat).
   */
  triStepAtr: 0.5,
  /** triangle: the last swing of the sloped side is still at least this many ATR away from the flat side. */
  triMinGapAtr: 0.5,

  /** double top / bottom: the two tops are within this many ATR of each other. */
  dtTopTolAtr: 0.75,
  /** double top / bottom: the valley between them is at least this many ATR below the lower top. */
  dtMinDepthAtr: 2.0,

  /** flag: the pole moves at least this many ATR... */
  flagPoleAtr: 4,
  /** ...within at most this many swing spans (bars = this x pivotSpan). */
  flagPoleMaxSpans: 4,
  /** flag: the channel (pole top to now) lasts at most this many swing spans; longer and it is dropped. */
  flagMaxSpans: 6,
  /** flag: neither channel side may slope with the pole by more than this many ATR per bar. */
  flagSlopeAtr: 0.05,
  /** ratio: the channel's width at its end is within 1/this and this x its width at its start. */
  flagWidthRatio: 2,
  /** ratio: the channel gives back at most this share of the pole. */
  flagMaxRetrace: 0.5,
} as const;

const DEFAULTS = { pivotSpan: 5, atrPeriod: 14, maxAgeBars: 60, keepConfirmedBars: 10 } as const;

function wholeNumber(value: number, min: number, name: string): number {
  if (!Number.isInteger(value) || value < min) throw new RangeError(`${name} must be a whole number >= ${min}, got ${value}`);
  return value;
}

/**
 * Swing highs and lows.
 *
 * Swing high at bar i: its high is STRICTLY greater than the highs of the `span` bars before it and
 * greater than OR EQUAL to the highs of the `span` bars after it. Tie rule: of several equal highs
 * in a row the first one is the swing. Swing low: mirrored (strictly lower than before, lower or
 * equal after). A swing needs `span` bars on both sides, so it is only known at bar i + span.
 *
 * Returned oldest first (a bar that is both: high before low), unmerged. Appending bars only ever
 * appends swings: what was returned for a shorter series is returned unchanged for a longer one.
 */
export function findPivots(bars: readonly Bar[], span: number): Pivot[] {
  wholeNumber(span, 1, "span");
  const out: Pivot[] = [];
  for (let i = span; i + span < bars.length; i++) {
    const { h, l, t } = bars[i];
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= span && (isHigh || isLow); k++) {
      const before = bars[i - k];
      const after = bars[i + k];
      if (!(h > before.h && h >= after.h)) isHigh = false;
      if (!(l < before.l && l <= after.l)) isLow = false;
    }
    if (isHigh) out.push({ i, t, p: h, kind: "high", knownAt: i + span });
    if (isLow) out.push({ i, t, p: l, kind: "low", knownAt: i + span });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Internals. Bullish shapes are found by running the bearish detector on the mirrored series
// (prices negated, highs and lows swapped), so each rule is written once.
// ---------------------------------------------------------------------------------------------

type VPivot = { i: number; p: number; high: boolean };

type View = {
  /** +1: the real series. -1: mirrored (every price negated). */
  sg: 1 | -1;
  up: number[];
  dn: number[];
  cl: number[];
  /** all swings oldest first, same order and indices in both views */
  all: VPivot[];
  highs: VPivot[];
  lows: VPivot[];
};

/** A straight line: price p at bar i, slope m per bar. */
type Ln = { i: number; p: number; m: number };
const at = (ln: Ln, j: number) => ln.p + ln.m * (j - ln.i);

type Live = {
  pat: Pattern;
  view: View;
  /** in view prices: a close above `top` + buf confirms "up", a close below `bot` - buf confirms "down" */
  top: Ln | null;
  bot: Ln | null;
  buf: number;
  /** in view prices: a close above this before confirmation kills the shape (the head) */
  voidAbove: number | null;
  /** bar index from which a still-forming shape is dropped (a triangle's apex) */
  expireAt: number | null;
  /** in view prices: a close below this line by more than buf before confirmation kills the shape (a flag's other side) */
  voidBelow?: Ln | null;
};

type Ctx = {
  bars: readonly Bar[];
  /** ATR at the bar where the shape becomes known */
  a: number;
  /** that bar */
  knownAt: number;
  minW: number;
  maxW: number;
};

function maxOf(xs: number[], from: number, to: number): number {
  let m = -Infinity;
  for (let k = from; k <= to; k++) if (xs[k] > m) m = xs[k];
  return m;
}

function minOf(xs: number[], from: number, to: number): number {
  let m = Infinity;
  for (let k = from; k <= to; k++) if (xs[k] < m) m = xs[k];
  return m;
}

/** The lowest swing low strictly between two bars (the earliest on a tie), or null. */
function lowestLowBetween(v: View, from: number, to: number): VPivot | null {
  let best: VPivot | null = null;
  for (let k = v.lows.length - 1; k >= 0; k--) {
    const x = v.lows[k];
    if (x.i >= to) continue;
    if (x.i <= from) break;
    if (best === null || x.p <= best.p) best = x;
  }
  return best;
}

function point(c: Ctx, v: View, x: { i: number; p: number; high?: boolean }): PatternPoint {
  const out: PatternPoint = { i: x.i, t: c.bars[x.i].t, p: v.sg * x.p };
  if (x.high !== undefined) out.high = v.sg === 1 ? x.high : !x.high;   // a high of the mirrored series is a real low
  return out;
}

/** The line between two bars of the shape, as two real chart points. */
function segment(c: Ctx, v: View, ln: Ln, from: number, to: number, role: PatternLine["role"]): PatternLine {
  return { from: point(c, v, { i: from, p: at(ln, from) }), to: point(c, v, { i: to, p: at(ln, to) }), role };
}

/**
 * Head and shoulders in view prices, with `rs` (a swing high) as the right shoulder.
 * Real series: bearish head and shoulders. Mirrored series: inverse head and shoulders.
 *
 * Points: left shoulder, neck 1, head, neck 2, right shoulder, where
 *   - the head is the highest high of the whole shape;
 *   - neck 1 / neck 2 are the lowest swing lows between shoulder and head, and no bar between
 *     them dips lower (so the neckline really joins the two troughs);
 *   - each shoulder is the highest high between itself and its trough.
 * Of all shapes ending at this right shoulder the tallest wins (the first found on an exact tie).
 */
function detectHeadShoulders(c: Ctx, v: View, rs: VPivot, rsRank: number): Live | null {
  const R = PATTERN_RULES;
  const { a } = c;
  let best: { ls: VPivot; l1: VPivot; head: VPivot; l2: VPivot; neck: Ln; height: number } | null = null;

  for (let hI = rsRank - 1; hI >= 0; hI--) {
    const head = v.highs[hI];
    const right = rs.i - head.i;
    if (right > c.maxW) break;
    if (head.p - rs.p < R.hsHeadAboveAtr * a) continue;
    if (maxOf(v.up, head.i, rs.i) > head.p) continue;
    const l2 = lowestLowBetween(v, head.i, rs.i);
    if (l2 === null) continue;
    if (minOf(v.dn, head.i, rs.i) < l2.p) continue;
    if (maxOf(v.up, l2.i, rs.i) > rs.p) continue;

    for (let sI = hI - 1; sI >= 0; sI--) {
      const ls = v.highs[sI];
      const left = head.i - ls.i;
      const width = rs.i - ls.i;
      if (width > c.maxW || left > R.hsTimeSymmetry * right) break;
      if (right > R.hsTimeSymmetry * left || width < c.minW) continue;
      if (Math.abs(ls.p - rs.p) > R.hsShoulderTolAtr * a) continue;
      if (head.p - ls.p < R.hsHeadAboveAtr * a) continue;
      if (maxOf(v.up, ls.i, head.i) > head.p) continue;
      const l1 = lowestLowBetween(v, ls.i, head.i);
      if (l1 === null) continue;
      if (minOf(v.dn, ls.i, head.i) < l1.p) continue;
      if (maxOf(v.up, ls.i, l1.i) > ls.p) continue;

      const neck: Ln = { i: l1.i, p: l1.p, m: (l2.p - l1.p) / (l2.i - l1.i) };
      const height = head.p - at(neck, head.i);
      if (height < R.minHeightAtr * a) continue;
      if (ls.p - at(neck, ls.i) < R.hsShoulderOffNeckAtr * a) continue;
      if (rs.p - at(neck, rs.i) < R.hsShoulderOffNeckAtr * a) continue;
      // prior move: the market came up into the pattern from at least one pattern height below
      const base = minOf(v.dn, Math.max(0, ls.i - width), ls.i - 1);
      if (ls.p - base < R.hsPriorMoveHeights * height) continue;

      if (best === null || height > best.height) best = { ls, l1, head, l2, neck, height };
    }
  }
  if (best === null) return null;

  const pat: Pattern = {
    kind: v.sg === 1 ? "head_shoulders" : "inverse_head_shoulders",
    state: "forming",
    bias: v.sg === 1 ? "bearish" : "bullish",
    points: [best.ls, best.l1, best.head, best.l2, rs].map((x) => point(c, v, x)),
    lines: [{ from: point(c, v, best.l1), to: point(c, v, best.l2), role: "neckline" }],
    startIndex: best.ls.i,
    endIndex: rs.i,
    knownAt: c.knownAt,
    height: best.height,
    heightAtr: best.height / a,
  };
  return { pat, view: v, top: null, bot: best.neck, buf: R.hsNeckBreakAtr * a, voidAbove: best.head.p, expireAt: null };
}

/** How many times a list of touches switches between the two sides, plus one. */
function runs(touches: VPivot[]): number {
  let n = 0;
  for (let k = 0; k < touches.length; k++) if (k === 0 || touches[k].high !== touches[k - 1].high) n++;
  return n;
}

/**
 * Rectangle (real series only) with swing q as its last touch.
 *
 * For each earlier swing s as the first touch, take the swings s..q:
 *   - tops: the swing highs within 2 x tolerance of the highest one; bottoms: likewise from the lowest
 *     swing low. Swings in the middle of the box are ignored.
 *   - at least 2 tops and 2 bottoms, each within tolerance of its side's average, and the touches go
 *     top / bottom / top / bottom (at least 4 alternating runs).
 *   - no wick in the box goes beyond a side by more than the tolerance, and no close in the box is
 *     already a breakout.
 * Of all boxes ending at this swing the tallest wins (the wider on an exact tie).
 */
function detectRectangle(c: Ctx, v: View, q: number): Live | null {
  const R = PATTERN_RULES;
  const { a } = c;
  const tol = R.flatTolAtr * a;
  const brk = R.breakAtr * a;
  const last = v.all[q];
  let maxUp = -Infinity;
  let minDn = Infinity;
  let maxCl = -Infinity;
  let minCl = Infinity;
  let scanned = last.i + 1; // bars scanned so far: [scanned, last.i]
  let best: { touches: VPivot[]; top: number; bottom: number; start: number } | null = null;

  for (let s = q - 1; s >= 0; s--) {
    const first = v.all[s];
    const width = last.i - first.i;
    if (width > c.maxW) break;
    for (let x = scanned - 1; x >= first.i; x--) {
      if (v.up[x] > maxUp) maxUp = v.up[x];
      if (v.dn[x] < minDn) minDn = v.dn[x];
      if (v.cl[x] > maxCl) maxCl = v.cl[x];
      if (v.cl[x] < minCl) minCl = v.cl[x];
    }
    scanned = Math.min(scanned, first.i);
    if (width < c.minW || q - s + 1 < 4) continue;

    let hiMax = -Infinity;
    let loMin = Infinity;
    for (let k = s; k <= q; k++) {
      const x = v.all[k];
      if (x.high) hiMax = Math.max(hiMax, x.p);
      else loMin = Math.min(loMin, x.p);
    }
    const isTouch = (x: VPivot) => (x.high ? x.p >= hiMax - 2 * tol : x.p <= loMin + 2 * tol);
    if (!isTouch(first) || !isTouch(last)) continue;
    const touches: VPivot[] = [];
    let topSum = 0;
    let topN = 0;
    let botSum = 0;
    let botN = 0;
    for (let k = s; k <= q; k++) {
      const x = v.all[k];
      if (!isTouch(x)) continue;
      touches.push(x);
      if (x.high) {
        topSum += x.p;
        topN++;
      } else {
        botSum += x.p;
        botN++;
      }
    }
    if (topN < 2 || botN < 2 || runs(touches) < 4) continue;
    const top = topSum / topN;
    const bottom = botSum / botN;
    if (!touches.every((x) => Math.abs(x.p - (x.high ? top : bottom)) <= tol)) continue;
    // each side flat from its first touch to its last, not only near its average (that lets a gentle channel through)
    const tops = touches.filter((x) => x.high), bots = touches.filter((x) => !x.high);
    if (Math.abs(tops[tops.length - 1].p - tops[0].p) > tol || Math.abs(bots[bots.length - 1].p - bots[0].p) > tol) continue;
    let lowestTop = Infinity;
    let highestBottom = -Infinity;
    for (const x of touches) {
      if (x.high) lowestTop = Math.min(lowestTop, x.p);
      else highestBottom = Math.max(highestBottom, x.p);
    }
    if (lowestTop <= highestBottom) continue;
    if (top - bottom < R.minHeightAtr * a) continue;
    if (maxUp > top + tol || minDn < bottom - tol) continue;
    if (maxCl > top + brk || minCl < bottom - brk) continue;

    if (best === null || top - bottom >= best.top - best.bottom) best = { touches, top, bottom, start: first.i };
  }
  if (best === null) return null;

  const top: Ln = { i: best.start, p: best.top, m: 0 };
  const bot: Ln = { i: best.start, p: best.bottom, m: 0 };
  const height = best.top - best.bottom;
  const pat: Pattern = {
    kind: "rectangle",
    state: "forming",
    bias: "neutral",
    points: best.touches.map((x) => point(c, v, x)),
    lines: [segment(c, v, top, best.start, last.i, "resistance"), segment(c, v, bot, best.start, last.i, "support")],
    startIndex: best.start,
    endIndex: last.i,
    knownAt: c.knownAt,
    height,
    heightAtr: height / a,
  };
  return { pat, view: v, top, bot, buf: brk, voidAbove: null, expireAt: null };
}

/**
 * Ascending triangle in view prices with swing q as its last point.
 * Real series: ascending triangle. Mirrored series: descending triangle.
 *
 * For each earlier swing s as the first point, take the swings s..q:
 *   - tops: the swing highs within 2 x tolerance of the highest one, at least 2, each within tolerance
 *     of their average (the flat side);
 *   - reaction lows: the lowest swing low before the first top, between each two tops in a row, and
 *     after the last top. At least 2, each higher than the one before by the step, rising by more than
 *     a flat side could; the sloped side is the line through the first and the last of them;
 *   - the points start at s and end at q and switch sides at least 3 times;
 *   - no wick inside goes beyond a side by more than the tolerance, no close inside is already a
 *     breakout, and the two sides have not met yet at the bar where the shape becomes known.
 * Of all triangles ending at this swing the tallest wins (the wider on an exact tie).
 */
function detectTriangle(c: Ctx, v: View, q: number): Live | null {
  const R = PATTERN_RULES;
  const { a } = c;
  const tol = R.flatTolAtr * a;
  const brk = R.breakAtr * a;
  const last = v.all[q];
  let best: { pts: VPivot[]; top: number; side: Ln; lowA: VPivot; lowZ: VPivot; start: number; height: number; apex: number } | null = null;

  for (let s = q - 1; s >= 0; s--) {
    const first = v.all[s];
    const width = last.i - first.i;
    if (width > c.maxW) break;
    if (width < c.minW || q - s + 1 < 4) continue;

    let hiMax = -Infinity;
    for (let k = s; k <= q; k++) if (v.all[k].high) hiMax = Math.max(hiMax, v.all[k].p);
    const isTop = (x: VPivot) => x.high && x.p >= hiMax - 2 * tol;

    const pts: VPivot[] = [];
    const tops: VPivot[] = [];
    const lows: VPivot[] = [];
    let pending: VPivot | null = null; // lowest swing low since the previous top
    for (let k = s; k <= q; k++) {
      const x = v.all[k];
      if (isTop(x)) {
        if (pending !== null) {
          lows.push(pending);
          pts.push(pending);
          pending = null;
        }
        tops.push(x);
        pts.push(x);
      } else if (!x.high && (pending === null || x.p < pending.p)) {
        pending = x;
      }
    }
    if (pending !== null) {
      lows.push(pending);
      pts.push(pending);
    }
    if (tops.length < 2 || lows.length < 2) continue;
    if (pts[0] !== first || pts[pts.length - 1] !== last) continue;
    if (runs(pts) < 4) continue;

    const top = tops.reduce((sum, x) => sum + x.p, 0) / tops.length;
    if (!tops.every((x) => Math.abs(x.p - top) <= tol)) continue;
    // flat from the first top to the last, not only near its average (that lets a symmetrical triangle through)
    if (Math.abs(tops[tops.length - 1].p - tops[0].p) > tol) continue;

    const lowA = lows[0];
    const lowZ = lows[lows.length - 1];
    let rising = true;
    for (let k = 1; k < lows.length; k++) if (lows[k].p - lows[k - 1].p < R.triStepAtr * a) rising = false;
    if (!rising || !(lowZ.p - lowA.p > 2 * tol)) continue;
    if (top - lowZ.p < R.triMinGapAtr * a) continue;
    const height = top - lowA.p;
    if (height < R.minHeightAtr * a) continue;

    const side: Ln = { i: lowA.i, p: lowA.p, m: (lowZ.p - lowA.p) / (lowZ.i - lowA.i) };
    const apex = lowA.i + (top - lowA.p) / side.m; // where the sloped side reaches the flat one
    if (!(apex > c.knownAt)) continue;

    let inside = true;
    for (let x = first.i; x <= last.i && inside; x++) {
      const floor = at(side, x);
      if (v.up[x] > top + tol || v.cl[x] > top + brk || v.dn[x] < floor - tol || v.cl[x] < floor - brk) inside = false;
    }
    if (!inside) continue;

    if (best === null || height >= best.height) best = { pts, top, side, lowA, lowZ, start: first.i, height, apex };
  }
  if (best === null) return null;

  const real = v.sg === 1;
  const flat: Ln = { i: best.start, p: best.top, m: 0 };
  const flatLine = segment(c, v, flat, best.start, last.i, real ? "resistance" : "support");
  const slopedLine: PatternLine = { from: point(c, v, best.lowA), to: point(c, v, best.lowZ), role: real ? "support" : "resistance" };
  const pat: Pattern = {
    kind: real ? "ascending_triangle" : "descending_triangle",
    state: "forming",
    bias: real ? "bullish" : "bearish",
    points: best.pts.map((x) => point(c, v, x)),
    lines: real ? [flatLine, slopedLine] : [slopedLine, flatLine],
    startIndex: best.start,
    endIndex: last.i,
    knownAt: c.knownAt,
    height: best.height,
    heightAtr: best.height / a,
  };
  return { pat, view: v, top: flat, bot: best.side, buf: brk, voidAbove: null, expireAt: best.apex };
}

/**
 * Double top in view prices with swing q (a swing high) as its second top.
 * Real series: double top. Mirrored series: double bottom.
 *
 * For each earlier swing high T1 between minW and maxW bars before q:
 *   - the two tops are within dtTopTolAtr of each other, and no bar between them is higher than the higher one;
 *   - the valley V is the lowest swing low between them, no bar between them dips below it, and it is at least
 *     dtMinDepthAtr below the lower top;
 *   - price came up into T1 by at least the shape's height (as many bars back as the shape is wide).
 * Confirms on a close below the valley line by breakAtr; gone on a close above the higher top by breakAtr first.
 * Of all double tops ending at this swing the tallest wins (the nearer first top on an exact tie).
 */
function detectDoubleTop(c: Ctx, v: View, q: number): Live | null {
  const R = PATTERN_RULES;
  const { a } = c;
  const t2 = v.all[q];
  if (!t2.high) return null;
  let best: { t1: VPivot; val: VPivot; height: number; hi: number } | null = null;
  for (let s = q - 1; s >= 0; s--) {
    const t1 = v.all[s];
    const width = t2.i - t1.i;
    if (width > c.maxW) break;
    if (!t1.high || width < c.minW || t1.i === 0) continue;
    if (Math.abs(t2.p - t1.p) > R.dtTopTolAtr * a) continue;
    const hi = Math.max(t1.p, t2.p);
    if (maxOf(v.up, t1.i + 1, t2.i - 1) > hi) continue;
    const val = lowestLowBetween(v, t1.i, t2.i);
    if (val === null || minOf(v.dn, t1.i, t2.i) < val.p) continue;
    if (Math.min(t1.p, t2.p) - val.p < R.dtMinDepthAtr * a) continue;
    const height = hi - val.p;
    if (height < R.minHeightAtr * a) continue;
    const base = minOf(v.dn, Math.max(0, t1.i - width), t1.i - 1);
    if (t1.p - base < R.hsPriorMoveHeights * height) continue;
    if (best === null || height > best.height) best = { t1, val, height, hi };
  }
  if (best === null) return null;
  const real = v.sg === 1;
  const valley: Ln = { i: best.val.i, p: best.val.p, m: 0 };
  const brk = R.breakAtr * a;
  const pat: Pattern = {
    kind: real ? "double_top" : "double_bottom",
    state: "forming",
    bias: real ? "bearish" : "bullish",
    points: [best.t1, best.val, t2].map((x) => point(c, v, x)),
    lines: [segment(c, v, valley, best.t1.i, t2.i, "neckline")],
    startIndex: best.t1.i,
    endIndex: t2.i,
    knownAt: c.knownAt,
    height: best.height,
    heightAtr: best.height / a,
  };
  return { pat, view: v, top: null, bot: valley, buf: brk, voidAbove: best.hi + brk, expireAt: null };
}

/**
 * Bull flag in view prices whose channel ends at swing q. Real series: bull flag. Mirrored series: bear flag.
 *
 * For each swing high P1 (the pole's top) at most flagMaxSpans swing spans before q:
 *   - the pole: the lowest swing low P0 at most flagPoleMaxSpans spans before P1, no bar between them lower, and
 *     P1 at least flagPoleAtr above it;
 *   - the channel: the swings from P1 to q, with at least two highs (P1 counts) and two lows; no bar in it above P1;
 *     upper side through P1 and the last high, lower side through the first and the last low; neither slopes up by
 *     more than flagSlopeAtr per bar; its width at the last low is within flagWidthRatio of its width at the first;
 *   - it gives back at most flagMaxRetrace of the pole, no wick leaves a side by more than flatTolAtr and no close by
 *     more than breakAtr.
 * Confirms on a close above the upper side by breakAtr; gone on a close below the lower side by breakAtr, or once the
 * channel is longer than flagMaxSpans spans. Of all flags ending at this swing the one with the tallest pole wins.
 */
function detectFlag(c: Ctx, v: View, q: number, span: number): Live | null {
  const R = PATTERN_RULES;
  const { a } = c;
  const tol = R.flatTolAtr * a, brk = R.breakAtr * a;
  const last = v.all[q];
  const maxLen = R.flagMaxSpans * span, maxPole = R.flagPoleMaxSpans * span;
  let best: { p0: VPivot; p1: VPivot; s: number; up: Ln; lo: Ln; lows: VPivot[]; pole: number } | null = null;
  for (let s = q - 1; s >= 0; s--) {
    const p1 = v.all[s];
    if (last.i - p1.i > maxLen) break;
    if (!p1.high) continue;
    if (maxOf(v.up, p1.i + 1, last.i) > p1.p) continue;
    // the pole
    let p0: VPivot | null = null;
    for (let k = s - 1; k >= 0 && p1.i - v.all[k].i <= maxPole; k--) { const x = v.all[k]; if (!x.high && (p0 === null || x.p < p0.p)) p0 = x; }
    if (p0 === null || minOf(v.dn, p0.i, p1.i) < p0.p) continue;
    const pole = p1.p - p0.p;
    if (pole < R.flagPoleAtr * a) continue;
    // the channel
    const highs: VPivot[] = [p1], lows: VPivot[] = [];
    for (let k = s + 1; k <= q; k++) (v.all[k].high ? highs : lows).push(v.all[k]);
    if (highs.length < 2 || lows.length < 2) continue;
    const hz = highs[highs.length - 1], l0 = lows[0], lz = lows[lows.length - 1];
    const up: Ln = { i: p1.i, p: p1.p, m: (hz.p - p1.p) / (hz.i - p1.i) };
    const lo: Ln = { i: l0.i, p: l0.p, m: (lz.p - l0.p) / (lz.i - l0.i) };
    if (up.m > R.flagSlopeAtr * a || lo.m > R.flagSlopeAtr * a) continue;
    const w0 = at(up, l0.i) - l0.p, w1 = at(up, lz.i) - lz.p;
    if (!(w0 > 0 && w1 > 0) || w1 > R.flagWidthRatio * w0 || w0 > R.flagWidthRatio * w1) continue;
    if (p1.p - minOf(v.dn, p1.i, last.i) > R.flagMaxRetrace * pole) continue;
    let inside = true;
    for (let x = p1.i + 1; x <= last.i && inside; x++) {
      const u = at(up, x), d = at(lo, x);
      if (v.up[x] > u + tol || v.cl[x] > u + brk || v.dn[x] < d - tol || v.cl[x] < d - brk) inside = false;
    }
    if (!inside) continue;
    if (best === null || pole > best.pole) best = { p0, p1, s, up, lo, lows, pole };
  }
  if (best === null) return null;
  const real = v.sg === 1;
  const pts = [best.p0, ...v.all.slice(best.s, q + 1)];
  const pat: Pattern = {
    kind: real ? "bull_flag" : "bear_flag",
    state: "forming",
    bias: real ? "bullish" : "bearish",
    points: pts.map((x) => point(c, v, x)),
    lines: [segment(c, v, best.up, best.p1.i, last.i, real ? "resistance" : "support"), segment(c, v, best.lo, best.lows[0].i, last.i, real ? "support" : "resistance")],
    startIndex: best.p0.i,
    endIndex: last.i,
    knownAt: c.knownAt,
    height: best.pole,
    heightAtr: best.pole / a,
  };
  return { pat, view: v, top: best.up, bot: null, buf: brk, voidAbove: null, voidBelow: best.lo, expireAt: best.p1.i + maxLen + 1 };
}

/**
 * Feed the close of bar j to a shape. Returns false when the shape is gone (invalidated, expired or
 * aged out). The only change it ever makes to a shape is forming -> confirmed.
 */
function advance(live: Live, j: number, maxAgeBars: number, keepConfirmedBars: number): boolean {
  const { pat, view } = live;
  if (pat.state === "forming") {
    if (live.expireAt !== null && j >= live.expireAt) return false;
    const close = view.cl[j];
    if (live.voidAbove !== null && close > live.voidAbove) return false;
    if (live.voidBelow && close < at(live.voidBelow, j) - live.buf) return false;
    let side: 1 | -1 | 0 = 0;
    if (live.top !== null && close > at(live.top, j) + live.buf) side = 1;
    else if (live.bot !== null && close < at(live.bot, j) - live.buf) side = -1;
    if (side !== 0) {
      const up = side * view.sg > 0;
      pat.state = "confirmed";
      pat.confirmedAt = j;
      pat.breakout = up ? "up" : "down";
      pat.bias = up ? "bullish" : "bearish";
    } else if (j - pat.endIndex > maxAgeBars) {
      return false;
    }
  }
  if (pat.state === "confirmed" && pat.confirmedAt !== undefined && j - pat.confirmedAt > keepConfirmedBars) return false;
  return true;
}

const KIND_ORDER: PatternKind[] = ["head_shoulders", "inverse_head_shoulders", "double_top", "double_bottom", "ascending_triangle", "descending_triangle", "rectangle", "bull_flag", "bear_flag"];

/**
 * Scan closed bars for head and shoulders (and inverse), double tops and bottoms, rectangles, ascending /
 * descending triangles and bull / bear flags. See PATTERN_RULES for every threshold.
 *
 * Life of a shape:
 *   - it appears at `knownAt` = the bar where its last swing is known (last swing + pivotSpan);
 *   - forming: no bar after the last swing has closed through a line;
 *   - confirmed: the first bar after the last swing that closed beyond a line (`confirmedAt`,
 *     `breakout`, and `bias` follows the breakout side). That bar can be EARLIER than `knownAt` when
 *     the break came within pivotSpan bars of the last swing: the shape and its breakout were then
 *     both first visible at `knownAt`. The earliest bar anyone could have acted is
 *     max(knownAt, confirmedAt);
 *   - gone: head and shoulders - a close beyond the head before confirmation; double top - a close
 *     beyond the higher top; flag - a close out the other side, or a pause longer than flagMaxSpans;
 *     triangle - still forming when the two sides meet; any forming shape whose last swing is more than `maxAgeBars`
 *     bars old (a break after that does not bring it back); any confirmed shape more than
 *     `keepConfirmedBars` bars after its breakout.
 *
 * At most one shape of a kind is born per swing (the tallest). When a new forming shape overlaps, in
 * bars, a forming shape of the same kind, the taller one is kept and the newer one on a tie; the
 * loser is gone for good. A shape that has already broken out when it is first seen is not added
 * next to a confirmed shape of the same kind it overlaps (one breakout, one pattern).
 *
 * Returned newest first (by `knownAt`).
 */
export function scanPatterns(bars: readonly Bar[], opts: ScanOptions = {}): Pattern[] {
  const span = wholeNumber(opts.pivotSpan ?? DEFAULTS.pivotSpan, 1, "pivotSpan");
  const atrPeriod = wholeNumber(opts.atrPeriod ?? DEFAULTS.atrPeriod, 1, "atrPeriod");
  const maxAgeBars = wholeNumber(opts.maxAgeBars ?? DEFAULTS.maxAgeBars, 0, "maxAgeBars");
  const keepConfirmedBars = wholeNumber(opts.keepConfirmedBars ?? DEFAULTS.keepConfirmedBars, 0, "keepConfirmedBars");

  const n = bars.length;
  const atrs = atr(bars, atrPeriod);
  const pivots = findPivots(bars, span);

  const hi = bars.map((b) => b.h);
  const lo = bars.map((b) => b.l);
  const cl = bars.map((b) => b.c);
  const neg = (xs: number[]) => xs.map((x) => -x);
  const realAll: VPivot[] = pivots.map((p) => ({ i: p.i, p: p.p, high: p.kind === "high" }));
  const mirrorAll: VPivot[] = pivots.map((p) => ({ i: p.i, p: -p.p, high: p.kind === "low" }));
  const real: View = { sg: 1, up: hi, dn: lo, cl, all: realAll, highs: realAll.filter((x) => x.high), lows: realAll.filter((x) => !x.high) };
  const mirror: View = { sg: -1, up: neg(lo), dn: neg(hi), cl: neg(cl), all: mirrorAll, highs: mirrorAll.filter((x) => x.high), lows: mirrorAll.filter((x) => !x.high) };
  // rank[q]: position of swing q among the swings of its own kind (the same number in both views)
  const rank: number[] = [];
  let highCount = 0;
  let lowCount = 0;
  for (const p of pivots) rank.push(p.kind === "high" ? highCount++ : lowCount++);

  let live: Live[] = [];
  let next = 0; // first swing not yet known
  /** every breakout so far, kept after its shape is gone: no later shape of that kind may be drawn across it */
  const breaks: { kind: PatternKind; at: number }[] = [];

  for (let j = 0; j < n; j++) {
    // 1. bar j closes: shapes already known react to it
    live = live.filter((x) => {
      const was = x.pat.state, keep = advance(x, j, maxAgeBars, keepConfirmedBars);
      if (was === "forming" && x.pat.state === "confirmed") breaks.push({ kind: x.pat.kind, at: x.pat.confirmedAt! });
      return keep;
    });

    // 2. swings that become known at this close may complete a shape
    for (; next < pivots.length && pivots[next].knownAt === j; next++) {
      const a = atrs[j];
      if (a === null || !(a > 0)) continue; // nothing to scale the tolerances with yet
      const q = next;
      const pivot = pivots[q];
      const c: Ctx = { bars, a, knownAt: j, minW: PATTERN_RULES.minWidthSpans * span, maxW: PATTERN_RULES.maxWidthSpans * span };
      // a swing high can be a right shoulder; a swing low is one on the mirrored series
      const hsView = pivot.kind === "high" ? real : mirror;
      const born = [
        detectHeadShoulders(c, hsView, hsView.all[q], rank[q]),
        detectTriangle(c, real, q),
        detectTriangle(c, mirror, q),
        detectRectangle(c, real, q),
        detectDoubleTop(c, real, q),
        detectDoubleTop(c, mirror, q),
        detectFlag(c, real, q, span),
        detectFlag(c, mirror, q, span),
      ];
      for (const fresh of born) {
        if (fresh === null) continue;
        // the bars between the swing and now have already closed: let the shape see them
        let alive = true;
        for (let x = pivot.i + 1; x <= j && alive; x++) alive = advance(fresh, x, maxAgeBars, keepConfirmedBars);
        if (!alive) continue;
        // a shape of the same kind already broke out inside this one: it would be the old shape redrawn over its breakout
        if (breaks.some((b) => b.kind === fresh.pat.kind && b.at >= fresh.pat.startIndex && b.at <= fresh.pat.endIndex)) continue;
        // shapes of the same kind that share bars with the new one
        const rivals = live.filter((x) => x.pat.kind === fresh.pat.kind && x.pat.endIndex >= fresh.pat.startIndex);
        if (fresh.pat.state === "forming") {
          const forming = rivals.filter((x) => x.pat.state === "forming");
          if (forming.some((x) => x.pat.height > fresh.pat.height)) continue; // the taller one stays
          live = live.filter((x) => !forming.includes(x));
        } else if (rivals.some((x) => x.pat.state === "confirmed")) {
          continue; // already broken out when first seen, and that breakout is on the chart: not twice
        }
        live.push(fresh);
        if (fresh.pat.state === "confirmed") breaks.push({ kind: fresh.pat.kind, at: fresh.pat.confirmedAt! });
      }
    }
  }

  return live
    .map((x) => (x.pat.confirmedAt !== undefined ? { ...x.pat, confirmedT: bars[x.pat.confirmedAt].t } : x.pat))
    .sort((x, y) => y.knownAt - x.knownAt || KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind));
}
