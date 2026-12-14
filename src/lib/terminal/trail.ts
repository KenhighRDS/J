// The EA's ATR trailing stop as a pure function.
// Mirrors XAU_RetraceEA v3.2 `ApplyAtrTrail` + `NormalizePrice` line for line (the retry timer,
// the order send and the Telegram message are the EA's business and are not part of the rule).

import type { TrailInput, TrailRule } from "./types.ts";

/** The EA's defaults on gold: AtrMultiplier 2, TrailStartAtr 1, TrailStepAtr 0.25. */
export const XAU_RULE: TrailRule = { atrMult: 2, startAtr: 1, stepAtr: 0.25 };

/** Decimals needed to print a tick size (0.01 -> 2, 0.25 -> 2, 1e-7 -> 7, 5 -> 0). */
function decimalsOf(tick: number): number {
  const [mantissa, exponent] = tick.toString().toLowerCase().split("e");
  const fraction = (mantissa.split(".")[1] ?? "").length;
  return Math.min(100, Math.max(0, fraction - (exponent ? Number(exponent) : 0)));
}

/** EA `NormalizePrice`: round to the nearest tick, then drop the floating-point dust. */
function roundToTick(price: number, tick: number): number {
  return Number((Math.round(price / tick) * tick).toFixed(decimalsOf(tick)));
}

/**
 * The stop the EA would set now, or null when the stop must not move.
 *
 *   trailDist = max(atr x atrMult, minDist + tick)
 *   startDist = atr x startAtr
 *   step      = max(atr x stepAtr, tick)
 *   buy:  null while price - open < startDist; candidate = round(price - trailDist);
 *         null when there is a stop and candidate < stop + step (only tighten, by a full step)
 *   sell: mirrored
 *
 * Returns null for atr <= 0, as the EA does. Also returns null for a tick size <= 0, an unknown
 * side, or any input that is not a finite number: the EA reads those from the broker and cannot
 * meet them, and a stop is never invented from bad data.
 */
export function trailStop(input: TrailInput, rule: TrailRule): number | null {
  const { side, open, price, atr, minDist, tick } = input;
  const numbers = [open, price, atr, minDist, tick, rule.atrMult, rule.startAtr, rule.stepAtr];
  if (!numbers.every(Number.isFinite)) return null;
  if (atr <= 0 || tick <= 0) return null;
  const currentSl = input.sl ?? 0;
  if (!Number.isFinite(currentSl)) return null;

  const trailDist = Math.max(atr * rule.atrMult, minDist + tick);
  const startDist = atr * rule.startAtr;
  const step = Math.max(atr * rule.stepAtr, tick);

  if (side === "buy") {
    if (price - open < startDist) return null; // not enough profit yet
    const newSl = roundToTick(price - trailDist, tick);
    if (currentSl > 0 && newSl < currentSl + step) return null; // only tighten, and only by a full step
    return newSl;
  }
  if (side !== "sell") return null;
  if (open - price < startDist) return null;
  const newSl = roundToTick(price + trailDist, tick);
  if (currentSl > 0 && newSl > currentSl - step) return null;
  return newSl;
}
