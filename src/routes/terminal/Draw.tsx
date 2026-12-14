// Writing on the chart: the layer that takes the pointer and paints the drawings, and the tools that pick what to draw.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import type { ChartView } from "./Chart";
import { DRAW_COLORS, hit, paint, simplify, type DrawKind, type Drawing, type Pt, type Tool } from "../../lib/terminal/draw";

const MAX_ITEMS = 400, MAX_PEN = 2000, MAX_TEXT = 120;
/** the text box: its border and padding put the first letter this far in, and its middle this far down */
const BOX = { padX: 7, h: 26, w: 220 };

type Press = { id: number; x: number; y: number; lx: number; ly: number; hot: string | null };

/** The drawings of one chart. Sits inside <Chart view={ref}>, above the candles and under the price handles. */
export function DrawLayer({ view, items, onChange, tool, color, onToolDone }: {
  view: RefObject<ChartView | null>; items: Drawing[]; onChange: (items: Drawing[]) => void; tool: Tool; color: string; onToolDone: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = useRef({ items, onChange, tool, color, onToolDone }); now.current = { items, onChange, tool, color, onToolDone };
  const draft = useRef<Drawing | null>(null);          // the shape being drawn, already in time and price
  const press = useRef<Press | null>(null);
  const hot = useRef<string | null>(null);             // what the eraser is over
  const rev = useRef(0);                               // goes up whenever the draft or the marked item changed
  const [typing, setTyping] = useState<{ left: number; top: number; color: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);                       // the text box was already saved or dropped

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
      const key = `${stamp}|${size.w}x${size.h}@${dpr}|${rev.current}`;
      if (key === last && lastItems === list) return;
      last = key; lastItems = list;
      const W = Math.max(1, Math.round(size.w * dpr)), H = Math.max(1, Math.round(size.h * dpr));
      if (el.width !== W || el.height !== H) { el.width = W; el.height = H; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.w, size.h);
      blank = true;
      if (!v || !stamp) return;
      const plot = v.plot();
      paint(ctx, d ? [...list, d] : list, v.toXY, { scale: 1, w: plot.w, h: plot.h, hot: hot.current });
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

  if (typing && tool !== "text") setTyping(null);   // the tool was put down some other way: the box must not come back later
  const box = tool === "text" ? typing : null;
  useEffect(() => { if (box) input.current?.focus(); }, [box]);
  /** the text box closes: with words in it they are saved where they stand, empty (or on Escape) nothing happens */
  const settle = (keep: boolean) => {
    if (settled.current || !box) return;
    settled.current = true;
    const text = keep ? (input.current?.value ?? "").trim().slice(0, MAX_TEXT) : "";
    const pt: Pt | null = text ? view.current?.fromXY(box.left + BOX.padX, box.top + BOX.h / 2) ?? null : null;
    setTyping(null);
    if (text && pt) { save({ id: crypto.randomUUID(), k: "text", c: box.color, pts: [pt], text }); now.current.onToolDone(); }
  };

  return (
    <>
      <canvas ref={canvas} aria-hidden onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={drop}
        onPointerLeave={() => { if (!press.current) mark(null); }}
        style={{ pointerEvents: tool === "none" ? "none" : "auto", touchAction: tool === "none" ? undefined : "none" }}
        className={`absolute inset-0 z-[3] h-full w-full select-none ${tool === "text" ? "cursor-text" : tool === "erase" ? "cursor-default" : "cursor-crosshair"}`} />
      {box ? (
        <input ref={input} type="text" maxLength={MAX_TEXT} aria-label="Text to put on the chart" placeholder="Type, then Enter" autoComplete="off" spellCheck={false} enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); settle(true); } else if (e.key === "Escape") { e.preventDefault(); settle(false); } }}
          onBlur={() => settle(true)}
          style={{ left: box.left, top: box.top, width: Math.min(BOX.w, (view.current?.plot().w ?? BOX.w) - 8), height: BOX.h, color: box.color, fontSize: 13, fontWeight: 500, lineHeight: `${BOX.h - 2}px`, padding: `0 ${BOX.padX - 1}px` }}
          className="absolute z-[5] rounded-md border border-chrome-3 bg-black/85 font-sans outline-none placeholder:font-normal placeholder:text-muted/70" />
      ) : null}
    </>
  );
}

const Svg = ({ children }: { children: ReactNode }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
const ICON: Record<DrawKind | "erase" | "undo", ReactNode> = {
  pen: <Svg><path d="M2.6 13.4l.8-3.2 7.3-7.3a1.2 1.2 0 011.7 0l.7.7a1.2 1.2 0 010 1.7l-7.3 7.3-3.2.8z" /><path d="M9.6 4l2.4 2.4" /></Svg>,
  line: <Svg><path d="M4.1 11.9l7.8-7.8" /><circle cx="3" cy="13" r="1.5" /><circle cx="13" cy="3" r="1.5" /></Svg>,
  hline: <Svg><path d="M1.5 8h4.7M9.8 8h4.7" /><circle cx="8" cy="8" r="1.8" /></Svg>,
  rect: <Svg><rect x="2.2" y="3.7" width="11.6" height="8.6" rx="1.2" /></Svg>,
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
  { k: "erase", label: "Eraser", hint: "Click a drawing to remove it" },
];
const COLOR_NAME: Record<string, string> = { "#f5f5f7": "White", "#e8c468": "Amber", "#2fbf71": "Green", "#e5484d": "Red", "#6fa8ff": "Blue" };

/** The drawing tools. One "Draw" button in the chart header opens a strip under it that stays open while you draw:
 *  the header is already full (and narrow on a phone or in a four-chart grid), and a strip that stays keeps every
 *  change of tool or colour one press away. The strip wraps to two rows when the screen is narrow. */
export function DrawTools({ tool, onTool, color, onColor, count, onUndo, onClear }: {
  tool: Tool; onTool: (t: Tool) => void; color: string; onColor: (c: string) => void; count: number; onUndo: () => void; onClear: () => void;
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
              <button key={c} type="button" aria-label={COLOR_NAME[c] ?? c} aria-pressed={color === c} title={COLOR_NAME[c] ?? c} onClick={() => onColor(c)}
                className="focus-ring grid h-8 w-7 shrink-0 place-items-center rounded-[9px] pointer-coarse:h-10 pointer-coarse:w-9">
                <span className="block h-3.5 w-3.5 rounded-full" style={{ background: c, boxShadow: color === c ? `0 0 0 2px #0b0b0c, 0 0 0 3.5px ${c}` : undefined }} />
              </button>
            ))}
          </div>
          <div className="flex items-center gap-0.5">
            <button type="button" aria-label="Undo the last drawing" title="Undo the last drawing" disabled={count === 0} onClick={() => { setArmedFor(null); onUndo(); }}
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
