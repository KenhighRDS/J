// Writing on the chart: the layer that takes the pointer and paints the drawings, and the tools that pick what to draw.
// With no tool in hand a drawing can be picked up: click it to select it, drag it to move it, drag a grip to reshape
// it, Delete to remove it, click a text twice to change its words.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import type { ChartView } from "./Chart";
import { COLOR_NAMES, DRAW_COLORS, FILL_STEPS, fillOf, gripAt, hit, paint, positionBox, reshape, shift, simplify, type DrawKind, type Drawing, type Pt, type Tool } from "../../lib/terminal/draw";
import type { Bar } from "../../lib/terminal/types";

const MAX_ITEMS = 400, MAX_PEN = 2000, MAX_TEXT = 120;
/** the text box: its border and padding put the first letter this far in, and its middle this far down */
const BOX = { padX: 7, h: 26, w: 220 };

type Press = { id: number; x: number; y: number; lx: number; ly: number; hot: string | null };
/** a selected drawing held by the pointer: `grip` is the grip taken (-1: the whole drawing) */
type Grab = { id: number; x: number; y: number; item: Drawing; grip: number; moved: boolean; touch: boolean };
type Typing = { left: number; top: number; color: string; edit?: string; text?: string };
const colorName = (c: string) => COLOR_NAMES[c.toLowerCase()] ?? c;

/** The drawings of one chart. Sits inside <Chart view={ref}>, above the candles and under the price handles. */
export function DrawLayer({ view, items, onChange, tool, color, onToolDone, bars = [], pip = 0, unit = "pips" }: {
  view: RefObject<ChartView | null>; items: Drawing[]; onChange: (items: Drawing[]) => void; tool: Tool; color: string; onToolDone: () => void;
  /** the chart's candles (they size a new long or short box), and how its figures are told: in pips of `pip`, or in % */
  bars?: readonly Bar[]; pip?: number; unit?: "pips" | "pct";
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = useRef({ items, onChange, tool, color, onToolDone, bars, pip, unit }); now.current = { items, onChange, tool, color, onToolDone, bars, pip, unit };
  const draft = useRef<Drawing | null>(null);          // the shape being drawn, already in time and price
  const press = useRef<Press | null>(null);
  const hot = useRef<string | null>(null);             // what the eraser is over
  const rev = useRef(0);                               // goes up whenever the draft or the marked item changed
  const [typing, setTyping] = useState<Typing | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);                       // the text box was already saved or dropped
  const [sel, setSel] = useState<string | null>(null); // the selected drawing
  const selRef = useRef(sel); selRef.current = sel;
  const over = useRef<string | null>(null);            // the drawing the mouse rests on
  const grab = useRef<Grab | null>(null);
  const edit = useRef<Drawing | null>(null);           // the held drawing as it is while it moves
  const hidden = useRef<string | null>(null);          // the text whose words are being changed
  const tap = useRef<{ id: string; at: number } | null>(null);
  if (sel && (tool !== "none" || !items.some((i) => i.id === sel))) setSel(null);

  // paint: every frame is asked, but only a frame where something moved is drawn
  useEffect(() => {
    const el = canvas.current, ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    let size = { w: el.clientWidth, h: el.clientHeight }, raf = 0, last = "", lastItems: Drawing[] | null = null, blank = true;
    const ro = new ResizeObserver(() => { size = { w: el.clientWidth, h: el.clientHeight }; });
    ro.observe(el);
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const list = now.current.items, d = draft.current;
      if (!list.length && !d) {   // nothing to show: no need to ask the chart anything
        if (!blank) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, el.width, el.height); blank = true; }
        last = ""; lastItems = null;
        return;
      }
      const v = view.current, stamp = v ? v.stamp() : "", dpr = window.devicePixelRatio || 1;
      const key = `${stamp}|${size.w}x${size.h}@${dpr}|${rev.current}|${selRef.current}|${hidden.current}|${now.current.pip}|${now.current.unit}`;
      if (key === last && lastItems === list) return;
      last = key; lastItems = list;
      const W = Math.max(1, Math.round(size.w * dpr)), H = Math.max(1, Math.round(size.h * dpr));
      if (el.width !== W || el.height !== H) { el.width = W; el.height = H; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.w, size.h);
      blank = true;
      if (!v || !stamp) return;
      const plot = v.plot();
      const held = edit.current, gone = hidden.current;
      const all = held || gone ? list.flatMap((i) => (i.id === gone ? [] : [held && held.id === i.id ? held : i])) : list;
      paint(ctx, d ? [...all, d] : all, v.toXY, { scale: 1, w: plot.w, h: plot.h, hot: hot.current, over: over.current, sel: selRef.current, pip: now.current.pip, unit: now.current.unit });
      blank = false;
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [view]);

  const drop = () => {
    const p = press.current, el = canvas.current;
    if (p && el?.hasPointerCapture(p.id)) el.releasePointerCapture(p.id);
    press.current = null; draft.current = null; hot.current = null; rev.current++;
    if (el) el.style.cursor = "";
  };
  // another tool: whatever was half drawn with the last one goes
  useEffect(() => drop, [tool]);

  // Escape: first it drops the shape in progress, then it puts the tool down
  useEffect(() => {
    if (tool === "none") return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (press.current) drop(); else now.current.onToolDone();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool]);

  // ---- picking a drawing up (no tool in hand). The canvas lets the pointer through to the chart, so the press is
  // caught on the way down to it: on a drawing it is kept here, anywhere else the chart gets it as before. ----
  const openText = (d: Drawing) => {
    const v = view.current, xy = v?.toXY(d.pts[0].t, d.pts[0].p);
    if (!v || !xy) return;
    const plot = v.plot(), w = Math.min(BOX.w, plot.w - 8);
    settled.current = false; hidden.current = d.id;
    setTyping({ left: Math.max(4, Math.min(plot.w - w - 4, xy.x - BOX.padX)), top: Math.max(4, Math.min(plot.h - BOX.h - 4, xy.y - BOX.h / 2)), color: d.c, edit: d.id, text: d.text ?? "" });
  };
  useEffect(() => {
    const host = canvas.current?.parentElement;
    if (tool !== "none" || !host) return;
    const cursor = (c: string | null) => { if (c) host.dataset.drawCursor = c; else delete host.dataset.drawCursor; };
    const hover = (id: string | null) => { if (over.current !== id) { over.current = id; rev.current++; } };
    const blocked = (e: Event) => e.target instanceof Element && !!e.target.closest("button, input, [data-draw-bar]");
    /** what is under the pointer: a grip of the selected drawing first, then the topmost drawing */
    const find = (x: number, y: number, v: ChartView, tol: number) => {
      const plot = v.plot();
      if (x < 0 || y < 0 || x > plot.w || y > plot.h) return null;
      const list = now.current.items, picked = selRef.current ? list.find((i) => i.id === selRef.current) : undefined;
      const g = picked ? gripAt(picked, v.toXY, x, y, tol + 2, plot.w) : -1;
      if (picked && g >= 0) return { item: picked, grip: g };
      const id = under(x, y, v, tol), item = id ? list.find((i) => i.id === id) : undefined;
      return item ? { item, grip: -1 } : null;
    };
    const release = () => {
      const g = grab.current;
      if (g && host.hasPointerCapture(g.id)) host.releasePointerCapture(g.id);
      grab.current = null; edit.current = null; rev.current++; cursor(null);
    };
    const onDown = (e: globalThis.PointerEvent) => {
      const v = view.current;
      if (grab.current || blocked(e) || !v || !v.stamp() || (e.pointerType === "mouse" && e.button !== 0)) return;
      const { x, y } = at(e), f = find(x, y, v, e.pointerType === "mouse" ? 7 : 14);
      if (!f) { if (selRef.current) setSel(null); return; }   // empty chart: it scrolls as usual, and the selection goes
      e.preventDefault(); e.stopPropagation();
      host.setPointerCapture(e.pointerId);
      grab.current = { id: e.pointerId, x, y, item: f.item, grip: f.grip, moved: false, touch: e.pointerType !== "mouse" };
      hover(null); setSel(f.item.id); cursor("grabbing");
    };
    const onMove = (e: globalThis.PointerEvent) => {
      const v = view.current, g = grab.current;
      if (!g) {
        if (e.pointerType !== "mouse") return;
        const q = at(e), f = v && v.stamp() && !blocked(e) ? find(q.x, q.y, v, 7) : null;
        hover(f && f.item.id !== selRef.current ? f.item.id : null);
        const box = f && (f.item.k === "long" || f.item.k === "short");
        cursor(!f ? null : f.item.k === "hline" || (box && f.grip >= 0 && f.grip < 2) ? "ns" : box && f.grip === 2 ? "ew" : f.item.id === selRef.current && f.grip < 0 ? "move" : "pointer");
        return;
      }
      if (e.pointerId !== g.id || !v) return;
      e.preventDefault(); e.stopPropagation();
      const q = at(e);
      if (!g.moved && Math.hypot(q.x - g.x, q.y - g.y) < (g.touch ? 8 : 4)) return;
      g.moved = true;
      let next: Drawing | null = null;
      if (g.grip >= 0) { const c = clamp(q.x, q.y, v), pt = v.fromXY(c.x, c.y); next = pt ? reshape(g.item, g.grip, pt) : null; }
      else next = shift(g.item, v.toXY, v.fromXY, q.x - g.x, q.y - g.y);
      if (next) { edit.current = next; rev.current++; }
    };
    const onUp = (e: globalThis.PointerEvent) => {
      const g = grab.current;
      if (!g || e.pointerId !== g.id) return;
      e.stopPropagation();
      const done = edit.current;
      release();
      if (g.moved) { tap.current = null; if (done) now.current.onChange(now.current.items.map((i) => (i.id === done.id ? done : i))); return; }
      // a second click on the same text opens its words
      const was = tap.current, at0 = Date.now();
      tap.current = { id: g.item.id, at: at0 };
      if (g.item.k === "text" && was && was.id === g.item.id && at0 - was.at < 500) { tap.current = null; openText(g.item); }
    };
    // the chart listens to mouse and touch events: while a drawing is held it must not also scroll
    const hush = (e: Event) => { if (grab.current) { e.stopPropagation(); if (e.type.startsWith("touch") && e.cancelable) e.preventDefault(); } };
    const leave = () => { if (!grab.current) { hover(null); cursor(null); } };
    const outside = (e: Event) => { if (selRef.current && e.target instanceof Node && !host.contains(e.target)) setSel(null); };
    const cap = { capture: true }, loud = { capture: true, passive: false };
    host.addEventListener("pointerdown", onDown, cap); host.addEventListener("pointermove", onMove, cap);
    host.addEventListener("pointerup", onUp, cap); host.addEventListener("pointercancel", release, cap); host.addEventListener("pointerleave", leave);
    for (const t of ["mousedown", "touchstart", "touchmove"]) host.addEventListener(t, hush, loud);
    document.addEventListener("pointerdown", outside, cap);
    return () => {
      host.removeEventListener("pointerdown", onDown, cap); host.removeEventListener("pointermove", onMove, cap);
      host.removeEventListener("pointerup", onUp, cap); host.removeEventListener("pointercancel", release, cap); host.removeEventListener("pointerleave", leave);
      for (const t of ["mousedown", "touchstart", "touchmove"]) host.removeEventListener(t, hush, loud);
      document.removeEventListener("pointerdown", outside, cap);
      release(); over.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, view]);

  // keys for the selected drawing: Delete removes it, Escape lets it go
  useEffect(() => {
    if (!sel) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target;
      if (e.defaultPrevented || (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); now.current.onChange(now.current.items.filter((i) => i.id !== sel)); setSel(null); }
      else if (e.key === "Escape" && !grab.current) { e.preventDefault(); setSel(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel]);

  const at = (e: { clientX: number; clientY: number }) => { const r = canvas.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const clamp = (x: number, y: number, v: ChartView) => { const p = v.plot(); return { x: Math.max(0, Math.min(p.w, x)), y: Math.max(0, Math.min(p.h, y)) }; };
  /** the topmost drawing under the pointer */
  const under = (x: number, y: number, v: ChartView, tol: number) => {
    const list = now.current.items, w = v.plot().w;
    for (let i = list.length - 1; i >= 0; i--) if (hit(list[i], v.toXY, x, y, tol, w)) return list[i].id;
    return null;
  };
  const mark = (id: string | null) => { if (hot.current !== id) { hot.current = id; rev.current++; if (canvas.current) canvas.current.style.cursor = id ? "pointer" : ""; } };
  const save = (d: Drawing) => now.current.onChange([...now.current.items, d].slice(-MAX_ITEMS));
  const reach = (e: PointerEvent) => (e.pointerType === "mouse" ? 8 : 14);

  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    const v = view.current, t = now.current.tool;
    if (!v || !v.stamp() || t === "none" || press.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    const { x, y } = at(e), plot = v.plot();
    if (x < 0 || y < 0 || x > plot.w || y > plot.h) return;   // over the price scale or the time axis
    const pt = v.fromXY(x, y);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { id: e.pointerId, x, y, lx: x, ly: y, hot: null };
    const c = now.current.color;
    if (t === "pen") draft.current = { id: "draft", k: "pen", c, pts: [pt] };
    else if (t === "line" || t === "rect") draft.current = { id: "draft", k: t, c, pts: [pt, pt] };
    else if (t === "hline") draft.current = { id: "draft", k: "hline", c, pts: [pt] };
    else if (t === "erase") { const id = under(x, y, v, reach(e)); press.current.hot = id; mark(id); }
    else if (t === "long" || t === "short") { const pts = positionBox(t, pt, now.current.bars); if (pts) draft.current = { id: "draft", k: t, c, pts }; }
    rev.current++;
  };

  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const v = view.current, t = now.current.tool, p = press.current;
    if (!v || t === "none") return;
    if (!p) {   // a mouse passing over: show the eraser what it would take
      if (t === "erase" && e.pointerType === "mouse") { const { x, y } = at(e); mark(under(x, y, v, reach(e))); }
      return;
    }
    if (e.pointerId !== p.id) return;
    const d = draft.current;
    if (t === "pen" && d) {
      // a fast hand makes several positions per frame; all of them belong to the stroke
      const steps = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const s of steps.length ? steps : [e.nativeEvent]) {
        const q = at(s), c = clamp(q.x, q.y, v);
        if (Math.hypot(c.x - p.lx, c.y - p.ly) < 1 || d.pts.length >= MAX_PEN * 4) continue;
        const pt = v.fromXY(c.x, c.y);
        if (pt) { d.pts.push(pt); p.lx = c.x; p.ly = c.y; }
      }
      rev.current++;
      return;
    }
    const q = at(e), c = clamp(q.x, q.y, v), pt = v.fromXY(c.x, c.y);
    if (t === "erase") mark(under(q.x, q.y, v, reach(e)));
    else if (d && pt && (d.k === "long" || d.k === "short")) { const pts = positionBox(d.k, pt, now.current.bars); if (pts) { d.pts = pts; rev.current++; } }
    else if (d && pt) { d.pts = d.k === "hline" ? [pt] : [d.pts[0], pt]; rev.current++; }
  };

  const up = (e: PointerEvent<HTMLCanvasElement>) => {
    const v = view.current, t = now.current.tool, p = press.current;
    if (!p || e.pointerId !== p.id) return;
    const d = draft.current, q = at(e), far = Math.hypot(q.x - p.x, q.y - p.y);
    const color = now.current.color;
    drop();
    if (!v) return;
    if (t === "pen" && d) {
      // tidy the stroke where the hand drew it, in pixels, then put it back on the candles
      const px = d.pts.flatMap((pt) => { const xy = v.toXY(pt.t, pt.p); return xy ? [xy] : []; });
      let eps = 1.2, slim = simplify(px, eps);
      while (slim.length > MAX_PEN) { eps *= 1.5; slim = simplify(px, eps); }
      const pts = slim.flatMap((xy) => { const pt = v.fromXY(xy.x, xy.y); return pt ? [pt] : []; });
      if (pts.length) save({ id: crypto.randomUUID(), k: "pen", c: d.c, pts });
    } else if ((t === "line" || t === "rect") && d) {
      if (far >= 4) { save({ id: crypto.randomUUID(), k: t, c: d.c, pts: d.pts }); now.current.onToolDone(); }
    } else if ((t === "long" || t === "short") && d) {
      save({ id: crypto.randomUUID(), k: t, c: d.c, pts: d.pts }); now.current.onToolDone(); setSel(null);
    } else if (t === "hline" && d) {
      save({ id: crypto.randomUUID(), k: "hline", c: d.c, pts: d.pts }); now.current.onToolDone();
    } else if (t === "text") {
      if (far > 8) return;   // that was a drag, not a click
      const plot = v.plot(), w = Math.min(BOX.w, plot.w - 8);
      settled.current = false;
      setTyping({ left: Math.max(4, Math.min(plot.w - w - 4, p.x - BOX.padX)), top: Math.max(4, Math.min(plot.h - BOX.h - 4, p.y - BOX.h / 2)), color });
    } else if (t === "erase") {
      const id = under(q.x, q.y, v, reach(e));
      if (id && id === p.hot) now.current.onChange(now.current.items.filter((i) => i.id !== id));
      else if (e.pointerType === "mouse") mark(id);
    }
  };

  // new words need the text tool in hand, changed words need no tool: anything else and the box must not come back later
  const box = typing && (typing.edit ? tool === "none" && items.some((i) => i.id === typing.edit) : tool === "text") ? typing : null;
  if (typing && !box) setTyping(null);
  useEffect(() => { if (box) { input.current?.focus(); if (box.edit) input.current?.select(); } else if (hidden.current) hidden.current = null; }, [box]);
  /** the text box closes: with words in it they are saved where they stand, empty (or on Escape) nothing happens */
  const settle = (keep: boolean) => {
    if (settled.current || !box) return;
    settled.current = true;
    const text = keep ? (input.current?.value ?? "").trim().slice(0, MAX_TEXT) : "";
    if (box.edit) {   // changed words stay where the text stands; emptied, the old words stay
      const id = box.edit;
      setTyping(null);
      if (text && text !== box.text) now.current.onChange(now.current.items.map((i) => (i.id === id ? { ...i, text } : i)));
      return;
    }
    const pt: Pt | null = text ? view.current?.fromXY(box.left + BOX.padX, box.top + BOX.h / 2) ?? null : null;
    setTyping(null);
    if (text && pt) { save({ id: crypto.randomUUID(), k: "text", c: box.color, pts: [pt], text }); now.current.onToolDone(); }
  };

  const picked = tool === "none" && sel ? items.find((i) => i.id === sel) ?? null : null;
  const change = (d: Drawing) => onChange(items.map((i) => (i.id === d.id ? d : i)));

  return (
    <>
      <canvas ref={canvas} aria-hidden onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={drop}
        onPointerLeave={() => { if (!press.current) mark(null); }}
        style={{ pointerEvents: tool === "none" ? "none" : "auto", touchAction: tool === "none" ? undefined : "none" }}
        className={`absolute inset-0 z-[3] h-full w-full select-none ${tool === "text" ? "cursor-text" : tool === "erase" ? "cursor-default" : "cursor-crosshair"}`} />
      {box ? (
        <input ref={input} key={box.edit ?? "new"} defaultValue={box.text ?? ""} type="text" maxLength={MAX_TEXT} aria-label={box.edit ? "Words of this text" : "Text to put on the chart"} placeholder="Type, then Enter" autoComplete="off" spellCheck={false} enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); settle(true); } else if (e.key === "Escape") { e.preventDefault(); settle(false); } }}
          onBlur={() => settle(true)}
          style={{ left: box.left, top: box.top, width: Math.min(BOX.w, (view.current?.plot().w ?? BOX.w) - 8), height: BOX.h, color: box.color, fontSize: 13, fontWeight: 500, lineHeight: `${BOX.h - 2}px`, padding: `0 ${BOX.padX - 1}px` }}
          className="absolute z-[5] rounded-md border border-chrome-3 bg-black/85 font-sans outline-none placeholder:font-normal placeholder:text-muted/70" />
      ) : null}
      {picked && !box ? (
        <div data-draw-bar role="toolbar" aria-label="Selected drawing"
          className="absolute bottom-10 left-1/2 z-[5] flex max-w-[calc(100%-16px)] -translate-x-1/2 flex-col gap-0.5 rounded-[11px] border border-border bg-surface p-0.5 shadow-[0_10px_30px_rgba(0,0,0,0.7)]">
          <div className="flex min-w-0 items-center gap-0.5">
            {picked.k === "long" || picked.k === "short" ? (
              <span className="px-2 text-[12px] text-muted">{picked.k === "long" ? "Long position" : "Short position"}</span>
            ) : (
              <Swatches label={picked.k === "rect" ? "Line" : "Colour"} value={picked.c} onPick={(c) => change({ ...picked, c })} />
            )}
            <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />
            {picked.k === "text" ? (
              <button type="button" onClick={() => openText(picked)} className="focus-ring h-7 shrink-0 rounded-[8px] px-2 text-[12px] text-muted hover:bg-surface-2 hover:text-text pointer-coarse:h-9">Edit</button>
            ) : null}
            <button type="button" aria-label="Delete this drawing" title="Delete (Del)" onClick={() => { onChange(items.filter((i) => i.id !== picked.id)); setSel(null); }}
              className="focus-ring grid h-7 w-7 shrink-0 place-items-center rounded-[8px] text-muted hover:bg-surface-2 hover:text-sell pointer-coarse:h-9 pointer-coarse:w-9">{ICON.bin}</button>
          </div>
          {picked.k === "rect" ? <FillPicker d={picked} onChange={change} /> : null}
        </div>
      ) : null}
    </>
  );
}

/** A row of colours, the custom one first (on a phone the row scrolls, and fades where it goes on). The custom colour is saved when the picker closes, not on every step
 *  of the drag, so one choice is one change (and one undo). */
function Swatches({ label, value, onPick }: { label: string; value: string; onPick: (c: string) => void }) {
  const own = !DRAW_COLORS.includes(value.toLowerCase());
  return (
    <div role="group" aria-label={label} className="flex min-w-0 items-center overflow-x-auto [scrollbar-width:none] max-sm:[mask-image:linear-gradient(to_right,#000_82%,transparent)]">
      <span className="shrink-0 pl-1.5 pr-1 text-[11px] text-muted">{label}</span>
      <label title="Custom colour" className="relative grid h-7 w-6 shrink-0 cursor-pointer place-items-center rounded-[8px] focus-within:outline focus-within:outline-2 focus-within:outline-chrome-2 pointer-coarse:h-9 pointer-coarse:w-8">
        <span aria-hidden className="block h-3 w-3 rounded-full" style={{ background: own ? value : "conic-gradient(#e5484d,#e8c468,#2fbf71,#5ad1ff,#b48cff,#e5484d)", boxShadow: own ? `0 0 0 2px #0b0b0c, 0 0 0 3.5px ${value}` : undefined }} />
        <CustomColor label={`${label}: custom colour`} value={value} onPick={onPick} />
      </label>
      {DRAW_COLORS.map((c) => (
        <button key={c} type="button" aria-label={colorName(c)} aria-pressed={value.toLowerCase() === c} title={colorName(c)} onClick={() => onPick(c)}
          className="focus-ring grid h-7 w-6 shrink-0 place-items-center rounded-[8px] pointer-coarse:h-9 pointer-coarse:w-8">
          <span className="block h-3 w-3 rounded-full" style={{ background: c, boxShadow: value.toLowerCase() === c ? `0 0 0 2px #0b0b0c, 0 0 0 3.5px ${c}` : undefined }} />
        </button>
      ))}
    </div>
  );
}

/** The browser's colour picker, invisible over the custom swatch. It reports once, when the picker closes. */
function CustomColor({ label, value, onPick }: { label: string; value: string; onPick: (c: string) => void }) {
  const el = useRef<HTMLInputElement>(null), cb = useRef(onPick); cb.current = onPick;
  useEffect(() => {
    const i = el.current; if (!i) return;
    const on = () => cb.current(i.value.toLowerCase());
    i.addEventListener("change", on);
    return () => i.removeEventListener("change", on);
  }, []);
  return <input ref={el} type="color" aria-label={label} defaultValue={/^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff"} key={value} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />;
}

/** A rectangle's inside: its colour and how strongly it is filled. */
function FillPicker({ d, onChange }: { d: Drawing; onChange: (d: Drawing) => void }) {
  const f = fillOf(d), step = FILL_STEPS.reduce((a, b) => (Math.abs(b.a - f.alpha) < Math.abs(a.a - f.alpha) ? b : a));
  return (
    <div className="flex min-w-0 items-center gap-0.5 border-t border-border pt-0.5">
      <Swatches label="Fill" value={f.color} onPick={(c) => onChange({ ...d, f: c, fo: d.fo != null && d.fo > 0 ? d.fo : 0.25 })} />
      <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />
      <div role="radiogroup" aria-label="Fill strength" className="flex shrink-0 items-center">
        {FILL_STEPS.map((o) => (
          <button key={o.a} type="button" role="radio" aria-checked={step === o} aria-label={o.label} title={o.label} onClick={() => onChange({ ...d, f: f.color, fo: o.a })}
            className={`focus-ring grid h-7 w-7 shrink-0 place-items-center rounded-[8px] pointer-coarse:h-9 pointer-coarse:w-9 ${step === o ? "bg-surface-2" : "hover:bg-surface-2"}`}>
            <span aria-hidden className="block h-3.5 w-3.5 rounded-[3px] border" style={{ borderColor: d.c, background: o.a ? `color-mix(in srgb, ${f.color} ${Math.round(o.a * 100)}%, transparent)` : "transparent" }}>
              {o.a ? null : <svg viewBox="0 0 14 14" className="h-full w-full" aria-hidden><path d="M1 13L13 1" stroke="#e5484d" strokeWidth="1.5" /></svg>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

const Svg = ({ children }: { children: ReactNode }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
const ICON: Record<DrawKind | "erase" | "undo" | "bin", ReactNode> = {
  bin: <Svg><path d="M2.8 4.4h10.4M6.3 4.4V3a.8.8 0 01.8-.8h1.8a.8.8 0 01.8.8v1.4M4.2 4.4l.6 8.3a1 1 0 001 .9h4.4a1 1 0 001-.9l.6-8.3M6.7 7v4M9.3 7v4" /></Svg>,
  pen: <Svg><path d="M2.6 13.4l.8-3.2 7.3-7.3a1.2 1.2 0 011.7 0l.7.7a1.2 1.2 0 010 1.7l-7.3 7.3-3.2.8z" /><path d="M9.6 4l2.4 2.4" /></Svg>,
  line: <Svg><path d="M4.1 11.9l7.8-7.8" /><circle cx="3" cy="13" r="1.5" /><circle cx="13" cy="3" r="1.5" /></Svg>,
  hline: <Svg><path d="M1.5 8h4.7M9.8 8h4.7" /><circle cx="8" cy="8" r="1.8" /></Svg>,
  rect: <Svg><rect x="2.2" y="3.7" width="11.6" height="8.6" rx="1.2" /></Svg>,
  long: <Svg><path d="M2.5 8h11" /><path d="M2.5 2.5h11v5.5h-11z" fill="currentColor" fillOpacity="0.25" stroke="none" /><path d="M2.5 2.5h11M2.5 13.5h11" /><path d="M8 11V4.6M5.8 6.8L8 4.6l2.2 2.2" /></Svg>,
  short: <Svg><path d="M2.5 8h11" /><path d="M2.5 8h11v5.5h-11z" fill="currentColor" fillOpacity="0.25" stroke="none" /><path d="M2.5 2.5h11M2.5 13.5h11" /><path d="M8 5v6.4M5.8 9.2L8 11.4l2.2-2.2" /></Svg>,
  text: <Svg><path d="M3.5 4.6V3.2h9v1.4M8 3.2v9.6M6.3 12.8h3.4" /></Svg>,
  erase: <Svg><path d="M6.9 13.2L2.7 9a1.1 1.1 0 010-1.6l4.9-4.9a1.1 1.1 0 011.6 0l4.1 4.1a1.1 1.1 0 010 1.6l-5 5H6.9z" /><path d="M5.2 5l5.8 5.8M8.3 13.2h5.4" /></Svg>,
  undo: <Svg><path d="M5.6 3.4L2.8 6.2 5.6 9" /><path d="M3 6.2h6.4a3.3 3.3 0 010 6.6H6.4" /></Svg>,
};
const TOOLS: { k: DrawKind | "erase"; label: string; hint: string }[] = [
  { k: "pen", label: "Pen", hint: "Draw freehand" },
  { k: "line", label: "Line", hint: "Drag a straight line" },
  { k: "hline", label: "Level", hint: "Click to put a level across the chart" },
  { k: "rect", label: "Box", hint: "Drag a box" },
  { k: "text", label: "Text", hint: "Click where the words go" },
  { k: "long", label: "Long position", hint: "Click the entry price: plan a buy with its stop and target" },
  { k: "short", label: "Short position", hint: "Click the entry price: plan a sell with its stop and target" },
  { k: "erase", label: "Eraser", hint: "Click a drawing to remove it" },
];
/** The drawing tools. One "Draw" button in the chart header opens a strip under it that stays open while you draw:
 *  the header is already full (and narrow on a phone or in a four-chart grid), and a strip that stays keeps every
 *  change of tool or colour one press away. The strip wraps to two rows when the screen is narrow. */
export function DrawTools({ tool, onTool, color, onColor, count, canUndo, onUndo, onClear }: {
  tool: Tool; onTool: (t: Tool) => void; color: string; onColor: (c: string) => void; count: number; canUndo: boolean; onUndo: () => void; onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  // "Clear all" asks once more, about exactly this many drawings, and stops asking after four seconds
  const [armedFor, setArmedFor] = useState<number | null>(null);
  const armed = open && count > 0 && armedFor === count;
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmedFor(null), 4000); return () => clearTimeout(t); }, [armed]);
  const id = useId(), button = useRef<HTMLButtonElement>(null), strip = useRef<HTMLDivElement>(null);

  // keep the strip on the screen wherever the button sits in the header
  useLayoutEffect(() => {
    if (!open) return;
    const fit = () => {
      const el = strip.current; if (!el) return;
      el.style.transform = "";
      const r = el.getBoundingClientRect(), over = r.right - (document.documentElement.clientWidth - 8);
      if (over > 0) el.style.transform = `translateX(${-Math.min(over, Math.max(0, r.left - 8))}px)`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open]);

  const close = () => { setOpen(false); setArmedFor(null); if (tool !== "none") onTool("none"); };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      if (!open && tool === "none") return;
      e.preventDefault();
      if (tool !== "none") onTool("none"); else { close(); button.current?.focus(); }
      return;
    }
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key) || !strip.current?.contains(e.target as Node)) return;
    const all = [...strip.current.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")], i = all.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    all[e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + all.length) % all.length].focus();
  };
  const active = tool !== "none";
  const cell = "focus-ring grid h-8 w-8 shrink-0 place-items-center rounded-[9px] transition-colors motion-reduce:transition-none pointer-coarse:h-10 pointer-coarse:w-10";

  return (
    <div className="relative shrink-0" onKeyDown={keys}>
      <button ref={button} type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => (open ? close() : setOpen(true))}
        className={`focus-ring flex h-8 items-center gap-1.5 rounded-[9px] border px-2.5 transition-colors motion-reduce:transition-none ${active ? "border-chrome-3 bg-surface-2 text-text" : "border-border text-text hover:bg-surface-2"}`}>
        {active ? ICON[tool] : ICON.pen}
        <span className="text-[13px]">Draw{count ? ` ${count}` : ""}</span>
      </button>
      {open ? (
        <div ref={strip} id={id} role="toolbar" aria-label="Drawing tools"
          className="absolute left-0 top-10 z-30 flex w-max max-w-[calc(100vw-16px)] flex-wrap items-center gap-x-2 gap-y-1 rounded-[12px] border border-border bg-surface p-1 shadow-[0_12px_40px_rgba(0,0,0,0.7)]">
          <div className="flex gap-0.5" role="group" aria-label="Tool">
            {TOOLS.map((t) => (
              <button key={t.k} type="button" aria-label={t.label} aria-pressed={tool === t.k} title={t.hint} onClick={() => onTool(tool === t.k ? "none" : t.k)}
                className={`${cell} ${tool === t.k ? "bg-text text-black" : "text-muted hover:bg-surface-2 hover:text-text"}`}>{ICON[t.k]}</button>
            ))}
          </div>
          <div className="flex" role="group" aria-label="Colour">
            {DRAW_COLORS.map((c) => (
              <button key={c} type="button" aria-label={colorName(c)} aria-pressed={color === c} title={colorName(c)} onClick={() => onColor(c)}
                className="focus-ring grid h-8 w-7 shrink-0 place-items-center rounded-[9px] pointer-coarse:h-10 pointer-coarse:w-9">
                <span className="block h-3.5 w-3.5 rounded-full" style={{ background: c, boxShadow: color === c ? `0 0 0 2px #0b0b0c, 0 0 0 3.5px ${c}` : undefined }} />
              </button>
            ))}
          </div>
          <div className="flex items-center gap-0.5">
            <button type="button" aria-label="Undo the last change" title="Undo the last change" disabled={!canUndo} onClick={() => { setArmedFor(null); onUndo(); }}
              className={`${cell} text-muted hover:bg-surface-2 hover:text-text disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted`}>{ICON.undo}</button>
            <button type="button" disabled={count === 0} aria-label={armed ? "Clear all drawings? Press again to remove them" : "Clear all drawings"}
              onClick={() => { if (armed) { setArmedFor(null); onClear(); } else setArmedFor(count); }}
              className={`focus-ring h-8 min-w-[78px] shrink-0 rounded-[9px] border px-2.5 transition-colors motion-reduce:transition-none disabled:opacity-40 pointer-coarse:h-10 ${armed ? "border-sell/60 text-sell" : "border-transparent text-muted hover:bg-surface-2 hover:text-text disabled:hover:bg-transparent disabled:hover:text-muted"}`}>
              <span className="text-[13px]">{armed ? "Clear all?" : "Clear all"}</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
