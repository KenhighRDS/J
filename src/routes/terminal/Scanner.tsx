// Pattern scanner: one timeframe at a time, across the watchlist. A result is a shape on the chart, not a trade signal.
import { TIMEFRAMES, type Tf } from "../../lib/terminal/api";
import type { Pattern } from "../../lib/terminal/types";

export type ScanHit = { symbol: string; tf: Tf; pattern: Pattern; closedBars: number };
export type Scan = { tf: Tf; running: boolean; done: number; total: number; hits: ScanHit[]; missing: string[]; at: number | null };

export const patternName: Record<Pattern["kind"], string> = {
  head_shoulders: "Head and shoulders", inverse_head_shoulders: "Inverse head and shoulders",
  ascending_triangle: "Ascending triangle", descending_triangle: "Descending triangle", rectangle: "Rectangle",
  double_top: "Double top", double_bottom: "Double bottom", bull_flag: "Bull flag", bear_flag: "Bear flag",
};
export const patternState = (p: Pattern) => (p.state === "forming" ? "Forming" : p.breakout === "up" ? "Broke up" : "Broke down");

export function Scanner({ scan, count, onTf, onScan, onOpen, open }: {
  scan: Scan; count: number; onTf: (tf: Tf) => void; onScan: () => void; onOpen: (h: ScanHit) => void; open: ScanHit | null;
}) {
  return (
    <div className="p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 overflow-x-auto rounded-[12px] border border-border p-1 [scrollbar-width:none]" role="group" aria-label="Timeframe to scan">
          {TIMEFRAMES.map((t) => (
            <button key={t} type="button" aria-pressed={scan.tf === t} disabled={scan.running} onClick={() => onTf(t)}
              className={`focus-ring h-8 shrink-0 rounded-[9px] px-2.5 text-[13px] ${scan.tf === t ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>{t}</button>
          ))}
        </div>
        <button type="button" onClick={onScan} disabled={scan.running || count === 0} className="focus-ring h-10 rounded-[12px] bg-text px-4 text-[14px] font-medium text-black disabled:opacity-40">
          {scan.running ? `Scanning ${scan.done} of ${scan.total}` : `Scan ${count} ${count === 1 ? "chart" : "charts"} on ${scan.tf}`}
        </button>
      </div>
      {count === 0 ? <p className="mt-3 text-[14px] text-muted">Add symbols to the watchlist first. The scanner looks at those.</p> : null}
      {scan.at != null && !scan.running ? (
        <p className="mt-3 text-[13px] text-muted">
          {scan.hits.length ? `${scan.hits.length} ${scan.hits.length === 1 ? "shape" : "shapes"} on ${scan.tf}.` : `No head and shoulders, triangle or rectangle on ${scan.tf} right now.`}
          {scan.missing.length ? ` MT5 sent no candles for ${scan.missing.join(", ")}.` : ""}
        </p>
      ) : null}
      {scan.hits.length ? (
        <ul className="mt-2 divide-y divide-border/60 rounded-[12px] border border-border">
          {scan.hits.map((h) => {
            const p = h.pattern, age = h.closedBars - 1 - Math.max(p.knownAt, p.confirmedAt ?? 0), on = open?.symbol === h.symbol && open.tf === h.tf && open.pattern === p;
            return (
              <li key={`${h.symbol}-${p.kind}-${p.endIndex}`}>
                <button type="button" onClick={() => onOpen(h)} aria-pressed={on} className={`focus-ring flex w-full items-center gap-3 px-3 py-2.5 text-left ${on ? "bg-surface-2" : "hover:bg-surface"}`}>
                  <span className="w-[92px] shrink-0 truncate text-[14px] text-text">{h.symbol}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] text-text">{patternName[p.kind]}</span>
                    <span className="block text-[12px] text-muted">{age <= 0 ? "on the last closed bar" : `${age} ${age === 1 ? "bar" : "bars"} ago`}, {p.heightAtr.toFixed(1)} ATR tall</span>
                  </span>
                  <span className={`shrink-0 text-[13px] ${p.state === "forming" ? "text-chrome-2" : p.breakout === "up" ? "text-buy" : "text-sell"}`}>{patternState(p)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="mt-3 max-w-[62ch] text-[12px] leading-relaxed text-muted">
        Shapes are found on closed candles only, from swing points that are confirmed a few bars later, so a result never changes after the fact.
        Published studies find these patterns predict weakly. Treat the list as charts worth a look.
      </p>
    </div>
  );
}
