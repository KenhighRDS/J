// Drawings on the chart: what they are, how they are painted, how a pointer finds them, and how stored ones are checked.
// A drawing is kept as (time, price) points, so it stays on its candles when the chart scrolls, zooms or changes timeframe.
// No React and no DOM here apart from the 2D context the caller hands in.
import { fmtMove, indexOfTime, positionFigures, timeOfIndex } from "./math.ts";
import type { Bar } from "./types.ts";

/** bar time in seconds (may fall between two bars), price */
export type Pt = { t: number; p: number };
export type DrawKind = "pen" | "line" | "hline" | "rect" | "text" | "long" | "short";
/** pen: many points. line: 2. hline: 1 (only the price matters, it runs across the whole width).
 *  rect: 2 opposite corners. text: 1 point, the left end of the text at half its height.
 *  long, short: a planned trade, 3 points: the entry (its time is the box's left end), the target and the stop (their
 *  time is the right end). `f` and `fo` are a rectangle's fill colour and strength; without them it is filled with its
 *  line colour at 8%, as rectangles always were. */
export type Drawing = { id: string; k: DrawKind; c: string; pts: Pt[]; text?: string; f?: string; fo?: number };
export type Tool = "none" | DrawKind | "erase";
/** Colours that read on black (3:1 or more), for lines and fills; the first is the default. */
export const DRAW_COLORS: readonly string[] = ["#f5f5f7", "#e8c468", "#2fbf71", "#e5484d", "#6fa8ff", "#ff8a3d", "#b48cff", "#4cc9c0", "#ff6fae", "#b5e853", "#5ad1ff", "#9a9aa0"];
export const COLOR_NAMES: Record<string, string> = {
  "#f5f5f7": "White", "#e8c468": "Amber", "#2fbf71": "Green", "#e5484d": "Red", "#6fa8ff": "Blue", "#ff8a3d": "Orange",
  "#b48cff": "Violet", "#4cc9c0": "Teal", "#ff6fae": "Pink", "#b5e853": "Lime", "#5ad1ff": "Sky", "#9a9aa0": "Grey",
};
/** How strongly a rectangle is filled. */
export const FILL_STEPS: readonly { a: number; label: string }[] = [{ a: 0, label: "No fill" }, { a: 0.1, label: "Faint" }, { a: 0.25, label: "Medium" }, { a: 0.45, label: "Strong" }];
/** A rectangle's fill: its own colour and strength, or its line colour at 8%. */
export const fillOf = (d: Pick<Drawing, "c" | "f" | "fo">) => ({ color: d.f ?? d.c, alpha: d.fo ?? 0.08 });
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export type XY = { x: number; y: number };
export type ToXY = (t: number, p: number) => XY | null;

const MAX_ITEMS = 400, MAX_PEN = 2000, MAX_TEXT = 120;
const LINE = 2, TEXT = 13;
/** Inter at weight 500 runs close to 0.56 em per character; a little over keeps the hit box and the highlight around the text. */
const textWidth = (text: string, size: number) => text.length * size * 0.58;
const KINDS: readonly DrawKind[] = ["pen", "line", "hline", "rect", "text", "long", "short"];
const NEED: Record<DrawKind, number> = { pen: 1, line: 2, hline: 1, rect: 2, text: 1, long: 3, short: 3 };
const isBox = (k: DrawKind) => k === "long" || k === "short";
const ZONE = { tp: "rgba(47,191,113,0.22)", sl: "rgba(229,72,77,0.20)", tpEdge: "rgba(47,191,113,0.9)", slEdge: "rgba(229,72,77,0.9)", up: "#2fbf71", down: "#e5484d", chrome: "#bfc3c9" };

/** A new long or short box at `entry`: the stop 1.5 average candle ranges away (the last 14 candles before it), the
 *  target twice as far, 20 candles wide. Null without candles. */
export function positionBox(kind: "long" | "short", entry: Pt, bars: readonly Bar[]): Pt[] | null {
  if (!bars.length || !(entry.p > 0)) return null;
  const end = Math.max(0, Math.min(bars.length - 1, Math.round(indexOfTime(bars, entry.t))));
  const recent = bars.slice(Math.max(0, end - 13), end + 1);
  const avg = recent.reduce((a, b) => a + (b.h - b.l), 0) / recent.length;
  const risk = avg > 0 ? avg * 1.5 : entry.p * 0.002, s = kind === "long" ? 1 : -1;
  const t1 = timeOfIndex(bars, indexOfTime(bars, entry.t) + 20);
  return [{ t: entry.t, p: entry.p }, { t: t1, p: entry.p + s * risk * 2 }, { t: t1, p: entry.p - s * risk }];
}
/** Does a long or short box have its target on the winning side, its stop on the losing side and its right end after its left? */
const boxOk = (k: DrawKind, pts: readonly Pt[]) => {
  const [e, tp, sl] = pts, s = k === "long" ? 1 : -1;
  return s * (tp.p - e.p) > 0 && s * (e.p - sl.p) > 0 && tp.t > e.t && sl.t === tp.t;
};

/** Ramer-Douglas-Peucker: drops the points that lie within `eps` of the line through their neighbours. Both ends stay. */
export function simplify(pts: readonly XY[], eps: number): XY[] {
  const n = pts.length;
  if (n <= 2 || !(eps > 0)) return pts.map((p) => ({ x: p.x, y: p.y }));
  const keep = new Uint8Array(n); keep[0] = 1; keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = -1, most = eps;
    for (let i = a + 1; i < b; i++) { const d = segDist(pts[i].x, pts[i].y, pts[a], pts[b]); if (d > most) { most = d; far = i; } }
    if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  const out: XY[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push({ x: pts[i].x, y: pts[i].y });
  return out;
}

/** Distance from (x,y) to the segment a-b. */
function segDist(x: number, y: number, a: XY, b: XY): number {
  const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
  const k = len > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0;
  return Math.hypot(x - (a.x + k * dx), y - (a.y + k * dy));
}

/** The drawing's points on screen, or null while the chart cannot place them. */
function place(d: Drawing, toXY: ToXY): XY[] | null {
  if (d.pts.length < NEED[d.k]) return null;
  const out: XY[] = [];
  for (const p of d.pts) {
    const q = toXY(p.t, p.p);
    if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.y)) return null;
    out.push(q);
  }
  return out;
}

/** Is (x,y) on the drawing, within `tol` pixels? `width` is the width of the plot (a level runs across all of it).
 *  A box is found by its outline, so a drawing inside a box can still be picked. */
export function hit(d: Drawing, toXY: ToXY, x: number, y: number, tol: number, width: number): boolean {
  const q = place(d, toXY);
  if (!q) return false;
  switch (d.k) {
    case "hline": return x >= -tol && x <= width + tol && Math.abs(y - q[0].y) <= tol;
    case "line": return segDist(x, y, q[0], q[1]) <= tol;
    case "pen": {
      if (q.length === 1) return Math.hypot(x - q[0].x, y - q[0].y) <= tol + LINE;
      for (let i = 1; i < q.length; i++) if (segDist(x, y, q[i - 1], q[i]) <= tol) return true;
      return false;
    }
    case "rect": {
      const a = q[0], b = q[1], c1 = { x: b.x, y: a.y }, c2 = { x: a.x, y: b.y };
      return segDist(x, y, a, c1) <= tol || segDist(x, y, c1, b) <= tol || segDist(x, y, b, c2) <= tol || segDist(x, y, c2, a) <= tol;
    }
    case "long": case "short": {   // a planned trade is found anywhere inside it
      const xa = Math.min(q[0].x, q[1].x), xb = Math.max(q[0].x, q[1].x), ya = Math.min(q[1].y, q[2].y), yb = Math.max(q[1].y, q[2].y);
      return x >= xa - tol && x <= xb + tol && y >= ya - tol && y <= yb + tol;
    }
    case "text": {
      const w = textWidth(d.text ?? "", TEXT), h = TEXT * 1.3;
      return x >= q[0].x - tol && x <= q[0].x + w + tol && y >= q[0].y - h / 2 - tol && y <= q[0].y + h / 2 + tol;
    }
  }
}

/** Draws every item, clipped to 0,0,w,h (the plot, so nothing lands on the price scale). `scale` multiplies the line
 *  width (2px at 1) and the text size (13px at 1). The canvas is not cleared and the context comes back as it was.
 *  `hot` is the id of an item to mark in red (the one the eraser is over), `over` the one the pointer rests on, and
 *  `sel` the selected one: it gets its grips, or a frame when it has none. */
export function paint(ctx: CanvasRenderingContext2D, items: readonly Drawing[], toXY: ToXY, o: { scale: number; w: number; h: number; hot?: string | null; over?: string | null; sel?: string | null; pip?: number; unit?: "pips" | "pct" }): void {
  const s = o.scale > 0 ? o.scale : 1, lw = LINE * s, size = TEXT * s;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, o.w, o.h); ctx.clip();
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  ctx.font = `500 ${size}px "Inter Variable", system-ui, sans-serif`;
  ctx.textBaseline = "middle"; ctx.textAlign = "left";
  const glow = (d: Drawing) => (o.over != null && o.over === d.id) || (o.sel != null && o.sel === d.id);
  for (const d of items) {
    const q = place(d, toXY);
    if (!q) continue;
    const hot = o.hot != null && o.hot === d.id;
    // skip what is entirely out of sight (a level only has a height)
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of q) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
    if (d.k === "hline") { x0 = 0; x1 = o.w; }
    if (d.k === "text") { x1 = x0 + textWidth(d.text ?? "", size); y0 -= size; y1 += size; }
    const m = lw + 8 * s;
    if (x1 < -m || x0 > o.w + m || y1 < -m || y0 > o.h + m) continue;

    if (d.k === "text") {
      const text = d.text ?? "";
      if (hot) { ctx.fillStyle = "rgba(229,72,77,0.35)"; ctx.fillRect(q[0].x - 4 * s, q[0].y - size * 0.8, textWidth(text, size) + 8 * s, size * 1.6); }
      // a dark edge keeps the words readable over candles
      ctx.lineWidth = 3 * s; ctx.strokeStyle = "rgba(0,0,0,0.85)"; ctx.strokeText(text, q[0].x, q[0].y);
      ctx.fillStyle = d.c; ctx.fillText(text, q[0].x, q[0].y);
      continue;
    }
    if (isBox(d.k)) { paintBox(ctx, d, q, s, hot || glow(d), o.pip ?? 0, o.unit ?? "pips", o.w); continue; }
    if (d.k === "pen" && q.length === 1) {
      if (hot) { ctx.fillStyle = "rgba(229,72,77,0.5)"; ctx.beginPath(); ctx.arc(q[0].x, q[0].y, lw + 3 * s, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = d.c; ctx.beginPath(); ctx.arc(q[0].x, q[0].y, lw, 0, Math.PI * 2); ctx.fill();
      continue;
    }
    ctx.beginPath();
    if (d.k === "hline") { ctx.moveTo(0, q[0].y); ctx.lineTo(o.w, q[0].y); }
    else if (d.k === "rect") ctx.rect(Math.min(q[0].x, q[1].x), Math.min(q[0].y, q[1].y), Math.abs(q[1].x - q[0].x), Math.abs(q[1].y - q[0].y));
    else {
      ctx.moveTo(q[0].x, q[0].y);
      // a pen stroke runs through the middle of each pair of points, which rounds the corners the simplifier left
      for (let i = 1; i < q.length - 1; i++) ctx.quadraticCurveTo(q[i].x, q[i].y, (q[i].x + q[i + 1].x) / 2, (q[i].y + q[i + 1].y) / 2);
      ctx.lineTo(q[q.length - 1].x, q[q.length - 1].y);
    }
    if (d.k === "rect") { const f = fillOf(d); if (f.alpha > 0) { ctx.globalAlpha = f.alpha; ctx.fillStyle = f.color; ctx.fill(); ctx.globalAlpha = 1; } }
    if (hot) { ctx.lineWidth = lw + 6 * s; ctx.strokeStyle = "rgba(229,72,77,0.5)"; ctx.stroke(); }
    else if (glow(d)) { ctx.lineWidth = lw + 6 * s; ctx.strokeStyle = "rgba(245,245,247,0.16)"; ctx.stroke(); }
    ctx.lineWidth = lw; ctx.strokeStyle = d.c; ctx.stroke();
  }
  // the selected drawing: grips where it can be reshaped, a dashed frame where it can only be moved
  const picked = o.sel != null ? items.find((d) => d.id === o.sel) : undefined, q = picked ? place(picked, toXY) : null;
  if (picked && q) {
    const g = grips(picked, toXY, o.w);
    if (g.length) {
      for (const p of g) { ctx.beginPath(); ctx.arc(p.x, p.y, 4.5 * s, 0, Math.PI * 2); ctx.fillStyle = "#000"; ctx.fill(); ctx.lineWidth = 1.5 * s; ctx.strokeStyle = picked.c; ctx.stroke(); }
    } else {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of q) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
      if (picked.k === "text") { x1 = x0 + textWidth(picked.text ?? "", size); y0 -= size * 0.65; y1 += size * 0.65; }
      const pad = 6 * s;
      ctx.setLineDash([4 * s, 3 * s]); ctx.lineWidth = s; ctx.strokeStyle = "rgba(245,245,247,0.55)";
      ctx.strokeRect(x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad);
      ctx.setLineDash([]);
    }
  }
  ctx.restore();
}

/** Where a drawing can be taken to reshape it, on screen: both ends of a line, the four corners of a box (the two
 *  stored ones first), the middle of a level. A pen stroke and a text have none: they are moved as a whole. */
export function grips(d: Drawing, toXY: ToXY, width: number): XY[] {
  const q = place(d, toXY);
  if (!q) return [];
  if (d.k === "line") return [q[0], q[1]];
  if (d.k === "rect") return [q[0], q[1], { x: q[1].x, y: q[0].y }, { x: q[0].x, y: q[1].y }];
  if (d.k === "hline") return [{ x: width / 2, y: q[0].y }];
  // a long or short box: the target and the stop on its left edge (clear of the figures in the middle), its right end, its entry
  if (isBox(d.k)) return [{ x: q[0].x, y: q[1].y }, { x: q[0].x, y: q[2].y }, { x: q[1].x, y: q[0].y }, { x: q[0].x, y: q[0].y }];
  return [];
}

/** A long or short box: the target zone, the stop zone, the entry line, and its figures in pips (or %) with reward to risk,
 *  as the box of an open trade shows them. */
function paintBox(ctx: CanvasRenderingContext2D, d: Drawing, q: XY[], s: number, lit: boolean, pip: number, unit: "pips" | "pct", w0: number) {
  const [e, tp, sl] = d.pts, side = d.k === "long" ? "buy" : "sell";
  const xa = Math.min(q[0].x, q[1].x), w = Math.max(1, Math.abs(q[1].x - q[0].x)), ey = q[0].y, ty = q[1].y, sy = q[2].y;
  ctx.fillStyle = ZONE.tp; ctx.fillRect(xa, Math.min(ey, ty), w, Math.abs(ty - ey));
  ctx.fillStyle = ZONE.sl; ctx.fillRect(xa, Math.min(ey, sy), w, Math.abs(sy - ey));
  ctx.fillStyle = ZONE.tpEdge; ctx.fillRect(xa, ty - 0.5 * s, w, s);
  ctx.fillStyle = ZONE.slEdge; ctx.fillRect(xa, sy - 0.5 * s, w, s);
  ctx.fillStyle = lit ? "#f5f5f7" : ZONE.chrome; ctx.fillRect(xa, ey - 0.75 * s, w, 1.5 * s);
  if (lit) { ctx.lineWidth = s; ctx.strokeStyle = "rgba(245,245,247,0.5)"; ctx.strokeRect(xa, Math.min(ty, sy), w, Math.abs(sy - ty)); }
  const f = positionFigures(side, e.p, sl.p, tp.p, null, pip, unit);
  const size = Math.round(11 * s), gap = size + 4 * s, cx = xa + w / 2;
  ctx.save();
  ctx.font = `600 ${size}px "Inter Variable", system-ui, sans-serif`; ctx.textBaseline = "middle";
  const tag = (text: string, y: number, bg: string) => {
    // centred on the box, but kept inside the plot so a box running off the right edge can still be read
    const tw = (ctx.measureText(text) as TextMetrics | undefined)?.width ?? textWidth(text, size), pw = tw + 12 * s, ph = size + 8 * s;
    const x = Math.max(4 * s, Math.min(w0 - pw - 4 * s, cx - pw / 2));
    ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(x, y - ph / 2, pw, ph, 4 * s); ctx.fill();
    ctx.fillStyle = "#000"; ctx.fillText(text, x + 6 * s, y + 0.5);
  };
  if (f.target != null) tag(`Target ${fmtMove(unit, f.target)}`, ty + (ty < ey ? -gap : gap), ZONE.up);
  if (f.stop != null) tag(`Stop ${fmtMove(unit, -f.stop)}`, sy + (sy > ey ? gap : -gap), ZONE.down);
  tag([d.k === "long" ? "Long" : "Short", f.ratio != null ? `R:R ${f.ratio.toFixed(2)}` : ""].filter(Boolean).join("   "), ey, ZONE.chrome);
  ctx.restore();
}

/** The grip under (x,y), as its index in grips(), or -1. */
export function gripAt(d: Drawing, toXY: ToXY, x: number, y: number, tol: number, width: number): number {
  const g = grips(d, toXY, width);
  for (let i = 0; i < g.length; i++) if (Math.hypot(x - g[i].x, y - g[i].y) <= tol) return i;
  return -1;
}

/** The drawing with grip `i` taken to `to`. The other end of a line and the opposite corner of a box stay put. */
export function reshape(d: Drawing, i: number, to: Pt): Drawing {
  const a = d.pts[0], b = d.pts[1];
  if (d.k === "hline") return { ...d, pts: [{ t: a.t, p: to.p }] };
  if (d.k === "line" && b) return { ...d, pts: i === 0 ? [to, b] : [a, to] };
  if (isBox(d.k) && d.pts.length === 3) {
    // 0 target edge, 1 stop edge, 2 right end, 3 entry (and left end). Each side stays on its side of the entry.
    const [e, tp, sl] = d.pts, s = d.k === "long" ? 1 : -1, eps = Math.max(Math.abs(e.p) * 1e-4, 1e-9);   // a stop or target at least 0.01% from the entry
    if (i === 0) return { ...d, pts: [e, { t: tp.t, p: s > 0 ? Math.max(to.p, e.p + eps) : Math.min(to.p, e.p - eps) }, sl] };
    if (i === 1) return { ...d, pts: [e, tp, { t: sl.t, p: s > 0 ? Math.min(to.p, e.p - eps) : Math.max(to.p, e.p + eps) }] };
    if (i === 2) { const t1 = to.t > e.t ? to.t : tp.t; return { ...d, pts: [e, { t: t1, p: tp.p }, { t: t1, p: sl.p }] }; }
    const lo = Math.min(tp.p, sl.p) + eps, hi = Math.max(tp.p, sl.p) - eps;
    return { ...d, pts: [{ t: to.t < tp.t ? to.t : e.t, p: Math.max(lo, Math.min(hi, to.p)) }, tp, sl] };
  }
  if (d.k === "rect" && b) {
    if (i === 0) return { ...d, pts: [to, b] };
    if (i === 1) return { ...d, pts: [a, to] };
    if (i === 2) return { ...d, pts: [{ t: a.t, p: to.p }, { t: to.t, p: b.p }] };   // the corner at b's time and a's price
    return { ...d, pts: [{ t: to.t, p: a.p }, { t: b.t, p: to.p }] };                 // the corner at a's time and b's price
  }
  return d;
}

/** The drawing moved by (dx,dy) pixels. Done on screen and read back, so it keeps its shape as drawn whatever the
 *  spacing of the bars under it. Null when the chart cannot place it. */
export function shift(d: Drawing, toXY: ToXY, fromXY: (x: number, y: number) => Pt | null, dx: number, dy: number): Drawing | null {
  const q = place(d, toXY);
  if (!q) return null;
  const pts: Pt[] = [];
  for (const p of q) { const pt = fromXY(p.x + dx, p.y + dy); if (!pt || !Number.isFinite(pt.t) || !Number.isFinite(pt.p)) return null; pts.push(pt); }
  return { ...d, pts };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Checks drawings read from storage. Anything malformed is dropped, extra fields are left behind, and the result is
 *  capped: the newest 400 items, 2000 points in a pen stroke (thinned evenly, both ends kept), 120 characters of text. */
export function tidy(items: unknown): Drawing[] {
  if (!Array.isArray(items)) return [];
  const out: Drawing[] = [], seen = new Set<string>();
  for (const v of items) {
    if (!isObj(v)) continue;
    const { id, k, c, pts, text, f, fo } = v;
    if (typeof id !== "string" || !id || id.length > 64 || seen.has(id)) continue;
    if (typeof k !== "string" || !KINDS.includes(k as DrawKind)) continue;
    if (typeof c !== "string" || !HEX.test(c)) continue;
    if (!Array.isArray(pts)) continue;
    const kind = k as DrawKind;
    let good: Pt[] = [], bad = false;
    for (const p of pts) {
      if (!isObj(p) || typeof p.t !== "number" || typeof p.p !== "number" || !Number.isFinite(p.t) || !Number.isFinite(p.p)) { bad = true; break; }
      good.push({ t: p.t, p: p.p });
    }
    if (bad || good.length < NEED[kind]) continue;
    if (kind !== "pen") good = good.slice(0, NEED[kind]);
    else if (good.length > MAX_PEN) { const all = good, n = all.length; good = Array.from({ length: MAX_PEN }, (_, i) => all[Math.round((i * (n - 1)) / (MAX_PEN - 1))]); }
    if (isBox(kind) && !boxOk(kind, good)) continue;
    const d: Drawing = { id, k: kind, c, pts: good };
    if (kind === "rect") {
      if (typeof f === "string" && HEX.test(f)) d.f = f;
      if (typeof fo === "number" && fo >= 0 && fo <= 1) d.fo = fo;
    }
    if (kind === "text") {
      // eslint-disable-next-line no-control-regex
      const clean = typeof text === "string" ? text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, MAX_TEXT).trim() : "";
      if (!clean) continue;
      d.text = clean;
    }
    seen.add(id); out.push(d);
  }
  return out.length > MAX_ITEMS ? out.slice(-MAX_ITEMS) : out;
}
