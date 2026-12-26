// Pattern scanner: one timeframe at a time, across the watchlist. A result is a shape on the chart, not a trade signal.
import { useState } from "react";
import { TIMEFRAMES, type Tf } from "../../lib/terminal/api";
import { countByState, groupHits, type ScanFilter } from "../../lib/terminal/scanlist";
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
  const [filter, setFilter] = useState<ScanFilter>("all");
  const counts = countByState(scan.hits), groups = groupHits(scan.hits, filter);
  const isOpen = (h: ScanHit) => open?.symbol === h.symbol && open.tf === h.tf && open.pattern === h.pattern;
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
      {scan.at != null && !scan.running && !scan.hits.length ? (
        <p className="mt-3 text-[13px] text-muted">
          No head and shoulders, double top or bottom, triangle, rectangle or flag on {scan.tf} right now.
          {scan.missing.length ? ` MT5 sent no candles for ${scan.missing.join(", ")}.` : ""}
        </p>
      ) : null}
      {scan.hits.length ? (
        <>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] text-muted">
              {`${scan.hits.length} ${scan.hits.length === 1 ? "shape" : "shapes"} on ${scan.tf}`}
              {scan.at != null && !scan.running && scan.missing.length ? `. MT5 sent no candles for ${scan.missing.join(", ")}` : ""}.
            </p>
            <div className="flex gap-1 rounded-[10px] border border-border p-0.5" role="group" aria-label="Show">
              {(["all", "forming", "broke"] as const).map((f) => (
                <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
                  className={`focus-ring h-7 rounded-[8px] px-2.5 text-[13px] ${filter === f ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>
                  {f === "all" ? "All" : f === "forming" ? "Forming" : "Broke out"} <span className="tabular-nums text-muted">{counts[f]}</span>
                </button>
              ))}
            </div>
          </div>
          {groups.length ? (
            <ul className="mt-2 divide-y divide-border/60 rounded-[12px] border border-border">
              {groups.map((g) => (
                <li key={g.symbol} className="flex">
                  <span className="w-[92px] shrink-0 truncate px-3 pt-2.5 text-[14px] text-text">{g.symbol}</span>
                  <ul className="min-w-0 flex-1 divide-y divide-border/40">
                    {g.rows.map((r) => {
                      const first = r.hits[0], p = first.pattern, on = r.hits.some(isOpen);
                      return (
                        <li key={r.hits.map((h) => `${h.pattern.kind}-${h.pattern.endIndex}`).join("|")} className={`relative flex items-center gap-3 py-2.5 pr-3 ${on ? "bg-surface-2" : "hover:bg-surface"}`}>
                          {/* the whole row opens its first shape; in a row of several, each name opens its own */}
                          <button type="button" onClick={() => onOpen(first)} aria-pressed={on} aria-label={`${g.symbol}: ${r.hits.map((h) => patternName[h.pattern.kind]).join(" and ")}, ${patternState(p)}`}
                            className="focus-ring absolute inset-0 rounded-none" />
                          <span className="pointer-events-none relative min-w-0 flex-1">
                            <span className="block text-[14px] text-text">
                              {r.hits.length === 1 ? patternName[p.kind] : r.hits.map((h, k) => (
                                <span key={h.pattern.kind}>
                                  {k ? <span className="text-muted"> + </span> : null}
                                  <button type="button" onClick={() => onOpen(h)} aria-pressed={isOpen(h)}
                                    className={`focus-ring pointer-events-auto rounded-[4px] text-left underline decoration-dotted underline-offset-4 ${isOpen(h) ? "text-text decoration-text/60" : "text-text/80 decoration-muted hover:text-text"}`}>
                                    {k ? patternName[h.pattern.kind].toLowerCase() : patternName[h.pattern.kind]}
                                  </button>
                                </span>
                              ))}
                            </span>
                            <span className="block text-[12px] text-muted">{r.age <= 0 ? "on the last closed bar" : `${r.age} ${r.age === 1 ? "bar" : "bars"} ago`}, {[...new Set(r.hits.map((h) => h.pattern.heightAtr.toFixed(1)))].join(" and ")} ATR tall</span>
                          </span>
                          <span className={`pointer-events-none relative shrink-0 text-[13px] ${p.state === "forming" ? "text-chrome-2" : p.breakout === "up" ? "text-buy" : "text-sell"}`}>{patternState(p)}</span>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-[13px] text-muted">{filter === "forming" ? "Nothing still forming. Every shape found has broken out." : "Nothing has broken out yet."}</p>}
        </>
      ) : null}
      <p className="mt-3 max-w-[62ch] text-[12px] leading-relaxed text-muted">
        Shapes are found on closed candles only, from swing points that are confirmed a few bars later, so a result never changes after the fact.
        Published studies find these patterns predict weakly. Treat the list as charts worth a look.
      </p>
    </div>
  );
}
