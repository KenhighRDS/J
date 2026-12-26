// What the pattern scanner tells members, as plain data. Shared by the edge function and its tests.
import type { Pattern, PatternKind } from "./types.ts";

export const PATTERN_LABEL: Record<PatternKind, string> = {
  head_shoulders: "head and shoulders", inverse_head_shoulders: "inverse head and shoulders",
  ascending_triangle: "ascending triangle", descending_triangle: "descending triangle", rectangle: "rectangle",
  double_top: "double top", double_bottom: "double bottom", bull_flag: "bull flag", bear_flag: "bear flag",
};
/** Timeframes pattern alerts run on. Below fifteen minutes a scan every five minutes would always be late. */
export const ALERT_TFS = ["M15", "M30", "H1", "H4", "D1", "W1"] as const;

export type Found = { key: string; symbol: string; tf: string; title: string; body: string };

/**
 * The shapes worth a notice right now: ones that became known, or broke out, on the last `recent` closed candles.
 * `closed` is the number of closed candles that were scanned. The key names one event of one shape, so a shape is
 * told when it forms and once more when it breaks, never twice for the same thing.
 */
export function newsFrom(symbol: string, tf: string, patterns: readonly Pattern[], closed: number, recent = 3): Found[] {
  const out: Found[] = [];
  for (const p of patterns) {
    const at = p.state === "confirmed" ? Math.max(p.confirmedAt ?? p.knownAt, p.knownAt) : p.knownAt;
    if (closed - 1 - at >= recent) continue;
    const first = p.points[0]?.t ?? p.startIndex;
    const event = p.state === "confirmed" ? `broke ${p.breakout === "up" ? "up" : "down"}` : "forming";
    out.push({
      key: `${symbol}|${tf}|${p.kind}|${event}|${first}`, symbol, tf,
      title: `${symbol} ${tf}: ${PATTERN_LABEL[p.kind]}`,
      body: p.state === "confirmed" ? `Broke ${p.breakout === "up" ? "up" : "down"} on a closed candle. ${p.heightAtr.toFixed(1)} ATR tall.` : `Forming, ${p.heightAtr.toFixed(1)} ATR tall. Not broken yet.`,
    });
  }
  return out;
}

/** Where a notice's push opens: an auto trade's result in the Terminal (its Activity), anything else in Alerts. */
export const noticeRoute = (kind: string): string => (kind === "auto" ? "/terminal" : "/alerts");
