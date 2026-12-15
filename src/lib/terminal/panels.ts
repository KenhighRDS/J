// The panels under the charts (trades, orders, history, alerts, scanner, settings) can live in a window of their
// own. The two windows of one browser talk here: the main page learns that the panels are open elsewhere and
// stops showing them, and a pick made in the panels window still moves the chart on the main page.
export const PANELS_CHANNEL = "jt-panels";

export type PanelMsg =
  | { t: "ping" }                                   // main page: is a panels window open?
  | { t: "here" }                                   // panels window: yes (said when it opens, and to every ping)
  | { t: "bye" }                                    // panels window: closing
  | { t: "pick"; symbol: string }                   // panels window: show this symbol
  | { t: "hit"; hit: unknown }                      // panels window: show this found shape
  | { t: "trade"; trade: unknown }                  // panels window: show this closed trade
  | { t: "marks"; on: boolean }                     // panels window: closed trades on the chart, yes or no
  | { t: "tab"; tab: string; seed?: { symbol: string; price: number } };   // main page: open this panel

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** A found shape as another window handed it over (in a message, or in the address of a new chart window), or null
 *  when a part the chart would draw from is missing. */
export function readHit(h: unknown): Record<string, unknown> | null {
  const p = isObj(h) ? h.pattern : null;
  if (!isObj(h) || typeof h.symbol !== "string" || typeof h.tf !== "string" || !isObj(p) || typeof p.kind !== "string" || !Array.isArray(p.points) || !Array.isArray(p.lines)) return null;
  if (!p.points.every((q) => isObj(q) && isNum(q.t) && isNum(q.p))) return null;
  if (!p.lines.every((l) => isObj(l) && [l.from, l.to].every((q) => isObj(q) && isNum(q.t) && isNum(q.p)))) return null;
  return h;
}

/** A message as another window sent it, or null when it is not one of ours or is missing a part the page would use. */
export function readPanelMsg(x: unknown): PanelMsg | null {
  if (!isObj(x)) return null;
  switch (x.t) {
    case "ping": case "here": case "bye": return { t: x.t };
    case "pick": return typeof x.symbol === "string" && x.symbol ? { t: "pick", symbol: x.symbol } : null;
    case "marks": return typeof x.on === "boolean" ? { t: "marks", on: x.on } : null;
    case "hit": { const h = readHit(x.hit); return h ? { t: "hit", hit: h } : null; }
    case "trade": {
      const tr = x.trade;
      if (!isObj(tr) || typeof tr.symbol !== "string" || !isNum(tr.deal) || !isNum(tr.closed_at)) return null;
      return { t: "trade", trade: tr };
    }
    case "tab": {
      if (typeof x.tab !== "string") return null;
      const s = x.seed;
      return isObj(s) && typeof s.symbol === "string" && isNum(s.price) ? { t: "tab", tab: x.tab, seed: { symbol: s.symbol, price: s.price } } : { t: "tab", tab: x.tab };
    }
    default: return null;
  }
}
