// One chart of the grid: its own candles with the live bars laid over them, its lines and drawings,
// and (when asked) the picture for sharing.
import { useEffect, useMemo, useRef, useState } from "react";
import { useCandles, type TerminalApi, type Tf } from "../../lib/terminal/api";
import type { Drawing, Tool } from "../../lib/terminal/draw";
import { candlesToReach, fmtPrice, mergeTail, pipSizeOf, TF_SECONDS, toBars, type SymbolInfo, type Unit } from "../../lib/terminal/math";
import type { Pattern } from "../../lib/terminal/types";
import { Chart, type ChartFocus, type ChartLine, type ChartPosition, type ChartTrade, type ChartView, type IndicatorKey } from "./Chart";
import { DrawLayer } from "./Draw";
import { patternName, patternState } from "./Scanner";
import { ShareChart } from "./ShareChart";

export type Cell = { symbol: string | null; tf: Tf };

export function ChartCell({ api, cell, linked, sym, tail, indicators, lines, onMove, pattern, patternTf, onPatternClose, focus, trades, positions, drawings, onDraw, tool, color, onToolDone, active, multi, onActivate, emptyText, sharing, onShareClose, unit = "pips" }: {
  api: TerminalApi; cell: Cell; linked: boolean; sym: SymbolInfo | undefined; tail: number[][] | undefined;
  indicators: IndicatorKey[]; lines: ChartLine[]; onMove: (id: string, price: number) => void; pattern: Pattern | null; onPatternClose: () => void;
  /** the timeframe the pattern was found on: this chart's, or a larger one */
  patternTf?: Tf;
  focus: ChartFocus | null; trades: ChartTrade[]; positions: ChartPosition[];
  drawings: Drawing[]; onDraw: (items: Drawing[]) => void; tool: Tool; color: string; onToolDone: () => void;
  /** the chart the header, the ticket and the drawing tools act on */
  active: boolean; multi: boolean; onActivate: () => void; emptyText: string; sharing: boolean; onShareClose: () => void;
  /** how distances read on this chart's long and short boxes */
  unit?: Unit;
}) {
  // a pattern from a larger timeframe: ask for enough candles to reach back to its first point
  const tfSec = TF_SECONDS[cell.tf], patternSec = TF_SECONDS[patternTf ?? cell.tf] ?? tfSec, first = pattern?.points[0]?.t;
  const want = useMemo(() => (first != null && patternSec > tfSec ? candlesToReach(first, Date.now() / 1000, tfSec) : 600), [first, patternSec, tfSec]);
  const { bars: loaded, loading, error } = useCandles(linked ? cell.symbol : null, cell.tf, api, want);
  const bars = useMemo(() => (loaded.length && tail?.length ? mergeTail(loaded, toBars(tail)) : loaded), [loaded, tail]);
  const view = useRef<ChartView | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const digits = sym?.digits ?? 2, tick = sym?.tick_size || 1 / 10 ** digits;
  const message = !cell.symbol ? emptyText : bars.length ? null : loading ? "Asking MT5 for candles…" : error;
  const toggleFull = () => { if (full) void document.exitFullscreen(); else void box.current?.requestFullscreen?.().catch(() => undefined); };
  return (
    <div ref={box} onPointerDownCapture={active ? undefined : onActivate}
      className={`relative flex h-full min-h-0 min-w-0 flex-col bg-black ${multi && !full ? (active ? "ring-1 ring-inset ring-chrome-3" : "") : ""}`}>
      {multi || full ? (
        <div className="flex h-7 shrink-0 items-center gap-2 border-b border-border px-2 text-[12px]">
          <button type="button" onClick={onActivate} aria-pressed={active} aria-label={`${cell.symbol ?? "Empty chart"} ${cell.tf}: work on this chart`}
            className={`focus-ring flex min-w-0 items-baseline gap-1.5 rounded-[5px] ${active ? "text-text" : "text-muted hover:text-text"}`}>
            <span className="truncate font-medium">{cell.symbol ?? "No symbol"}</span><span className="text-muted">{cell.tf}</span>
          </button>
          {sym ? <span className={`font-mono tabular ${sym.live ? "text-chrome-2" : "text-muted"}`}>{fmtPrice(sym.bid, digits)}</span> : null}
          <button type="button" onClick={toggleFull} aria-label={full ? "Leave full screen" : `Show ${cell.symbol ?? "this chart"} ${cell.tf} on the full screen`} title={full ? "Leave full screen" : "Full screen"}
            className="focus-ring ml-auto grid h-6 w-6 place-items-center rounded-[6px] text-muted hover:bg-surface-2 hover:text-text">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {full ? <path d="M4.5 1.5v3h-3M7.5 1.5v3h3M4.5 10.5v-3h-3M7.5 10.5v-3h3" /> : <path d="M1.5 4.5v-3h3M10.5 4.5v-3h-3M1.5 7.5v3h3M10.5 7.5v3h-3" />}
            </svg>
          </button>
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1">
        <Chart bars={bars} digits={digits} tick={tick} lines={lines} onMove={onMove} indicators={indicators} pattern={pattern} patternSec={patternSec} tfSec={tfSec} message={message} view={view} focus={focus} trades={trades} positions={positions}>
          <DrawLayer view={view} items={drawings} onChange={onDraw} tool={active ? tool : "none"} color={color} onToolDone={onToolDone}
            bars={bars} pip={pipSizeOf(sym ?? (cell.symbol ? { s: cell.symbol, digits: null } : undefined))} unit={unit} />
        </Chart>
        {pattern && bars.length ? (
          <div className="absolute right-[78px] top-2 z-[4] flex max-w-[calc(100%-96px)] items-center gap-1 rounded-[9px] border border-border bg-black/90 py-0.5 pl-2.5 pr-0.5 text-[12px]">
            <span className="min-w-0 truncate text-text">{patternName[pattern.kind]}</span>
            <span className={`shrink-0 ${pattern.state === "forming" ? "text-chrome-2" : pattern.breakout === "up" ? "text-buy" : "text-sell"}`}>{patternState(pattern).toLowerCase()}</span>
            {patternTf && patternTf !== cell.tf ? <span className="shrink-0 text-muted">on {patternTf}</span> : null}
            <button type="button" onClick={onPatternClose} aria-label="Take the shape off the chart" title="Take the shape off the chart"
              className="focus-ring grid h-6 w-6 shrink-0 place-items-center rounded-[7px] text-muted hover:bg-surface-2 hover:text-text">
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden><path d="M2 2l6 6M8 2l-6 6" /></svg>
            </button>
          </div>
        ) : null}
      </div>
      {sharing && cell.symbol ? <ShareChart symbol={cell.symbol} tf={cell.tf} bars={bars} digits={digits} tick={tick} lines={lines} indicators={indicators} pattern={pattern} patternSec={patternSec} pip={pipSizeOf(sym ?? { s: cell.symbol, digits: null })} unit={unit} trades={trades} drawings={drawings} range={view.current?.range() ?? null} onClose={onShareClose} /> : null}
    </div>
  );
}
