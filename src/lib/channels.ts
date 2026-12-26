// Pure rules about a member's signals ("channels"): what counts as forex, and where the app lands.
/** Channels that are not a forex symbol. Every other channel is one (usdjpy, gold, and symbols added later). */
const NOT_FOREX = ["wann", "stocks", "crypto", "terminal", "alerts", "kntrade", "autotrade"];
export const hasForex = (channels: string[]) => channels.some((c) => !NOT_FOREX.includes(c));
/** Where a member lands: the first thing they actually have. */
export function homeFor(channels: string[], web = false): string {
  if (hasForex(channels)) return "/";
  return channels.includes("wann") ? "/wann" : channels.includes("stocks") ? "/stocks" : channels.includes("crypto") ? "/crypto"
    : web && channels.includes("terminal") ? "/terminal" : channels.includes("alerts") ? "/alerts" : "/settings";   // the terminal exists on the web only
}
/** What the app knows after asking the server. A request that failed never changes the menu: a bad connection must not
 *  take the Signals button away. */
export const afterLoad = (known: string[] | null, data: unknown, failed: boolean): string[] | null => (failed ? known : ((data ?? []) as string[]));

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
/** What the admin reads under a member's switch: when it runs out, or that it has. Null: nothing to say (off, or never ends). */
export function accessLine(on: boolean, until: string | null, expired: boolean, now = Date.now()): string | null {
  if (!until) return null;
  if (expired) return `Ran out on ${day(until)}`;
  if (!on) return null;
  const days = Math.ceil((Date.parse(until) - now) / 86_400_000);
  return `Until ${day(until)}, ${days <= 1 ? "last day" : `${days} days left`}`;
}
