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

interface RpcClient { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> }

/** Queue auto trades for a stored signal (the database picks eligible members of its strategy and does nothing for
 *  a strategy without an auto rule). Test signals never trade. A failure is logged and never blocks the signal. */
export async function queueAutoTrades(sb: RpcClient, signalId: string, isTest: boolean): Promise<number> {
  if (isTest) return 0;
  const { data, error } = await sb.rpc("autotrade_queue", { p_signal: signalId });
  if (error) { console.error("autotrade_queue", signalId, error.message); return 0; }
  return Number(data) || 0;
}
