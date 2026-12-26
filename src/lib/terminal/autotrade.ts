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
