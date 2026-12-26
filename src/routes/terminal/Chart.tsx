// The chart: broker candles, indicators, a detected pattern, the trades taken on it, and price lines (stop, target,
// entry) that can be dragged where the trade allows it.
// Built on TradingView Lightweight Charts (Apache-2.0); its attribution mark stays visible in the corner.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import {
  CandlestickSeries, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart, createSeriesMarkers,
  type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type Logical, type SeriesMarker, type Time, type UTCTimestamp,
} from "lightweight-charts";
import type { Bar, Pattern } from "../../lib/terminal/types";
import { atr, bollinger, closes, ema, macd, rsi } from "../../lib/terminal/indicators";
import { barTimeOf, fmtMove, fmtPrice, focusRange, indexOfTime, placePattern, positionFigures, timeOfIndex, type Unit } from "../../lib/terminal/math";

export type ChartLine = {
  id: string; price: number; tone: "entry" | "sl" | "tp" | "ghost" | "alert" | "liq";
  /** short text on the handle or the axis, e.g. "Stop" */
  label: string;
  /** extra text after the price, e.g. "-104.20 USD" */
  note?: string;
  draggable?: boolean;
};
/** A trade drawn on the candles: an arrow where it opened and, once it is closed, a mark where it closed with a dashed
 *  line between the two. Times are bar times in seconds; a trade older than the loaded candles is left out. */
export type ChartTrade = {
  id: string; side: "buy" | "sell"; openT: number | null; openP: number;
  closeT?: number | null; closeP?: number | null;
  /** next to the close mark, e.g. "+12.5 pips" */
  text?: string;
  tone?: "up" | "down" | "flat";
};
/** A trade drawn as a long or short position box: green from the entry to the target, red from the entry to the stop,
 *  from the candle it opened on to `BOX_AHEAD` bars past the newest candle (open) or to the candle it closed on
 *  (closed), with the stretch it has run shaded deeper. `slLine` and
 *  `tpLine` name its draggable lines, so the box follows a level while it is being dragged. Pips only, never money. */
export type ChartPosition = {
  id: string; side: "buy" | "sell"; openT: number | null; entry: number; sl: number | null; tp: number | null;
  /** the price the trade would close at now, or closed at */
  now: number | null;
  /** set once the trade is closed: the box ends on this candle and carries no tags (the close mark has the result) */
  closeT?: number | null;
  /** one pip, in price */
  pip: number;
  /** how the tags show distances: pips (MT5) or percent of the entry (Bybit) */
  unit?: Unit;
  slLine?: string; tpLine?: string;
};
/** A stretch of time to bring into view. `n` changes when the same stretch is asked for again. */
export type ChartFocus = { from: number; to: number; n: number };
export const INDICATORS = [
  { key: "ema20", label: "EMA 20", pane: false }, { key: "ema50", label: "EMA 50", pane: false }, { key: "ema200", label: "EMA 200", pane: false },
  { key: "bb", label: "Bollinger", pane: false }, { key: "rsi", label: "RSI 14", pane: true }, { key: "macd", label: "MACD", pane: true }, { key: "atr", label: "ATR 14", pane: true },
] as const;
export type IndicatorKey = (typeof INDICATORS)[number]["key"];

const C = { bg: "#000000", grid: "#111113", border: "#232326", text: "#8e8e93", up: "#2fbf71", down: "#e5484d", chrome: "#bfc3c9", ema20: "#e8c468", ema50: "#6fa8ff", ema200: "#c58bff", band: "#5c6370" };
const toneColor = { entry: C.chrome, sl: C.down, tp: C.up, ghost: "#8e8e93", alert: "#e8c468", liq: "#f0883e" } as const;

/** What a layer drawn over the chart (drawings, a picture for sharing) needs from it. Positions are in CSS pixels
 *  from the top left corner of the chart box; times are bar times in seconds and may fall between two bars. */
export type ChartView = {
  toXY(t: number, p: number): { x: number; y: number } | null;
  fromXY(x: number, y: number): { t: number; p: number } | null;
  /** the area candles are drawn in: the box without the price scale on the right and without what is under the price pane */
  plot(): { w: number; h: number };
  /** a short text that changes whenever anything moved (scroll, zoom, price scale, size, new bar): repaint when it differs */
  stamp(): string;
  /** the stretch of bars on screen, as bar indexes (they can be fractional and run past either end); null while there is nothing */
  range(): { from: number; to: number } | null;
  /** everything the chart itself draws (candles, indicators, price lines, axes) as a canvas; null while there is nothing */
  screenshot(): HTMLCanvasElement | null;
};

export { barTimeOf, focusRange, indexOfTime, timeOfIndex };
const T = (t: number) => t as UTCTimestamp;
const linePoints = (bars: Bar[], values: (number | null)[]) => {
  const out: { time: UTCTimestamp; value: number }[] = [];
  for (let i = 0; i < bars.length; i++) { const v = values[i]; if (v != null && Number.isFinite(v)) out.push({ time: T(bars[i].t), value: v }); }
  return out;
};

type Props = {
  bars: Bar[]; digits: number; tick: number; lines: ChartLine[];
  onMove?: (id: string, price: number) => void;
  indicators: IndicatorKey[]; pattern?: Pattern | null;
  /** seconds in a candle of the timeframe the pattern was found on, and of this chart (the same or smaller) */
  patternSec?: number; tfSec?: number;
  /** shown over an empty chart */
  message?: string | null;
  /** filled in by the chart: lets a layer on top place things by time and price */
  view?: RefObject<ChartView | null>;
  /** show exactly this stretch of bars instead of the newest ones (a picture of what another chart has on screen) */
  range?: { from: number; to: number } | null;
  /** bring this stretch into view: when it is asked for, and again when the candles it belongs to arrive */
  focus?: ChartFocus | null;
  /** open and closed trades to mark on the candles */
  trades?: ChartTrade[];
  /** open trades to draw as long and short position boxes */
  positions?: ChartPosition[];
  /** 1 on screen. A picture for sharing is drawn bigger (2 or 3): text, candles and lines grow together. */
  scale?: number;
  /** layers on top of the chart (the drawing canvas) */
  children?: ReactNode;
};

const NO_TRADES: ChartTrade[] = [];
const NO_POSITIONS: ChartPosition[] = [];
const ZONE = { tp: "rgba(47,191,113,0.26)", sl: "rgba(229,72,77,0.24)", tpRun: "rgba(47,191,113,0.42)", slRun: "rgba(229,72,77,0.40)", tpEdge: "rgba(47,191,113,0.9)", slEdge: "rgba(229,72,77,0.9)" };
/** how many bars an open trade's box reaches past the newest candle */
const BOX_AHEAD = 12;
const HS_LABEL = ["Shoulder", "", "Head", "", "Shoulder"];
/** The names written by a shape's swings, by point number; flags, triangles and rectangles have none. */
const NAMES: Partial<Record<Pattern["kind"], { count: number; names: string[] }>> = {
  head_shoulders: { count: 5, names: HS_LABEL },
  inverse_head_shoulders: { count: 5, names: HS_LABEL },
  double_top: { count: 3, names: ["Top", "", "Top"] },
  double_bottom: { count: 3, names: ["Bottom", "", "Bottom"] },
};

export function Chart({ bars, digits, tick, lines, onMove, indicators, pattern, patternSec, tfSec, message, view, range, focus, trades = NO_TRADES, positions = NO_POSITIONS, scale = 1, children }: Props) {
  const wide = (n: number) => Math.max(1, Math.min(4, Math.round(n * scale))) as 1 | 2 | 3 | 4;
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candles = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const extra = useRef<ISeriesApi<"Line" | "Histogram">[]>([]);
  const patternSeries = useRef<ISeriesApi<"Line">[]>([]);
  const tradeSeries = useRef<ISeriesApi<"Line">[]>([]);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  // the marks on the candles come from two places (the pattern and the trades) and are set together, in time order
  const marks = useRef<{ pattern: SeriesMarker<Time>[]; trades: SeriesMarker<Time>[] }>({ pattern: [], trades: [] });
  const setMarks = () => {
    const s = candles.current; if (!s) return;
    const all = [...marks.current.pattern, ...marks.current.trades].sort((a, b) => (a.time as number) - (b.time as number));
    if (markers.current) markers.current.setMarkers(all); else if (all.length) markers.current = createSeriesMarkers(s, all);
  };
  const focusRef = useRef(focus); focusRef.current = focus;
  /** the price axis fits the candles on screen again: a drag or zoom on it turns that off, and it must not carry over to
   *  another symbol (gold's 2,400 range over USDJPY's candles leaves the chart blank) or hide a shape asked for */
  const fitPrices = () => candles.current?.priceScale().applyOptions({ autoScale: true });
  /** put the asked stretch on screen; false when there is none or these candles do not reach it */
  const showFocus = (list: Bar[]) => {
    const c = chart.current, f = focusRef.current, r = c && f ? focusRange(list, f.from, f.to) : null;
    if (!c || !r) return false;
    c.timeScale().setVisibleLogicalRange({ from: r.from as Logical, to: r.to as Logical });
    fitPrices();
    return true;
  };
  const priceLines = useRef(new Map<string, IPriceLine>());
  const handles = useRef(new Map<string, HTMLElement>());
  const shown = useRef({ first: 0, last: 0, len: 0 });
  const legend = useRef<HTMLDivElement>(null);
  const boxes = useRef<HTMLCanvasElement>(null);
  const positionsRef = useRef(positions); positionsRef.current = positions;
  const barsRef = useRef(bars); barsRef.current = bars;
  // a line being moved (pointer or keys) shows its new price here until it is released
  const [moving, setMoving] = useState<{ id: string; price: number } | null>(null);
  const movingRef = useRef(moving); movingRef.current = moving;
  const snap = (p: number) => Number((tick > 0 ? Math.round(p / tick) * tick : p).toFixed(digits));

  useEffect(() => {
    if (!box.current) return;
    const c = createChart(box.current, {
      autoSize: true,
      layout: { background: { color: C.bg }, textColor: C.text, fontFamily: "'Inter Variable', system-ui, sans-serif", fontSize: Math.round(12 * scale), attributionLogo: true, panes: { separatorColor: C.border, separatorHoverColor: "#2c2c30", enableResize: true } },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.border, scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: C.border, timeVisible: true, secondsVisible: false, rightOffset: 8, barSpacing: 6 * scale },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: "#3a3a3f", labelBackgroundColor: "#232326" }, horzLine: { color: "#3a3a3f", labelBackgroundColor: "#232326" } },
    });
    const s = c.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down, priceLineColor: "#4a4a50" });
    chart.current = c; candles.current = s;
    if (view) {
      const ends = () => { const ts = c.timeScale(), x0 = ts.logicalToCoordinate(0 as Logical), x1 = ts.logicalToCoordinate(1 as Logical); return x0 == null || x1 == null || x1 === x0 ? null : { x0, dx: x1 - x0 }; };
      view.current = {
        toXY: (t, p) => { const e = ends(), y = s.priceToCoordinate(p); return e && y != null && barsRef.current.length ? { x: e.x0 + indexOfTime(barsRef.current, t) * e.dx, y } : null; },
        fromXY: (x, y) => { const e = ends(), p = s.coordinateToPrice(y); return e && p != null && barsRef.current.length ? { t: timeOfIndex(barsRef.current, (x - e.x0) / e.dx), p } : null; },
        plot: () => ({ w: c.timeScale().width(), h: c.panes()[0]?.getHeight() ?? 0 }),
        stamp: () => { const e = ends(), l = barsRef.current[barsRef.current.length - 1]; return e && l ? `${e.x0.toFixed(1)}|${e.dx.toFixed(3)}|${s.priceToCoordinate(l.c)?.toFixed(1)}|${s.priceToCoordinate(l.c * 1.01)?.toFixed(1)}|${c.timeScale().width()}|${c.panes()[0]?.getHeight()}|${barsRef.current.length}|${l.t}` : ""; },
        range: () => { const r = barsRef.current.length ? c.timeScale().getVisibleLogicalRange() : null; return r ? { from: r.from, to: r.to } : null; },
        screenshot: () => (barsRef.current.length ? c.takeScreenshot() : null),
      };
    }
    c.subscribeCrosshairMove((p) => {
      if (!legend.current) return;
      const d = p.time != null ? (p.seriesData.get(s) as { open?: number; high?: number; low?: number; close?: number } | undefined) : undefined;
      const b = d && d.open != null ? d : (() => { const l = barsRef.current[barsRef.current.length - 1]; return l ? { open: l.o, high: l.h, low: l.l, close: l.c } : undefined; })();
      legend.current.textContent = b ? `O ${b.open!.toFixed(digitsRef.current)}  H ${b.high!.toFixed(digitsRef.current)}  L ${b.low!.toFixed(digitsRef.current)}  C ${b.close!.toFixed(digitsRef.current)}` : "";
    });
    // keep the drag handles on their lines while the chart scrolls, zooms and ticks
    let raf = 0;
    const place = () => {
      const h = box.current?.clientHeight ?? 0, on: { el: HTMLElement; y: number }[] = [];
      handles.current.forEach((el, id) => {
        const m = movingRef.current, line = linesRef.current.find((l) => l.id === id);
        const price = m && m.id === id ? m.price : line?.price;
        const y = price == null ? null : s.priceToCoordinate(price);
        if (y == null || y < 6 || y > h - 30) el.style.visibility = "hidden";
        else on.push({ el, y: Math.round(y - 13) });
      });
      // labels of lines that sit close together stand side by side instead of on top of each other
      on.sort((a, b) => a.y - b.y);
      const put: { y: number; right: number }[] = [], room = c.timeScale().width() - 24;
      for (const o of on) {
        let x = 0;
        const w = o.el.offsetWidth;
        for (const q of put) if (o.y - q.y < 28 && q.right > x) x = q.right;
        if (x + w > room) x = 0;   // no room beside it on a narrow chart: it goes on top, as close lines always did
        put.push({ y: o.y, right: x + w + 6 });
        o.el.style.visibility = "visible"; o.el.style.transform = `translate(${x}px, ${o.y}px)`;
      }
      paintBoxes();
      raf = requestAnimationFrame(place);
    };
    // long and short position boxes, repainted only when something they depend on moved
    let painted = "";
    const paintBoxes = () => {
      const cv = boxes.current, list = positionsRef.current, b = barsRef.current, ts = c.timeScale();
      if (!cv) return;
      const x0 = ts.logicalToCoordinate(0 as Logical), x1 = ts.logicalToCoordinate(1 as Logical);
      const m = movingRef.current, level = (id: string | undefined, p: number | null) => (m && id && m.id === id ? m.price : p);
      const items = b.length && x0 != null && x1 != null && x1 !== x0 ? list.map((q) => ({ q, sl: level(q.slLine, q.sl), tp: level(q.tpLine, q.tp) })) : [];
      const w = ts.width(), h = c.panes()[0]?.getHeight() ?? 0, dpr = window.devicePixelRatio || 1;
      const key = items.length ? `${x0!.toFixed(1)}|${x1!.toFixed(2)}|${s.priceToCoordinate(b[b.length - 1].c)?.toFixed(1)}|${s.priceToCoordinate(b[b.length - 1].c * 1.01)?.toFixed(1)}|${w}|${h}|${dpr}|${b.length}|${items.map((i) => `${i.q.id}:${i.q.openT}:${i.q.closeT}:${i.q.entry}:${i.sl}:${i.tp}:${i.q.now}`).join(",")}` : "";
      if (key === painted) return;
      painted = key;
      const W = Math.round(w * dpr), H = Math.round(h * dpr);
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; cv.style.width = `${w}px`; cv.style.height = `${h}px`; }
      const g = cv.getContext("2d"); if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      if (!items.length) return;
      const dx = x1! - x0!, lastX = x0! + (b.length - 1) * dx;
      const font = Math.round(11 * scale);
      g.font = `600 ${font}px 'Inter Variable', system-ui, sans-serif`; g.textBaseline = "middle";
      const tag = (text: string, cx: number, cy: number, bg: string) => {
        const tw = g.measureText(text).width, pw = tw + 12 * scale, ph = font + 8 * scale;
        const x = Math.max(2, Math.min(w - pw - 2, cx - pw / 2)), y = Math.max(22 * scale, Math.min(h - ph - 2, cy - ph / 2));   // below the price legend
        g.fillStyle = bg; g.beginPath(); g.roundRect(x, y, pw, ph, 4 * scale); g.fill();
        g.fillStyle = "#000"; g.fillText(text, x + 6 * scale, y + ph / 2 + 0.5);
      };
      for (const { q, sl, tp } of items) {
        const ey = s.priceToCoordinate(q.entry); if (ey == null) continue;
        const closed = q.closeT != null, at = (t: number) => x0! + indexOfTime(b, barTimeOf(b, t) ?? t) * dx;
        const start = q.openT != null && q.openT >= b[0].t ? at(q.openT) : 0;
        const end = closed ? at(q.closeT!) : lastX + BOX_AHEAD * dx;
        const left = Math.max(0, start), right = Math.min(w, end);
        if (right - left < 2) continue;
        const ty = tp != null ? s.priceToCoordinate(tp) : null, sy = sl != null ? s.priceToCoordinate(sl) : null;
        if (ty != null) { g.fillStyle = ZONE.tp; g.fillRect(left, Math.min(ey, ty), right - left, Math.abs(ty - ey)); g.fillStyle = ZONE.tpEdge; g.fillRect(left, ty - 0.5, right - left, 1); }
        if (sy != null) { g.fillStyle = ZONE.sl; g.fillRect(left, Math.min(ey, sy), right - left, Math.abs(sy - ey)); g.fillStyle = ZONE.slEdge; g.fillRect(left, sy - 0.5, right - left, 1); }
        // the stretch run: from the entry to the price now (or the close), up to the newest candle (or the close)
        const ny = q.now != null ? s.priceToCoordinate(q.now) : null, runRight = closed ? right : Math.min(right, Math.max(left, lastX));
        const u = q.unit ?? "pips", f = positionFigures(q.side, q.entry, sl, tp, q.now, q.pip, u);
        if (ny != null && runRight - left > 1) { g.fillStyle = (f.result ?? 0) >= 0 ? ZONE.tpRun : ZONE.slRun; g.fillRect(left, Math.min(ey, ny), runRight - left, Math.abs(ny - ey)); }
        if (closed) continue;
        const cx = (left + right) / 2, gap = font + 4 * scale;
        if (ty != null && f.target != null) tag(`Target ${fmtMove(u, f.target)}`, cx, ty + (ty < ey ? gap : -gap), C.up);
        if (sy != null && f.stop != null) tag(`Stop ${fmtMove(u, -f.stop)}`, cx, sy + (sy > ey ? -gap : gap), C.down);
        const mid = [q.side === "buy" ? "Long" : "Short", f.result != null ? fmtMove(u, f.result) : "", f.ratio != null ? `R:R ${f.ratio.toFixed(2)}` : ""].filter(Boolean).join("   ");
        tag(mid, cx, ey, f.result == null || f.result === 0 ? C.chrome : f.result > 0 ? C.up : C.down);
      }
    };
    raf = requestAnimationFrame(place);
    const lines0 = priceLines.current, handles0 = handles.current;
    return () => { cancelAnimationFrame(raf); if (view) view.current = null; c.remove(); chart.current = null; candles.current = null; extra.current = []; patternSeries.current = []; tradeSeries.current = []; markers.current = null; lines0.clear(); handles0.clear(); shown.current = { first: 0, last: 0, len: 0 }; };
  }, []);

  const digitsRef = useRef(digits); digitsRef.current = digits;
  const linesRef = useRef(lines); linesRef.current = lines;

  useEffect(() => { candles.current?.applyOptions({ priceFormat: { type: "price", precision: digits, minMove: tick > 0 ? tick : 1 / 10 ** digits } }); }, [digits, tick]);

  // candles: a live tick updates the last bar; anything else redraws the series
  useEffect(() => {
    const s = candles.current; if (!s) return;
    const n = bars.length, was = shown.current;
    const row = (b: Bar) => ({ time: T(b.t), open: b.o, high: b.h, low: b.l, close: b.c });
    if (n && was.len && bars[0].t === was.first && (n === was.len || n === was.len + 1) && bars[n - 1].t >= was.last) {
      if (n === was.len + 1) s.update(row(bars[n - 2]));
      s.update(row(bars[n - 1]));
    } else {
      s.setData(bars.map(row));
      fitPrices();   // a new set of candles (another symbol or timeframe): its own price range
      if (n) { if (range) chart.current?.timeScale().setVisibleLogicalRange({ from: range.from as Logical, to: range.to as Logical }); else if (!showFocus(bars)) chart.current?.timeScale().scrollToRealTime(); if (legend.current) { const l = bars[n - 1]; legend.current.textContent = `O ${l.o.toFixed(digits)}  H ${l.h.toFixed(digits)}  L ${l.l.toFixed(digits)}  C ${l.c.toFixed(digits)}`; } }
    }
    shown.current = { first: n ? bars[0].t : 0, last: n ? bars[n - 1].t : 0, len: n };
  }, [bars, digits]);

  // a stretch asked for while its candles are already on the chart
  const focusN = focus?.n;
  useEffect(() => { if (focusN != null && !range) showFocus(barsRef.current); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [focusN]);

  // indicators: rebuilt when the choice changes, refreshed with the candles
  const indicatorKey = indicators.join(",");
  const computed = useMemo(() => {
    const cl = closes(bars), on = (k: IndicatorKey) => indicators.includes(k);
    return {
      ema20: on("ema20") ? ema(cl, 20) : null, ema50: on("ema50") ? ema(cl, 50) : null, ema200: on("ema200") ? ema(cl, 200) : null,
      bb: on("bb") ? bollinger(cl, 20, 2) : null, rsi: on("rsi") ? rsi(cl, 14) : null, macd: on("macd") ? macd(cl) : null, atr: on("atr") ? atr(bars, 14) : null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, indicatorKey]);
  useEffect(() => {
    const c = chart.current; if (!c) return;
    for (const s of extra.current) c.removeSeries(s);
    extra.current = [];
    const line = (color: string, pane: number, values: (number | null)[], title?: string, width: 1 | 2 = 1) => {
      const s = c.addSeries(LineSeries, { color, lineWidth: wide(width), priceLineVisible: false, lastValueVisible: pane > 0, crosshairMarkerVisible: false, title }, pane);
      s.setData(linePoints(bars, values)); extra.current.push(s);
    };
    if (computed.ema20) line(C.ema20, 0, computed.ema20);
    if (computed.ema50) line(C.ema50, 0, computed.ema50);
    if (computed.ema200) line(C.ema200, 0, computed.ema200);
    if (computed.bb) { line(C.band, 0, computed.bb.upper); line(C.band, 0, computed.bb.mid); line(C.band, 0, computed.bb.lower); }
    let pane = 1;
    if (computed.rsi) line(C.ema50, pane++, computed.rsi, "RSI");
    if (computed.macd) {
      const p = pane++;
      const h = c.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, p);
      h.setData(bars.flatMap((b, i) => { const v = computed.macd!.hist[i]; return v == null ? [] : [{ time: T(b.t), value: v, color: v >= 0 ? "#2fbf7188" : "#e5484d88" }]; }));
      extra.current.push(h);
      line(C.ema50, p, computed.macd.macd, "MACD"); line(C.ema20, p, computed.macd.signal);
    }
    if (computed.atr) line(C.ema200, pane++, computed.atr, "ATR");
    const panes = c.panes();
    // the price pane keeps four parts of the height, each indicator pane one: sizes follow the chart when it resizes
    panes.forEach((pn, i) => pn.setStretchFactor(i === 0 ? 4 : 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [computed]);

  // what is drawn on the candles changes with the bars, not with every tick of the last one
  const barsKey = bars.length ? `${bars[0].t}|${bars.length}` : "";

  // a detected pattern: its outline through the swing points, its lines (run on to the latest bar) and its marks
  useEffect(() => {
    const c = chart.current, s = candles.current; if (!c || !s) return;
    for (const p of patternSeries.current) c.removeSeries(p);
    patternSeries.current = []; marks.current.pattern = [];
    const placed = pattern && bars.length ? placePattern(pattern, bars, patternSec ?? 1, tfSec ?? patternSec ?? 1) : null;
    if (pattern && placed) {
      const add = (data: { time: UTCTimestamp; value: number }[], width: number, style: LineStyle, color: string, dots = false) => {
        const ls = c.addSeries(LineSeries, { color, lineWidth: wide(width), lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null,
          pointMarkersVisible: dots, pointMarkersRadius: dots ? 3.5 * scale : undefined });
        ls.setData(data); patternSeries.current.push(ls);
      };
      // the outline: swing to swing, oldest first (two swings on one bar keep the later one)
      const path: { time: UTCTimestamp; value: number }[] = [];
      for (const p of placed.points) { const t = T(p.t), prev = path[path.length - 1]; if (prev && prev.time === t) prev.value = p.p; else if (!prev || t > prev.time) path.push({ time: t, value: p.p }); }
      // the outline carries its own dots, so each sits exactly on its swing
      if (path.length > 1) add(path, 2, LineStyle.Solid, "#f5f5f7", true);
      for (const l of placed.lines) {
        const data = [{ time: T(l.from.t), value: l.from.p }, { time: T(l.to.t), value: l.to.p }];
        if (l.end) data.push({ time: T(l.end.t), value: l.end.p });
        add(data, 2, LineStyle.Dashed, "#e8c468");
      }
      const named = NAMES[pattern.kind], label = named && pattern.points.length === named.count ? named.names : [];
      // names only (the dots are on the outline): over a high, under a low
      const names = placed.points.filter((p) => label[p.n]).map((p) => ({ time: T(p.t), position: p.high ? "aboveBar" : "belowBar", shape: "circle", color: "#d4d4d8", size: 0, text: label[p.n] }) as SeriesMarker<Time>);
      // the candle that broke out: an arrow the way it went
      const b = placed.breakout, arrow = b ? [{ time: T(b.t), position: b.up ? "belowBar" : "aboveBar", shape: b.up ? "arrowUp" : "arrowDown", color: b.up ? C.up : C.down, size: 1, text: "Breakout" } as SeriesMarker<Time>] : [];
      marks.current.pattern = [...names, ...arrow];
    }
    setMarks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pattern, barsKey, patternSec, tfSec]);

  // trades: an arrow at the open, a square at the close, a dashed line between
  const tradesKey = trades.map((t) => `${t.id}:${t.openT}:${t.openP}:${t.closeT ?? ""}:${t.closeP ?? ""}:${t.text ?? ""}`).join("|");
  useEffect(() => {
    const c = chart.current, s = candles.current; if (!c || !s) return;
    for (const p of tradeSeries.current) c.removeSeries(p);
    tradeSeries.current = []; marks.current.trades = [];
    const tint = { up: C.up, down: C.down, flat: C.chrome } as const;
    for (const t of trades.slice(-60)) {
      const a = barTimeOf(bars, t.openT), z = t.closeP != null ? barTimeOf(bars, t.closeT) : null, color = tint[t.tone ?? "flat"];
      if (a != null) marks.current.trades.push({ time: T(a), position: t.side === "buy" ? "atPriceBottom" : "atPriceTop", price: t.openP, shape: t.side === "buy" ? "arrowUp" : "arrowDown", color: t.side === "buy" ? C.up : C.down, size: 1 });
      if (z != null && t.closeP != null) {
        marks.current.trades.push({ time: T(z), position: "atPriceMiddle", price: t.closeP, shape: "square", color, size: 0.7, text: t.text });
        if (a != null && z > a) {
          const ls = c.addSeries(LineSeries, { color: `${color}b0`, lineWidth: wide(1), lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null });
          ls.setData([{ time: T(a), value: t.openP }, { time: T(z), value: t.closeP }]); tradeSeries.current.push(ls);
        }
      }
    }
    setMarks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tradesKey, barsKey]);

  // room on the right for the box of an open trade: it reaches BOX_AHEAD bars into the empty space past the newest
  // candle, as a drawn long or short position does. Only while the chart is at the newest candles, so it never pulls a chart
  // that was scrolled back into history.
  const offset = useRef(8);
  const roomKey = positions.some((p) => p.closeT == null) ? "open" : "";
  useEffect(() => {
    const c = chart.current; if (!c || !bars.length || range) return;
    const need0 = positions.some((p) => p.closeT == null) ? BOX_AHEAD + 4 : 8;
    let need = need0;
    const ts = c.timeScale(), spacing = ts.options().barSpacing;
    if (spacing > 0) need = Math.max(8, Math.min(need, Math.floor((ts.width() * 0.32) / spacing)));   // a third of the width at most: a phone keeps its candles
    if (need === offset.current || Math.abs(ts.scrollPosition() - offset.current) > 1) return;
    offset.current = need;
    ts.applyOptions({ rightOffset: need });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomKey, barsKey]);

  // price lines (the handles are positioned by the frame loop above)
  useEffect(() => {
    const s = candles.current; if (!s) return;
    const seen = new Set<string>();
    for (const l of lines) {
      seen.add(l.id);
      const price = moving && moving.id === l.id ? moving.price : l.price;
      const opts = { price, color: toneColor[l.tone], lineWidth: wide(1), lineStyle: l.tone === "ghost" ? LineStyle.SparseDotted : l.tone === "entry" ? LineStyle.Solid : l.tone === "liq" ? LineStyle.LargeDashed : LineStyle.Dashed, axisLabelVisible: true, title: l.draggable || scale === 1 ? "" : l.label };
      const have = priceLines.current.get(l.id);
      if (have) have.applyOptions(opts); else priceLines.current.set(l.id, s.createPriceLine(opts));
    }
    priceLines.current.forEach((pl, id) => { if (!seen.has(id)) { s.removePriceLine(pl); priceLines.current.delete(id); } });
  }, [lines, moving]);

  const priceAt = (clientY: number) => {
    const s = candles.current, el = box.current; if (!s || !el) return null;
    const p = s.coordinateToPrice(clientY - el.getBoundingClientRect().top);
    return p == null ? null : snap(p);
  };
  const down = (l: ChartLine) => (e: PointerEvent<HTMLButtonElement>) => { e.currentTarget.setPointerCapture(e.pointerId); setMoving({ id: l.id, price: l.price }); };
  const move = (e: PointerEvent<HTMLButtonElement>) => { if (!moving || !e.currentTarget.hasPointerCapture(e.pointerId)) return; const p = priceAt(e.clientY); if (p != null && p > 0) setMoving({ id: moving.id, price: p }); };
  const up = (l: ChartLine) => (e: PointerEvent<HTMLButtonElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    const m = moving; setMoving(null);
    if (m && m.id === l.id && m.price !== l.price) onMove?.(l.id, m.price);
  };
  const keys = (l: ChartLine) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = (tick > 0 ? tick : 1 / 10 ** digits) * (e.shiftKey ? 10 : 1), cur = moving && moving.id === l.id ? moving.price : l.price;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); setMoving({ id: l.id, price: snap(cur + (e.key === "ArrowUp" ? step : -step)) }); }
    else if (e.key === "Enter" && moving && moving.id === l.id) { e.preventDefault(); const m = moving; setMoving(null); if (m.price !== l.price) onMove?.(l.id, m.price); }
    else if (e.key === "Escape" && moving) { e.preventDefault(); setMoving(null); }
  };

  return (
    <div className="relative h-full min-h-[150px] w-full overflow-hidden">
      <div ref={box} className="absolute inset-0" />
      <canvas ref={boxes} aria-hidden className="pointer-events-none absolute left-0 top-0 z-[1]" />
      <div ref={legend} aria-hidden className="pointer-events-none absolute left-3 top-2 z-[3] font-mono text-[11px] tabular text-muted" />
      {(scale === 1 ? lines : lines.filter((l) => l.draggable)).map((l) => {
        const price = moving && moving.id === l.id ? moving.price : l.price, active = moving?.id === l.id;
        const text = (
          <>
            <span>{l.label}</span>
            <span className="font-mono tabular text-text">{fmtPrice(price, digits)}</span>
            {l.note && !active ? <span className="font-mono tabular text-muted">{l.note}</span> : null}
          </>
        );
        const shape = "absolute left-3 top-0 flex h-[26px] select-none items-center gap-2 whitespace-nowrap rounded-md border bg-black/90 text-[12px]";
        // a line that cannot be moved (the open price of a trade) still says what it is, but lets the pointer through
        if (!l.draggable) return (
          <div key={l.id} ref={(el) => { if (el) handles.current.set(l.id, el); else handles.current.delete(l.id); }}
            style={{ visibility: "hidden", borderColor: l.tone === "ghost" ? C.border : toneColor[l.tone], color: toneColor[l.tone] }}
            className={`${shape} pointer-events-none z-[3] px-2`}>{text}</div>
        );
        return (
          <button key={l.id} type="button" ref={(el) => { if (el) handles.current.set(l.id, el); else handles.current.delete(l.id); }}
            onPointerDown={down(l)} onPointerMove={move} onPointerUp={up(l)} onPointerCancel={() => setMoving(null)} onKeyDown={keys(l)} onBlur={() => { if (movingRef.current?.id === l.id) setMoving(null); }}
            aria-label={`${l.label} at ${fmtPrice(price, digits)}. Drag, or use the arrow keys and Enter, to move it.`}
            style={{ visibility: "hidden", borderColor: toneColor[l.tone], color: toneColor[l.tone], touchAction: "none" }}
            className={`focus-ring ${shape} z-[4] cursor-ns-resize pl-1.5 pr-2 ${active ? "ring-1 ring-current" : ""}`}>
            <svg width="8" height="12" viewBox="0 0 8 12" aria-hidden fill="currentColor"><circle cx="2" cy="2" r="1.1" /><circle cx="6" cy="2" r="1.1" /><circle cx="2" cy="6" r="1.1" /><circle cx="6" cy="6" r="1.1" /><circle cx="2" cy="10" r="1.1" /><circle cx="6" cy="10" r="1.1" /></svg>
            {text}
          </button>
        );
      })}
      {children}
      {message ? <div className="absolute inset-0 z-[2] flex items-center justify-center px-6 text-center text-[14px] text-muted">{message}</div> : null}
    </div>
  );
}
