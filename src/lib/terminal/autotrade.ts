// Auto trading of a strategy in the member's MT5: the rules J_Terminal (1.14+) applies to an `auto` order, written
// once more here so they are tested and the Terminal settings can show what they mean. Keep the two in step.

export interface AutoRule { sl: number; tp: number; trail_start: number; trail_dist: number; drift: number; max_age_sec?: number }
export interface SizeInput {
  equity: number; riskPct: number; price: number; slFrac: number;
  tickSize: number; tickValue: number; volMin: number; volStep: number; volMax: number; maxLot: number;
}
export type Sized = { lots: number } | { skip: string };

const fmtPct = (p: number) => `${Math.round(p * 100) / 100}%`;

/** Lots for one trade: risk % of equity over the stop distance, rounded down to the lot step, never above the member's
 *  largest order. Skipped when even the smallest lot would risk more than twice the chosen %. */
export function autoLots(x: SizeInput): Sized {
  const dist = x.price * x.slFrac;
  if (!(x.tickSize > 0 && x.tickValue > 0 && dist > 0 && x.equity > 0)) return { skip: "MT5 has not sent this symbol's tick value yet." };
  const perLot = (dist / x.tickSize) * x.tickValue;
  const risk = (x.equity * x.riskPct) / 100;
  const step = x.volStep > 0 ? x.volStep : 0.01;
  let lots = Math.floor(risk / perLot / step + 1e-9) * step;
  if (lots < x.volMin) {
    if (x.volMin * perLot > 2 * risk) return { skip: `Account too small for ${fmtPct(x.riskPct)} risk on this trade.` };
    lots = x.volMin;
  }
  lots = Math.min(lots, x.volMax, Math.floor(x.maxLot / step + 1e-9) * step);
  if (lots < x.volMin) return { skip: "Your largest order is below the smallest lot." };
  const d = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
  return { lots: Number(lots.toFixed(d)) };
}

/** The member's price may be at most `drift` (a share of the price) from the signal's entry. */
export const driftOk = (entry: number, price: number, drift: number) => entry > 0 && Math.abs(price - entry) / entry <= drift + 1e-12;

/** Stop and target from the member's own fill. */
export function levelsFromFill(side: "buy" | "sell", fill: number, rule: Pick<AutoRule, "sl" | "tp">): { sl: number; tp: number } {
  const s = side === "buy" ? 1 : -1;
  return { sl: fill * (1 - s * rule.sl), tp: fill * (1 + s * rule.tp) };
}

/** The trailing stop after the best price so far: null until the trade is `trail_start` of the entry ahead, then
 *  `trail_dist` of the entry behind the best price, only ever tighter than `current`. */
export function trailStop(side: "buy" | "sell", entry: number, best: number, current: number | null, rule: Pick<AutoRule, "trail_start" | "trail_dist">): number | null {
  const s = side === "buy" ? 1 : -1;
  if (s * (best - entry) < entry * rule.trail_start - 1e-9) return null;
  const next = best - s * entry * rule.trail_dist;
  if (current != null && current > 0 && s * (next - current) <= 0) return null;
  return next;
}

/** Smallest account at which a strategy's trade is sized exactly at `riskPct` with the smallest lot, and the smallest
 *  the EA still trades (where the smallest lot risks up to twice that). */
export function minAccount(price: number, slFrac: number, tickSize: number, tickValue: number, volMin: number, riskPct: number): { exact: number; trades: number } | null {
  if (!(price > 0 && tickSize > 0 && tickValue > 0 && volMin > 0 && riskPct > 0)) return null;
  const loss = volMin * ((price * slFrac) / tickSize) * tickValue;
  const exact = loss / (riskPct / 100);
  return { exact, trades: exact / 2 };
}

/** The member's gold symbol as J last heard it from their MT5 (for the smallest account at today's price). */
export interface AutoSymbol { symbol: string; digits: number | null; point: number | null; tick_size: number | null; tick_value: number | null; vol_min: number | null; vol_step: number | null; bid: number | null; ask: number | null }
export interface AutoStrategy {
  key: string; label: string; tag: string | null; rule: AutoRule;
  /** why it cannot be turned on, or null when it can */
  blocker: string | null; enabled: boolean; risk_pct: number; symbol: AutoSymbol | null;
}
export interface AutotradeState { paused: boolean; strategies: AutoStrategy[] }
export const RISK_CHOICES = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;

const pipsText = (v: number) => (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
const pctText = (v: number) => `${+(v * 100).toFixed(2)}%`;

/** The strategy's rule in pips at today's price, for the settings page. */
export function ruleNote(rule: AutoRule, price: number, pip: number): string {
  if (!(price > 0 && pip > 0)) return `Stop ${pctText(rule.sl)} from the entry, target ${pctText(rule.tp)}. The stop trails from ${pctText(rule.trail_start)} in profit, ${pctText(rule.trail_dist)} behind the best price. Skipped when the price has moved more than ${pctText(rule.drift)} from the signal.`;
  const p = (f: number) => pipsText((price * f) / pip);
  return `Stop ${p(rule.sl)} pips from the entry, target ${p(rule.tp)} pips. The stop trails from +${p(rule.trail_start)} pips, ${p(rule.trail_dist)} pips behind the best price. Skipped when the price has moved more than ${p(rule.drift)} pips from the signal.`;
}

/** What account the chosen risk needs at today's price: from `full` the smallest lot fits the %, from `half` it still
 *  trades at up to twice the %, below that every trade is skipped. Null without a price or tick value from MT5. */
export function accountNeed(s: AutoSymbol | null, rule: Pick<AutoRule, "sl">, riskPct: number): { full: number; half: number; lot: number } | null {
  if (!s) return null;
  const price = s.ask ?? s.bid ?? 0, m = minAccount(price, rule.sl, s.tick_size ?? 0, s.tick_value ?? 0, s.vol_min ?? 0, riskPct);
  if (!m) return null;
  const round = (v: number) => Math.ceil(v / 10) * 10;
  return { full: round(m.exact), half: round(m.trades), lot: s.vol_min! };
}

/** Auto trades by MT5 position ticket, as `terminal_auto_tickets` returns them. */
export type AutoTickets = Record<string, { label: string; tag: string | null }>;

/** The strategy tag of an auto trade ("Gold Breakout, auto"), or null for any other trade. The page's own recent
 *  commands count too, so a trade opened a moment ago is named before the list is fetched again. */
export function autoTagOf(ticket: number | null | undefined, known: AutoTickets, recent: { kind: string; status: string; ticket: number | null; auto?: { label?: string; channel?: string } | null }[] = []): { key: string; name: string; tag: "amber" | "teal" | null } | null {
  if (ticket == null) return null;
  const hit = known[String(ticket)];
  const cmd = hit ? null : recent.find((c) => c.kind === "auto" && c.status === "done" && c.ticket === ticket);
  const label = hit?.label ?? cmd?.auto?.label;
  if (!label) return null;
  const tag = hit ? hit.tag : null;
  return { key: `auto:${ticket}`, name: `${label}, auto`, tag: tag === "amber" || tag === "teal" ? tag : null };
}
