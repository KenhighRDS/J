// Strategies that share a symbol (Gold Breakout and Gold Retrace both trade XAUUSD) are always told apart by name and
// by a coloured tag; the colour is never the only cue, the name is written out.
import type { Signal } from "./types";

export type TagColour = "amber" | "teal";
/** Tag colours, readable on the black app background (contrast above 9:1 for the text). */
export const TAG_HEX: Record<TagColour, string> = { amber: "#e8c468", teal: "#4cc9c0" };
/** The tag of each channel that has one (mirrors signal_channels.tag). */
const TAG_OF: Record<string, TagColour> = { gold: "amber", gold_breakout: "teal" };

export interface Strategy { key: string; name: string; tag: TagColour | null }

/** The strategy of a signal, or null when it is named by its symbol alone (USDJPY). */
export function strategyOf(s: Pick<Signal, "channel_key" | "strategy">): Strategy | null {
  if (!s.strategy) return null;
  const key = s.channel_key ?? s.strategy;
  return { key, name: s.strategy, tag: TAG_OF[key] ?? null };
}

/** What a list filter groups by: the strategy, else the symbol. */
export const groupOf = (s: Pick<Signal, "channel_key" | "strategy" | "base_symbol">): { key: string; name: string } =>
  s.strategy ? { key: s.channel_key ?? s.strategy, name: s.strategy } : { key: `sym:${s.base_symbol}`, name: s.base_symbol };

/** Results counted per strategy (or symbol) in pips: closed, non-test signals only, never two gold strategies added. */
export function resultsByStrategy(list: Pick<Signal, "channel_key" | "strategy" | "base_symbol" | "status" | "result_pips" | "is_test">[]): { key: string; name: string; pips: number; trades: number }[] {
  const out = new Map<string, { key: string; name: string; pips: number; trades: number }>();
  for (const s of list) {
    if (s.is_test || s.status !== "closed" || s.result_pips == null) continue;
    const g = groupOf(s);
    const row = out.get(g.key) ?? { ...g, pips: 0, trades: 0 };
    row.pips = Math.round((row.pips + Number(s.result_pips)) * 10) / 10; row.trades += 1;
    out.set(g.key, row);
  }
  return [...out.values()].sort((a, b) => b.trades - a.trades || a.name.localeCompare(b.name));
}

/** The filter a member picked on this device ("all" or a group key). */
export const FILTER_KEY = "j.signals.filter";
export function loadFilter(): string { try { return localStorage.getItem(FILTER_KEY) ?? "all"; } catch { return "all"; } }
export function saveFilter(v: string): void { try { localStorage.setItem(FILTER_KEY, v); } catch { /* private mode */ } }

/** The Gold Breakout trailing rule of one trade, in pips: starts once the trade is `start`% ahead, then follows
 *  `dist`% of the entry behind the best price. */
export function trailNote(entry: number, pipSize: number, start = 0.005, dist = 0.001): { startPips: number; behindPips: number } {
  const r = (x: number) => Math.round((x / pipSize) * 10) / 10;
  return { startPips: r(entry * start), behindPips: r(entry * dist) };
}

/** The admin call that sends an EA source's signals to a channel; "" means back to each signal's own symbol channel. */
export const sourceChannelArgs = (id: string, choice: string): { p_id: string; p_channel: string | null } => ({ p_id: id, p_channel: choice === "" ? null : choice });

/** The one-time note telling gold members that "Gold" is now "Gold Retrace": due once per device, for members who have it. */
export const RENAME_NOTE_KEY = "j.note.goldRetrace";
export function renameNoteDue(channels: string[] | null | undefined, store: Pick<Storage, "getItem"> | null): boolean {
  if (!channels?.includes("gold")) return false;
  try { return store?.getItem(RENAME_NOTE_KEY) == null; } catch { return false; }
}
export function markRenameNoteSeen(store: Pick<Storage, "setItem"> | null): void { try { store?.setItem(RENAME_NOTE_KEY, "1"); } catch { /* private mode */ } }
