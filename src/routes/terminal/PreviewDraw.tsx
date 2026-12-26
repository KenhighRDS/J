// Development only: a chart with drawn prices (not market data) to try the drawing tools and the share picture on.
//   /__preview/draw            300 hourly candles, two timeframes, a trade with stop and target
//   /__preview/draw?bars=0     the empty state      ?live=1  the last candle ticks every second
//   /__preview/draw?pattern=1  a head and shoulders "found" on H1, shown on H1 and on M15
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Chart, type ChartLine, type ChartView, type IndicatorKey } from "./Chart";
import { DrawLayer, DrawTools } from "./Draw";
import { ShareChart } from "./ShareChart";
import { DRAW_COLORS, tidy, type Drawing, type Tool } from "../../lib/terminal/draw";
import type { Bar, Pattern } from "../../lib/terminal/types";
import { TF_SECONDS } from "../../lib/terminal/math";

const KEY = "jt.preview.draw";
const END = Date.UTC(2026, 11, 14, 18, 0) / 1000;   // the last hourly candle opens 14 Dec 2026, 18:00

/** Quarter-hour candles from a fixed seed, so every run looks the same. */
function quarters(hours: number): Bar[] {
  let seed = 20261214;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const n = hours * 4, out: Bar[] = [];
  let c = 2380;
  for (let i = 0; i < n; i++) {
    const o = c, drift = Math.sin(i / 90) * 0.35 + (rnd() - 0.5) * 3.2;
    c = Math.max(100, o + drift);
    out.push({ t: END + 3600 - (n - i) * 900, o, h: Math.max(o, c) + rnd() * 1.4, l: Math.min(o, c) - rnd() * 1.4, c, v: Math.round(200 + rnd() * 900) });
  }
  return out.map((b) => ({ ...b, o: Number(b.o.toFixed(2)), h: Number(b.h.toFixed(2)), l: Number(b.l.toFixed(2)), c: Number(b.c.toFixed(2)) }));
}
function hourly(q: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i + 3 < q.length; i += 4) { const g = q.slice(i, i + 4); out.push({ t: g[0].t, o: g[0].o, h: Math.max(...g.map((b) => b.h)), l: Math.min(...g.map((b) => b.l)), c: g[3].c, v: g.reduce((s, b) => s + b.v, 0) }); }
  return out;
}

/** A made-up head and shoulders on the hourly candles: five stretches of the last 100 hours, each giving its highest
 *  high or its lowest low in turn (real swings of the drawn prices, so the marks sit where they should). */
function shape(h: Bar[]): Pattern | null {
  const n = h.length;
  if (n < 100) return null;
  const points = [0, 1, 2, 3, 4].map((k) => {
    const from = n - 100 + k * 18, part = h.slice(from, from + 18), hi = k % 2 === 0;
    const j = part.reduce((best, b, i) => ((hi ? b.h > part[best].h : b.l < part[best].l) ? i : best), 0);
    return { i: from + j, t: part[j].t, p: hi ? part[j].h : part[j].l };
  });
  return { kind: "head_shoulders", state: "forming", bias: "bearish", points, lines: [{ from: points[1], to: points[3], role: "neckline" }], startIndex: points[0].i, endIndex: points[4].i, knownAt: points[4].i + 3, height: 10 } as unknown as Pattern;
}

export default function PreviewDraw() {
  const [params] = useSearchParams();
  const count = Number(params.get("bars") ?? 300), live = params.get("live") === "1";
  const [tf, setTf] = useState<"H1" | "M15">("H1");
  const base = useMemo(() => quarters(Math.max(0, count)), [count]);
  const [nudge, setNudge] = useState(0);
  useEffect(() => { if (!live) return; const t = setInterval(() => setNudge((n) => n + 1), 1000); return () => clearInterval(t); }, [live]);
  const bars = useMemo(() => {
    const list = tf === "H1" ? hourly(base) : base, last = list[list.length - 1];
    if (!last || !nudge) return list;
    const c = Number((last.c + Math.sin(nudge / 3) * 1.8).toFixed(2));
    return [...list.slice(0, -1), { ...last, c, h: Math.max(last.h, c), l: Math.min(last.l, c) }];
  }, [base, tf, nudge]);

  const pattern = useMemo(() => (params.get("pattern") === "1" ? shape(hourly(base)) : null), [params, base]);
  const [items, setItems] = useState<Drawing[]>(() => { try { return tidy(JSON.parse(localStorage.getItem(KEY) ?? "[]")); } catch { return []; } });
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* private mode */ } }, [items]);
  const [tool, setTool] = useState<Tool>("none");
  const [color, setColor] = useState(DRAW_COLORS[0]);
  const [sharing, setSharing] = useState(false);
  const view = useRef<ChartView | null>(null);
  const indicators = useMemo<IndicatorKey[]>(() => ["ema20", "ema50"], []);
  const lines = useMemo<ChartLine[]>(() => {
    const last = base[base.length - 1];
    if (!last) return [];
    return [
      { id: "open", price: Number((last.c - 6).toFixed(2)), tone: "entry", label: "Buy 0.10" },
      { id: "sl", price: Number((last.c - 21).toFixed(2)), tone: "sl", label: "Stop", draggable: true, note: "-150.0 pips" },
      { id: "tp", price: Number((last.c + 24).toFixed(2)), tone: "tp", label: "Target", draggable: true, note: "+300.0 pips" },
    ];
  }, [base]);
  // for the checks that drive this page from outside
  useEffect(() => { (window as unknown as { __draw: unknown }).__draw = { view, items }; }, [items]);

  return (
    <div className="app-frame">
      <div className="jt flex min-h-0 flex-1 flex-col">
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
          <h1 className="text-[17px] font-semibold tracking-[-0.01em]">XAUUSD</h1>
          <div className="flex gap-0.5" role="group" aria-label="Timeframe">
            {(["M15", "H1"] as const).map((t) => <button key={t} type="button" aria-pressed={tf === t} onClick={() => setTf(t)} className={`focus-ring h-8 rounded-[9px] px-2 text-[13px] ${tf === t ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>{t}</button>)}
          </div>
          <DrawTools tool={tool} onTool={setTool} color={color} onColor={setColor} count={items.length} canUndo={items.length > 0} onUndo={() => setItems((l) => l.slice(0, -1))} onClear={() => setItems([])} />
          <button type="button" onClick={() => setSharing(true)} className="focus-ring ml-auto h-8 rounded-[9px] border border-border px-2.5 text-[13px] text-text hover:bg-surface-2">Share</button>
        </header>
        <div className="min-h-0 flex-1">
          <Chart bars={bars} digits={2} tick={0.01} lines={lines} indicators={indicators} view={view} message={bars.length ? null : "No candles yet."}
            pattern={pattern} patternSec={TF_SECONDS.H1} tfSec={TF_SECONDS[tf]}>
            <DrawLayer view={view} items={items} onChange={setItems} tool={tool} color={color} onToolDone={() => setTool("none")} bars={bars} pip={0.1} />
          </Chart>
        </div>
      </div>
      {sharing ? <ShareChart symbol="XAUUSD" tf={tf} bars={bars} digits={2} tick={0.01} lines={lines} indicators={indicators} pattern={pattern} patternSec={TF_SECONDS.H1} pip={0.1} drawings={items} onClose={() => setSharing(false)} /> : null}
    </div>
  );
}
