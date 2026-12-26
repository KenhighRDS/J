// What a signal is called in notifications: its strategy ("Gold Breakout") when its channel has a name of its own,
// otherwise its symbol ("USDJPY"). Two strategies on the same symbol are never named by the symbol alone.

export interface Named { base_symbol: string; strategy?: string | null; direction: string }

/** The name to show: the strategy, else the symbol. */
export const nameOf = (s: Pick<Named, "base_symbol" | "strategy">): string => s.strategy || s.base_symbol;

/** A follow-up title with the strategy in front ("Gold Breakout BUY: trail SL to 3612.40"). Titles that already
 *  start with the name, and signals without a strategy, are left as they are. */
export function namedTitle(s: Named, title: string): string {
  if (!s.strategy || title.startsWith(s.strategy)) return title;
  return `${s.strategy} ${s.direction.toUpperCase()}: ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
}
