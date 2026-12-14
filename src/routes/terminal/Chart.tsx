// The chart: broker candles, indicators, a detected pattern, and price lines that can be dragged (stop, target, entry).
// Built on TradingView Lightweight Charts (Apache-2.0); its attribution mark stays visible in the corner.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  CandlestickSeries, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart, createSeriesMarkers,
  type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type SeriesMarker, type Time, type UTCTimestamp,
} from "lightweight-charts";
import type { Bar, Pattern } from "../../lib/terminal/types";
import { atr, bollinger, closes, ema, macd, rsi } from "../../lib/terminal/indicators";
import { fmtPrice } from "../../lib/terminal/math";

export type ChartLine = {
  id: string; price: number; tone: "entry" | "sl" | "tp" | "ghost";
  /** short text on the handle or the axis, e.g. "Stop" */
  label: string;
  /** extra text after the price, e.g. "-104.20 USD" */
  note?: string;
  draggable?: boolean;
};
export const INDICATORS = [
  { key: "ema20", label: "EMA 20", pane: false }, { key: "ema50", label: "EMA 50", pane: false }, { key: "ema200", label: "EMA 200", pane: false },
  { key: "bb", label: "Bollinger", pane: false }, { key: "rsi", label: "RSI 14", pane: true }, { key: "macd", label: "MACD", pane: true }, { key: "atr", label: "ATR 14", pane: true },
] as const;
export type IndicatorKey = (typeof INDICATORS)[number]["key"];

const C = { bg: "#000000", grid: "#111113", border: "#232326", text: "#8e8e93", up: "#2fbf71", down: "#e5484d", chrome: "#bfc3c9", ema20: "#e8c468", ema50: "#6fa8ff", ema200: "#c58bff", band: "#5c6370" };
const toneColor = { entry: C.chrome, sl: C.down, tp: C.up, ghost: "#8e8e93" } as const;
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
  /** shown over an empty chart */
  message?: string | null;
};

export function Chart({ bars, digits, tick, lines, onMove, indicators, pattern, message }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candles = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const extra = useRef<ISeriesApi<"Line" | "Histogram">[]>([]);
  const patternSeries = useRef<ISeriesApi<"Line">[]>([]);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLines = useRef(new Map<string, IPriceLine>());
  const handles = useRef(new Map<string, HTMLButtonElement>());
  const shown = useRef({ first: 0, last: 0, len: 0 });
  const legend = useRef<HTMLDivElement>(null);
  const barsRef = useRef(bars); barsRef.current = bars;
  // a line being moved (pointer or keys) shows its new price here until it is released
  const [moving, setMoving] = useState<{ id: string; price: number } | null>(null);
  const movingRef = useRef(moving); movingRef.current = moving;
  const snap = (p: number) => Number((tick > 0 ? Math.round(p / tick) * tick : p).toFixed(digits));

  useEffect(() => {
    if (!box.current) return;
    const c = createChart(box.current, {
      autoSize: true,
      layout: { background: { color: C.bg }, textColor: C.text, fontFamily: "'Inter Variable', system-ui, sans-serif", fontSize: 12, attributionLogo: true, panes: { separatorColor: C.border, separatorHoverColor: "#2c2c30", enableResize: true } },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.border, scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: C.border, timeVisible: true, secondsVisible: false, rightOffset: 8 },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: "#3a3a3f", labelBackgroundColor: "#232326" }, horzLine: { color: "#3a3a3f", labelBackgroundColor: "#232326" } },
    });
    const s = c.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down, priceLineColor: "#4a4a50" });
    chart.current = c; candles.current = s;
    c.subscribeCrosshairMove((p) => {
      if (!legend.current) return;
      const d = p.time != null ? (p.seriesData.get(s) as { open?: number; high?: number; low?: number; close?: number } | undefined) : undefined;
      const b = d && d.open != null ? d : (() => { const l = barsRef.current[barsRef.current.length - 1]; return l ? { open: l.o, high: l.h, low: l.l, close: l.c } : undefined; })();
      legend.current.textContent = b ? `O ${b.open!.toFixed(digitsRef.current)}  H ${b.high!.toFixed(digitsRef.current)}  L ${b.low!.toFixed(digitsRef.current)}  C ${b.close!.toFixed(digitsRef.current)}` : "";
    });
    // keep the drag handles on their lines while the chart scrolls, zooms and ticks
    let raf = 0;
    const place = () => {
      const h = box.current?.clientHeight ?? 0;
      handles.current.forEach((el, id) => {
        const m = movingRef.current, line = linesRef.current.find((l) => l.id === id);
        const price = m && m.id === id ? m.price : line?.price;
        const y = price == null ? null : s.priceToCoordinate(price);
        if (y == null || y < 6 || y > h - 30) el.style.visibility = "hidden";
        else { el.style.visibility = "visible"; el.style.transform = `translateY(${Math.round(y - 13)}px)`; }
      });
      raf = requestAnimationFrame(place);
    };
    raf = requestAnimationFrame(place);
    const lines0 = priceLines.current, handles0 = handles.current;
    return () => { cancelAnimationFrame(raf); c.remove(); chart.current = null; candles.current = null; extra.current = []; patternSeries.current = []; markers.current = null; lines0.clear(); handles0.clear(); shown.current = { first: 0, last: 0, len: 0 }; };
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
      if (n) { chart.current?.timeScale().scrollToRealTime(); if (legend.current) { const l = bars[n - 1]; legend.current.textContent = `O ${l.o.toFixed(digits)}  H ${l.h.toFixed(digits)}  L ${l.l.toFixed(digits)}  C ${l.c.toFixed(digits)}`; } }
    }
    shown.current = { first: n ? bars[0].t : 0, last: n ? bars[n - 1].t : 0, len: n };
  }, [bars, digits]);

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
      const s = c.addSeries(LineSeries, { color, lineWidth: width, priceLineVisible: false, lastValueVisible: pane > 0, crosshairMarkerVisible: false, title }, pane);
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

  // a detected pattern: its lines (run on to the latest bar) and its swing points
  useEffect(() => {
    const c = chart.current, s = candles.current; if (!c || !s) return;
    for (const p of patternSeries.current) c.removeSeries(p);
    patternSeries.current = [];
    markers.current?.setMarkers([]);
    if (!pattern || !bars.length) return;
    const lastT = bars[bars.length - 1].t;
    const stillThere = pattern.points.every((p) => bars.some((b) => b.t === p.t));
    if (!stillThere) return;
    for (const l of pattern.lines) {
      const a = l.from, b = l.to; if (!(b.t > a.t)) continue;
      const slope = (b.p - a.p) / (b.i - a.i), endIndex = bars.findIndex((x) => x.t === b.t), extraBars = endIndex < 0 ? 0 : bars.length - 1 - endIndex;
      const data = [{ time: T(a.t), value: a.p }, { time: T(b.t), value: b.p }];
      if (extraBars > 0 && lastT > b.t) data.push({ time: T(lastT), value: b.p + slope * extraBars });
      const ls = c.addSeries(LineSeries, { color: "#f5f5f7", lineWidth: 2, lineStyle: l.role === "neckline" ? LineStyle.Dashed : LineStyle.Solid, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      ls.setData(data); patternSeries.current.push(ls);
    }
    const marks: SeriesMarker<Time>[] = pattern.points.map((p, i) => {
      const prev = pattern.points[i - 1], next = pattern.points[i + 1], high = (prev ? p.p > prev.p : next ? p.p > next.p : true);
      return { time: T(p.t), position: high ? "aboveBar" : "belowBar", shape: "circle", color: "#f5f5f7", size: 0.6 };
    });
    if (markers.current) markers.current.setMarkers(marks); else markers.current = createSeriesMarkers(s, marks);
  }, [pattern, bars]);

  // price lines (the handles are positioned by the frame loop above)
  useEffect(() => {
    const s = candles.current; if (!s) return;
    const seen = new Set<string>();
    for (const l of lines) {
      seen.add(l.id);
      const price = moving && moving.id === l.id ? moving.price : l.price;
      const opts = { price, color: toneColor[l.tone], lineWidth: 1 as const, lineStyle: l.tone === "ghost" ? LineStyle.SparseDotted : l.tone === "entry" ? LineStyle.Solid : LineStyle.Dashed, axisLabelVisible: true, title: l.draggable ? "" : l.label };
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
    <div className="relative h-full min-h-[260px] w-full overflow-hidden">
      <div ref={box} className="absolute inset-0" />
      <div ref={legend} aria-hidden className="pointer-events-none absolute left-3 top-2 z-[3] font-mono text-[11px] tabular text-muted" />
      {lines.filter((l) => l.draggable).map((l) => {
        const price = moving && moving.id === l.id ? moving.price : l.price, active = moving?.id === l.id;
        return (
          <button key={l.id} type="button" ref={(el) => { if (el) handles.current.set(l.id, el); else handles.current.delete(l.id); }}
            onPointerDown={down(l)} onPointerMove={move} onPointerUp={up(l)} onPointerCancel={() => setMoving(null)} onKeyDown={keys(l)} onBlur={() => { if (movingRef.current?.id === l.id) setMoving(null); }}
            aria-label={`${l.label} at ${fmtPrice(price, digits)}. Drag, or use the arrow keys and Enter, to move it.`}
            style={{ visibility: "hidden", borderColor: toneColor[l.tone], color: toneColor[l.tone], touchAction: "none" }}
            className={`focus-ring absolute left-3 top-0 z-[4] flex h-[26px] cursor-ns-resize select-none items-center gap-2 rounded-md border bg-black/90 pl-1.5 pr-2 text-[12px] ${active ? "ring-1 ring-current" : ""}`}>
            <svg width="8" height="12" viewBox="0 0 8 12" aria-hidden fill="currentColor"><circle cx="2" cy="2" r="1.1" /><circle cx="6" cy="2" r="1.1" /><circle cx="2" cy="6" r="1.1" /><circle cx="6" cy="6" r="1.1" /><circle cx="2" cy="10" r="1.1" /><circle cx="6" cy="10" r="1.1" /></svg>
            <span>{l.label}</span>
            <span className="font-mono tabular text-text">{fmtPrice(price, digits)}</span>
            {l.note && !active ? <span className="font-mono tabular text-muted">{l.note}</span> : null}
          </button>
        );
      })}
      {message ? <div className="absolute inset-0 z-[2] flex items-center justify-center px-6 text-center text-[14px] text-muted">{message}</div> : null}
    </div>
  );
}
