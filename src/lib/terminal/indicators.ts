// The source lives with the edge functions so the alert scanner and the page run the same code.
export * from "../../../supabase/functions/_shared/terminal/indicators.ts";

/** The trend lines a chart starts with: short, medium and long. Measured on 2016-2026 minute data (tjr/jstack), price
 *  bounces off no EMA more often than off a line beside it, so these are for reading the trend, not levels. */
export const DEFAULT_LINES = ["ema20", "ema50", "ema200"] as const;
const OLD_DEFAULT = ["ema20", "ema50"];
/** The lines to show: the saved choice, except the old untouched default, which becomes the new one. A member who
 *  chose their own lines keeps them. */
export function startLines(saved: unknown): string[] {
  if (!Array.isArray(saved)) return [...DEFAULT_LINES];
  const same = saved.length === OLD_DEFAULT.length && OLD_DEFAULT.every((k, i) => saved[i] === k);
  return same ? [...DEFAULT_LINES] : saved.filter((k): k is string => typeof k === "string");
}
