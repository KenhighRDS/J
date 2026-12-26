// How the scanner's results are listed: grouped by symbol, one row per breakout, filtered by state. Pure data.
import type { Pattern } from "./types.ts";

export type ListedHit = { symbol: string; pattern: Pattern; closedBars: number };
export type ScanFilter = "all" | "forming" | "broke";
/** One row: a shape, or several of one symbol that broke out on the same candle the same way (one move seen two ways). */
export type ScanRow<H> = { hits: H[]; age: number };
export type ScanGroup<H> = { symbol: string; rows: ScanRow<H>[]; age: number };

/** Closed bars since the shape's latest event: its breakout, or the bar it became known on. 0 = the last closed bar. */
export const ageOf = (h: ListedHit) => h.closedBars - 1 - Math.max(h.pattern.knownAt, h.pattern.confirmedAt ?? 0);

const passes = (h: ListedHit, f: ScanFilter) => f === "all" || (f === "forming") === (h.pattern.state === "forming");

/** How many shapes each filter holds. */
export function countByState(hits: readonly ListedHit[]): Record<ScanFilter, number> {
  const forming = hits.filter((h) => h.pattern.state === "forming").length;
  return { all: hits.length, forming, broke: hits.length - forming };
}

/**
 * The shapes that pass the filter, by symbol. Symbols with the most recent event come first (by name on a tie), and so
 * do rows within a symbol (in the scanner's order on a tie). Confirmed shapes of one symbol with the same breakout
 * candle and direction share a row, in the scanner's order.
 */
export function groupHits<H extends ListedHit>(hits: readonly H[], filter: ScanFilter): ScanGroup<H>[] {
  const groups = new Map<string, { rows: ScanRow<H>[]; byBreak: Map<string, ScanRow<H>> }>();
  for (const h of hits) {
    if (!passes(h, filter)) continue;
    const g = groups.get(h.symbol) ?? { rows: [] as ScanRow<H>[], byBreak: new Map<string, ScanRow<H>>() };
    groups.set(h.symbol, g);
    const p = h.pattern, key = p.state === "confirmed" ? `${p.confirmedAt}|${p.breakout}` : null;
    const same = key ? g.byBreak.get(key) : undefined;
    if (same) { same.hits.push(h); continue; }
    const row = { hits: [h], age: ageOf(h) };
    g.rows.push(row);
    if (key) g.byBreak.set(key, row);
  }
  return [...groups].map(([symbol, g]) => {
    const rows = g.rows.map((r, k) => ({ r, k })).sort((a, b) => a.r.age - b.r.age || a.k - b.k).map((x) => x.r);
    return { symbol, rows, age: rows[0].age };
  }).sort((a, b) => a.age - b.age || a.symbol.localeCompare(b.symbol));
}
