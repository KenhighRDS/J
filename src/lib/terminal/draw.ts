// Drawings on the chart: what they are, how they are painted, how a pointer finds them, and how stored ones are checked.
// A drawing is kept as (time, price) points, so it stays on its candles when the chart scrolls, zooms or changes timeframe.
// No React and no DOM here apart from the 2D context the caller hands in.

/** bar time in seconds (may fall between two bars), price */
export type Pt = { t: number; p: number };
export type DrawKind = "pen" | "line" | "hline" | "rect" | "text";
/** pen: many points. line: 2. hline: 1 (only the price matters, it runs across the whole width).
 *  rect: 2 opposite corners. text: 1 point, the left end of the text at half its height. */
export type Drawing = { id: string; k: DrawKind; c: string; pts: Pt[]; text?: string };
export type Tool = "none" | DrawKind | "erase";
/** Colours that read on black; the first is the default. */
export const DRAW_COLORS: readonly string[] = ["#f5f5f7", "#e8c468", "#2fbf71", "#e5484d", "#6fa8ff"];
export type XY = { x: number; y: number };
export type ToXY = (t: number, p: number) => XY | null;

const MAX_ITEMS = 400, MAX_PEN = 2000, MAX_TEXT = 120;
const LINE = 2, TEXT = 13;
/** Inter at weight 500 runs close to 0.56 em per character; a little over keeps the hit box and the highlight around the text. */
const textWidth = (text: string, size: number) => text.length * size * 0.58;
const KINDS: readonly DrawKind[] = ["pen", "line", "hline", "rect", "text"];
const NEED: Record<DrawKind, number> = { pen: 1, line: 2, hline: 1, rect: 2, text: 1 };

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
    case "text": {
      const w = textWidth(d.text ?? "", TEXT), h = TEXT * 1.3;
      return x >= q[0].x - tol && x <= q[0].x + w + tol && y >= q[0].y - h / 2 - tol && y <= q[0].y + h / 2 + tol;
    }
  }
}

/** Draws every item, clipped to 0,0,w,h (the plot, so nothing lands on the price scale). `scale` multiplies the line
 *  width (2px at 1) and the text size (13px at 1). The canvas is not cleared and the context comes back as it was.
 *  `hot` is the id of an item to mark (the one the eraser is over). */
export function paint(ctx: CanvasRenderingContext2D, items: readonly Drawing[], toXY: ToXY, o: { scale: number; w: number; h: number; hot?: string | null }): void {
  const s = o.scale > 0 ? o.scale : 1, lw = LINE * s, size = TEXT * s;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, o.w, o.h); ctx.clip();
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  ctx.font = `500 ${size}px "Inter Variable", system-ui, sans-serif`;
  ctx.textBaseline = "middle"; ctx.textAlign = "left";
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
    if (d.k === "rect") { ctx.globalAlpha = 0.08; ctx.fillStyle = d.c; ctx.fill(); ctx.globalAlpha = 1; }
    if (hot) { ctx.lineWidth = lw + 6 * s; ctx.strokeStyle = "rgba(229,72,77,0.5)"; ctx.stroke(); }
    ctx.lineWidth = lw; ctx.strokeStyle = d.c; ctx.stroke();
  }
  ctx.restore();
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Checks drawings read from storage. Anything malformed is dropped, extra fields are left behind, and the result is
 *  capped: the newest 400 items, 2000 points in a pen stroke (thinned evenly, both ends kept), 120 characters of text. */
export function tidy(items: unknown): Drawing[] {
  if (!Array.isArray(items)) return [];
  const out: Drawing[] = [], seen = new Set<string>();
  for (const v of items) {
    if (!isObj(v)) continue;
    const { id, k, c, pts, text } = v;
    if (typeof id !== "string" || !id || id.length > 64 || seen.has(id)) continue;
    if (typeof k !== "string" || !KINDS.includes(k as DrawKind)) continue;
    if (typeof c !== "string" || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(c)) continue;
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
    const d: Drawing = { id, k: kind, c, pts: good };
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
