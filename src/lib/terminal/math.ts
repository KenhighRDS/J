// Pure rules of the terminal page: pips and risk, lot steps, what an order's status means, merging live bars.
import type { Bar, Pattern } from "./types.ts";
import { guessPipSize } from "../backtest.ts";

export type SymbolInfo = {
  s: string; digits: number | null; point: number | null; tick_size: number | null; tick_value: number | null; contract: number | null;
  vol_min: number | null; vol_max: number | null; vol_step: number | null; stops: number | null;
  bid: number | null; ask: number | null; qt: number | null; live: boolean;
};
export type Position = {
  ticket: number; symbol: string; side: "buy" | "sell"; volume: number; price_open: number; sl: number | null; tp: number | null;
  /** Bybit: the liquidation price */
  liq?: number | null;
  price_current: number | null; profit: number | null; swap: number | null; magic: number | null; comment: string | null; opened_at: number | null;
};
export type PendingOrder = {
  ticket: number; symbol: string; type: string; volume: number; price: number; sl: number | null; tp: number | null;
  magic: number | null; comment: string | null; placed_at: number | null;
};
/** A closed trade as MT5 reported it: prices and times, no money. Times are seconds on the broker's clock, like the candles.
 *  A position closed in parts gives one row per part (`deal` is the ticket of the closing deal). */
export type ClosedTrade = {
  deal: number; position_id: number | null; symbol: string; side: "buy" | "sell"; volume: number; price_open: number; price_close: number;
  opened_at: number | null; closed_at: number; closed_msc: number; sl: number | null; tp: number | null;
  reason: "sl" | "tp" | "stopout" | "expert" | "manual" | null; magic: number | null; comment: string | null; digits: number | null;
};
export type CommandStatus = "queued" | "sent" | "done" | "rejected" | "expired";
export type Command = {
  id: string; kind: "market" | "pending" | "modify" | "close" | "cancel" | "leverage" | "auto"; symbol: string | null; side: "buy" | "sell" | null;
  order_type: "market" | "limit" | "stop" | null; volume: number | null; price: number | null; sl: number | null; tp: number | null; ticket: number | null;
  status: CommandStatus; created_at: string; expires_at: string; sent_at: string | null; done_at: string | null;
  retcode: number | null; message: string | null; fill_price: number | null; fill_volume: number | null;
  /** An auto trade of a strategy: its label and rule (shares of the price), from J's queue. */
  auto?: { label?: string; risk?: number; sl?: number; tp?: number; trail_start?: number; trail_dist?: number } | null;
};

/** "Gold Breakout, auto" for an auto trade's command, else null. */
export const autoLabel = (c: Pick<Command, "kind" | "auto">): string | null => (c.kind === "auto" ? `${c.auto?.label ?? "Strategy"}, auto` : null);

/** Money moved by a price distance, for a lot size: distance / tick size x tick value x lots. Null when MT5 has not sent the specs. */
export function moneyFor(sym: Pick<SymbolInfo, "tick_size" | "tick_value"> | undefined, distance: number, lots: number): number | null {
  if (!sym || !sym.tick_size || !sym.tick_value || !(lots > 0) || !Number.isFinite(distance)) return null;
  return (Math.abs(distance) / sym.tick_size) * sym.tick_value * lots;
}

/** MetaTrader keeps "name=value" of an EA input to 255 characters; with the input's name that leaves 247 for the value. */
export const LINK_CODE_MAX = 240;
/**
 * What the EA needs, as one line to paste: where J is, a public API key, and the member's link key. Of the API keys
 * given, the shortest is used: with the long (JWT) one the code is about 300 characters and MT5 cuts its end off.
 */
export function linkCode(url: string, apiKeys: readonly string[], key: string): string {
  const api = apiKeys.filter(Boolean).sort((a, b) => a.length - b.length)[0] ?? "";
  return `${url}|${api}|${key}`;
}

/**
 * A price distance in pips, signed like the distance, to one decimal. The pip is the one J's signals use: 0.0001 on
 * most pairs, 0.01 on yen pairs, 0.10 on gold, one point on indices. Null until MT5 has sent the symbol.
 */
export function pipsFor(sym: Pick<SymbolInfo, "s" | "digits"> | undefined, distance: number | null | undefined): number | null {
  if (!sym || distance == null || !Number.isFinite(distance)) return null;
  const pip = guessPipSize(sym.s, sym.digits ?? 5);
  return pip > 0 ? Math.round((distance / pip) * 10) / 10 : null;
}

/** Reward divided by risk, from entry, stop and target. Null without both levels or when the stop is not a loss. */
export function rMultiple(side: "buy" | "sell", entry: number, sl: number | null, tp: number | null): number | null {
  if (sl == null || tp == null) return null;
  const risk = side === "buy" ? entry - sl : sl - entry, reward = side === "buy" ? tp - entry : entry - tp;
  return risk > 0 && reward > 0 ? reward / risk : null;
}

const decimals = (step: number) => { const s = String(step); const i = s.indexOf("."); return i < 0 ? 0 : s.length - i - 1; };

/** A lot size moved to the broker's grid and limits, without float dust (0.1 + 0.2 stays 0.3). */
export function snapLots(value: number, sym: Pick<SymbolInfo, "vol_min" | "vol_max" | "vol_step"> | undefined, maxLot?: number | null): number {
  const min = sym?.vol_min ?? 0.01, step = sym?.vol_step || 0.01, cap = Math.min(sym?.vol_max ?? Infinity, maxLot ?? Infinity);
  if (!Number.isFinite(value)) return min;
  const steps = Math.round((Math.min(Math.max(value, min), cap) - min) / step);
  let v = min + steps * step;
  if (v > cap + 1e-9) v -= step;
  return Number(Math.max(v, min).toFixed(Math.max(decimals(step), decimals(min))));
}

/** A price on the symbol's tick grid. */
export function snapPrice(value: number, sym: Pick<SymbolInfo, "tick_size" | "digits"> | undefined): number {
  const tick = sym?.tick_size || 0, digits = sym?.digits ?? 5;
  const v = tick > 0 ? Math.round(value / tick) * tick : value;
  return Number(v.toFixed(digits));
}

/** Why an entry cannot be sent, in the trader's words, or null when it can. Mirrors the checks the server makes again. */
export function entryProblem(a: {
  side: "buy" | "sell"; type: "market" | "limit" | "stop"; lots: number; price: number | null; sl: number | null; tp: number | null;
  sym: SymbolInfo | undefined; maxLot: number | null;
  /** Bybit: sizes are coins and the limit is the order value in USDT */
  maxValue?: number | null;
}): string | null {
  const { sym } = a, coins = a.maxValue != null;
  if (!sym || sym.vol_min == null) return `Waiting for ${coins ? "J_Bybit" : "MT5"} to send this symbol.`;
  if (!sym.live || sym.bid == null || sym.ask == null) return "No live price.";
  if (!(a.lots > 0)) return coins ? "Enter a size." : "Enter a lot size.";
  if (a.maxLot != null && a.lots > a.maxLot) return `Above your limit of ${a.maxLot} lots.`;
  if (a.lots < sym.vol_min || (sym.vol_max != null && a.lots > sym.vol_max)) return coins ? `Bybit takes ${sym.vol_min} to ${sym.vol_max} on ${sym.s}.` : `The broker takes ${sym.vol_min} to ${sym.vol_max} lots.`;
  let ref = a.side === "buy" ? sym.ask : sym.bid;
  if (coins && a.lots * (a.type === "market" ? ref : a.price ?? ref) > a.maxValue! + 1e-9) return `Above your limit of ${a.maxValue} USDT per order.`;
  if (a.type !== "market") {
    if (a.price == null || !(a.price > 0)) return "Enter a price.";
    const wrong = a.type === "limit" ? (a.side === "buy" ? a.price >= sym.ask : a.price <= sym.bid) : (a.side === "buy" ? a.price <= sym.ask : a.price >= sym.bid);
    if (wrong) return a.type === "limit" ? `A ${a.side} limit waits ${a.side === "buy" ? "below" : "above"} the market.` : `A ${a.side} stop waits ${a.side === "buy" ? "above" : "below"} the market.`;
    ref = a.price;
  }
  if (a.sl != null && (a.side === "buy" ? a.sl >= ref : a.sl <= ref)) return `The stop must be ${a.side === "buy" ? "below" : "above"} the entry.`;
  if (a.tp != null && (a.side === "buy" ? a.tp <= ref : a.tp >= ref)) return `The target must be ${a.side === "buy" ? "above" : "below"} the entry.`;
  return null;
}

/**
 * The lot size that loses `pct` percent of `balance` if the stop is hit. Rounded DOWN to the broker's lot step, so the
 * real risk is never above what was asked. `lots` is null when it cannot be worked out; `why` then says what is missing.
 */
export function lotsForRisk(a: { balance: number | null | undefined; pct: number; entry: number | null; sl: number | null; sym: SymbolInfo | undefined; maxLot?: number | null }):
  { lots: number | null; risk: number | null; why: string | null } {
  const none = (why: string) => ({ lots: null, risk: null, why });
  const { sym } = a;
  if (!sym || sym.vol_min == null || !sym.tick_size || !sym.tick_value) return none("Waiting for MT5 to send this symbol.");
  if (a.balance == null || !(a.balance > 0)) return none("MT5 has not sent the account balance.");
  if (!(a.pct > 0)) return none("Enter the risk in percent.");
  if (a.pct > 10) return none("More than 10% on one trade is not offered here.");
  if (a.sl == null) return none("Set a stop: the lot size comes from the distance to it.");
  if (a.entry == null) return none("Enter a price.");
  const perLot = moneyFor(sym, a.entry - a.sl, 1);
  if (perLot == null || !(perLot > 0)) return none("The stop is at the entry.");
  const want = (a.balance * a.pct) / 100, step = sym.vol_step || sym.vol_min, dec = Math.max(decimals(step), decimals(sym.vol_min));
  const lots = Number((Math.floor(want / perLot / step + 1e-9) * step).toFixed(dec));
  if (lots < sym.vol_min) return none(`Too small: the smallest lot (${sym.vol_min}) already risks ${(((perLot * sym.vol_min) / a.balance) * 100).toFixed(2)}% of the balance.`);
  if (a.maxLot != null && lots > a.maxLot) return none(`That needs ${lots} lots, above your limit of ${a.maxLot}. Raise the limit in Settings or lower the risk.`);
  if (sym.vol_max != null && lots > sym.vol_max) return none(`That needs ${lots} lots, more than the broker takes (${sym.vol_max}).`);
  return { lots, risk: Number((perLot * lots).toFixed(2)), why: null };
}

const FX = ["USD", "EUR", "GBP", "JPY", "CHF", "AUD", "NZD", "CAD"];
const FX_ORDER = ["EUR", "GBP", "AUD", "NZD", "USD", "CAD", "CHF", "JPY"];   // the usual base/quote order: EURUSD, not USDEUR
/** The 28 pairs of the eight major currencies, majors first. */
export const FX_PAIRS: string[] = (() => {
  const out: string[] = [];
  for (let i = 0; i < FX_ORDER.length; i++) for (let j = i + 1; j < FX_ORDER.length; j++) out.push(FX_ORDER[i] + FX_ORDER[j]);
  const major = (p: string) => (p.includes("USD") ? 0 : 1);
  return out.filter((p) => FX.includes(p.slice(0, 3)) && FX.includes(p.slice(3))).sort((a, b) => major(a) - major(b));
})();
const METALS = [["XAUUSD", "GOLD"], ["XAGUSD", "SILVER"]];
const OILS = [["XTIUSD", "USOIL", "WTI", "USOUSD", "CRUDEOIL", "SPOTCRUDE", "USCRUDE", "CL-OIL", "OILUSD"], ["XBRUSD", "UKOIL", "BRENT", "UKOUSD", "SPOTBRENT", "UKBRENT"]];

/**
 * Picks the FX pairs, gold, silver and oil out of a broker's symbol list. Brokers add their own endings ("EURUSD.s",
 * "XAUUSDm") and often list several variants of one pair; the ending most of the pairs share is taken as this
 * account's, so the list does not fill up with twins.
 */
export function presetSymbols(all: readonly string[]): string[] {
  return pickSymbols(all, [...FX_PAIRS.map((p) => [p]), ...METALS, ...OILS]);
}

/**
 * The focus list: the few markets worth watching every day. Measured on Dukascopy minute data, Dec 2025 to Nov 2026
 * (`tjr/jstack/watch_rank.py`, `watch_corr.py`): each moves well over 100 spreads on a normal day, its spread rarely blows out in the London and
 * New York hours, and it trades in deep, central markets. Near-copies were dropped (US500 moves with NAS100 at 0.93
 * and gives less move per spread; GBPUSD with EURUSD at 0.84). Silver, oil, AUD, CAD and crypto pay 20 to 80 spreads
 * a day and are left out. Each entry lists the names brokers use for it.
 */
export const FOCUS: { name: string; names: string[] }[] = [
  { name: "Gold", names: ["XAUUSD", "GOLD"] },
  { name: "EURUSD", names: ["EURUSD"] },
  { name: "USDJPY", names: ["USDJPY"] },
  { name: "Nasdaq 100", names: ["NAS100", "USTEC", "US100", "NDX100", "USTECH", "NAS100USD", "NASDAQ100", "NQ100"] },
  { name: "Dow 30", names: ["US30", "DJ30", "WS30", "USA30", "DOW30", "US30USD", "DJI30"] },
  { name: "DAX 40", names: ["GER40", "DE40", "DAX40", "GER30", "DE30", "GERMANY40", "GER40EUR", "DAX"] },
];

/** The focus list under this broker's names; what the broker does not have is left out. */
export const focusSymbols = (all: readonly string[]): string[] => pickSymbols(all, FOCUS.map((f) => f.names));

/** One symbol per group of names, in the group's order, with the ending most of this broker's FX pairs share. */
function pickSymbols(all: readonly string[], groups: string[][]): string[] {
  const upper = all.map((s) => ({ s, u: s.toUpperCase() }));
  const variants = (base: string) => upper.filter((x) => x.u.startsWith(base) && x.u.length - base.length <= 6 && !/^[A-Z]{3}$/.test(x.u.slice(base.length)) ).map((x) => ({ s: x.s, tail: x.s.slice(base.length) }));
  const votes = new Map<string, number>();
  for (const p of FX_PAIRS) for (const v of variants(p)) votes.set(v.tail, (votes.get(v.tail) ?? 0) + 1);
  const tail = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] ?? "";
  const best = (names: string[]) => {
    for (const n of names) { const v = variants(n); const hit = v.find((x) => x.tail === tail); if (hit) return hit.s; }
    for (const n of names) { const v = variants(n).sort((a, b) => a.tail.length - b.tail.length)[0]; if (v) return v.s; }
    return null;
  };
  const out: string[] = [];
  for (const group of groups) { const s = best(group); if (s && !out.includes(s)) out.push(s); }
  return out;
}

/**
 * Why MT5 would refuse a stop or target, or null. `ref` is the price the levels sit around: for an open trade the
 * price it would close at now (bid for a buy, ask for a sell), for a waiting order its own price. Unknown price: no
 * opinion, MT5 decides.
 */
export function levelProblem(side: "buy" | "sell", ref: number | null | undefined, sl: number | null, tp: number | null): string | null {
  if (ref == null || !(ref > 0)) return null;
  if (sl != null && (side === "buy" ? sl >= ref : sl <= ref)) return `The stop must be ${side === "buy" ? "below" : "above"} the price.`;
  if (tp != null && (side === "buy" ? tp <= ref : tp >= ref)) return `The target must be ${side === "buy" ? "above" : "below"} the price.`;
  return null;
}

export type StatusView = { step: 0 | 1 | 2; tone: "wait" | "ok" | "bad"; label: string; detail: string };

/** What a command's status means on screen. step: 0 waiting for MT5 (or J_Bybit), 1 at MT5, 2 answered.
 *  On Bybit a trade is named by its symbol: its ticket is only J's number for it. */
export function statusView(c: Command, digits = 5, venue: "MT5" | "Bybit" = "MT5", pip = 0): StatusView {
  if (c.kind === "auto") return autoView(c, digits, pip);
  const ref = venue === "Bybit" && c.symbol ? c.symbol : `#${c.ticket}`, ea = venue === "Bybit" ? "J_Bybit" : "MT5";
  const what = c.kind === "market" || c.kind === "pending" ? `${c.side === "buy" ? "Buy" : "Sell"} ${c.volume ?? ""} ${c.symbol ?? ""}`.trim()
    : c.kind === "leverage" ? `Leverage ${c.volume ?? ""}x ${c.symbol ?? ""}`.trim()
    : c.kind === "modify" ? `Change ${ref}` : c.kind === "close" ? `Close ${ref}${c.volume ? ` (${c.volume})` : ""}` : `Cancel ${ref}`;
  if (c.status === "queued") return { step: 0, tone: "wait", label: `Waiting for ${ea}`, detail: what };
  if (c.status === "sent") return { step: 1, tone: "wait", label: `Sent to ${venue}`, detail: what };
  if (c.status === "expired") return { step: 2, tone: "bad", label: "No result", detail: c.message ?? `${ea} did not answer.` };
  if (c.status === "rejected") return { step: 2, tone: "bad", label: "Rejected", detail: c.message ?? `${venue === "Bybit" ? "Bybit" : "The broker"} refused it.` };
  const took = c.done_at ? Math.max(0, (Date.parse(c.done_at) - Date.parse(c.created_at)) / 1000) : null;
  const time = took == null ? "" : ` in ${took < 10 ? took.toFixed(1) : Math.round(took)} s`;
  const tk = venue === "Bybit" || !c.ticket ? "" : `, ticket #${c.ticket}`;
  if (c.kind === "market") return { step: 2, tone: "ok", label: "Filled", detail: `${what} at ${c.fill_price != null ? c.fill_price.toFixed(digits) : "market"}${tk}${time}` };
  if (c.kind === "pending") return { step: 2, tone: "ok", label: "Order placed", detail: `${what} ${c.order_type} at ${c.price?.toFixed(digits) ?? ""}${tk}${time}` };
  if (c.kind === "close") return { step: 2, tone: "ok", label: "Closed", detail: `${ref}${c.fill_volume ? ` ${c.fill_volume}${venue === "Bybit" ? "" : " lots"}` : ""}${c.fill_price != null ? ` at ${c.fill_price.toFixed(digits)}` : ""}${time}` };
  if (c.kind === "cancel") return { step: 2, tone: "ok", label: "Cancelled", detail: `Order ${ref}${time}` };
  if (c.kind === "leverage") return { step: 2, tone: "ok", label: "Leverage set", detail: `${what}${time}` };
  return { step: 2, tone: "ok", label: "Changed", detail: `${ref}${c.sl != null ? ` stop ${c.sl.toFixed(digits)}` : ""}${c.tp != null ? ` target ${c.tp.toFixed(digits)}` : ""}${time}` };
}

/** An auto trade in Activity: waiting, opened (with its stop and trailing in pips) or skipped and why. */
function autoView(c: Command, digits: number, pip: number): StatusView {
  const what = `${autoLabel(c)}: ${c.side === "buy" ? "Buy" : "Sell"} ${c.symbol ?? ""}`.trim();
  if (c.status === "queued") return { step: 0, tone: "wait", label: "Waiting for MT5", detail: what };
  if (c.status === "sent") return { step: 1, tone: "wait", label: "Sent to MT5", detail: what };
  if (c.status !== "done") return { step: 2, tone: "bad", label: "Skipped", detail: `${what}. ${c.message ?? "MT5 did not open it."}` };
  const f = c.fill_price, a = c.auto ?? {};
  const pips = (share?: number) => (f != null && pip > 0 && share ? `${Math.round(((f * share) / pip) * 10) / 10}` : null);
  const stop = pips(a.sl), from = pips(a.trail_start), behind = pips(a.trail_dist);
  const rules = stop && from && behind ? `. Stop ${stop} pips away, trailing from +${from} pips, ${behind} behind` : "";
  return { step: 2, tone: "ok", label: "Opened", detail: `${what} ${c.fill_volume ?? ""} at ${f != null ? f.toFixed(digits) : "market"}${c.ticket ? `, ticket #${c.ticket}` : ""}${rules}` };
}

export const isBusy = (c: Command) => c.status === "queued" || c.status === "sent";

/** Rows [t,o,h,l,c,v] from the server as bars. */
export const toBars = (rows: number[][]): Bar[] => rows.map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] ?? 0 }));

/** Put the newest bars (the live tail) into a loaded series: replace bars with the same time, append newer ones, ignore older gaps. */
export function mergeTail(bars: Bar[], tail: Bar[]): Bar[] {
  if (!tail.length) return bars;
  if (!bars.length) return tail.slice();
  const out = bars.slice();
  for (const b of tail) {
    const last = out[out.length - 1];
    if (b.t > last.t) out.push(b);
    else if (b.t === last.t) out[out.length - 1] = b;
    else { const i = out.findIndex((x) => x.t === b.t); if (i >= 0) out[i] = b; }
  }
  return out;
}

export const fmtPrice = (v: number | null | undefined, digits: number | null | undefined) => (v == null ? "" : v.toFixed(digits ?? 5));
/** "+12.5 pips", "-3.0 pips". The page shows results and distances in pips, never in money. */
export const fmtPips = (v: number | null | undefined) => (v == null ? "" : `${v > 0 ? "+" : v < 0 ? "-" : ""}${Math.abs(v).toFixed(1)} pips`);

/** The result of a closed trade in pips, to one decimal: from its open price to its close price. */
export const closedPips = (t: ClosedTrade): number | null =>
  pipsFor({ s: t.symbol, digits: t.digits ?? 5 }, t.side === "buy" ? t.price_close - t.price_open : t.price_open - t.price_close);

/** Why a trade closed, in a few words. The magic number tells a close sent from J from one by another EA. */
export function closeReason(t: Pick<ClosedTrade, "reason" | "magic">, jMagic = 770077, unit: Unit = "pips"): string {
  switch (t.reason) {
    case "sl": return "Stop hit";
    case "tp": return "Target hit";
    case "stopout": return unit === "pct" ? "Liquidated" : "Stop out";
    case "manual": return unit === "pct" ? "Closed on Bybit" : "Closed in MT5";
    case "expert": return t.magic === jMagic ? "Closed from J" : "Closed by an EA";
    default: return "Closed";
  }
}

/** Count and sum of a list of closed trades, in pips. A trade at exactly zero is neither a win nor a loss. */
export function historyTotals(list: readonly ClosedTrade[], unit: Unit = "pips"): { trades: number; wins: number; losses: number; pips: number } {
  let wins = 0, losses = 0, pips = 0;
  for (const t of list) { const v = closedMove(unit, t) ?? 0; pips += v; if (v > 0) wins++; else if (v < 0) losses++; }
  return { trades: list.length, wins, losses, pips: unit === "pct" ? Math.round(pips * 100) / 100 : Math.round(pips * 10) / 10 };
}

/** How a move is shown: pips on MT5; on Bybit, where a pip means nothing across coins, percent of the price it is
 *  measured from. Never money. */
export type Unit = "pips" | "pct";
/** A move of `distance` in price from `base`, in the unit of the account. */
export function moveFor(unit: Unit, sym: Pick<SymbolInfo, "s" | "digits"> | undefined, base: number | null | undefined, distance: number | null | undefined): number | null {
  if (unit === "pips") return pipsFor(sym, distance);
  if (base == null || !(base > 0) || distance == null || !Number.isFinite(distance)) return null;
  return Math.round((distance / base) * 10000) / 100;
}
export const fmtMove = (unit: Unit, v: number | null | undefined) =>
  unit === "pips" ? fmtPips(v) : v == null ? "" : `${v > 0 ? "+" : v < 0 ? "-" : ""}${Math.abs(v).toFixed(2)}%`;
/** a distance without its sign, e.g. "20.0 pips" or "1.25%" */
export const fmtAway = (unit: Unit, v: number) => (unit === "pips" ? `${Math.abs(v).toFixed(1)} pips` : `${Math.abs(v).toFixed(2)}%`);
/** The result of a closed trade in the unit of the account. */
export const closedMove = (unit: Unit, t: ClosedTrade): number | null =>
  unit === "pips" ? closedPips(t) : moveFor("pct", undefined, t.price_open, t.side === "buy" ? t.price_close - t.price_open : t.price_open - t.price_close);

/** Is version `have` ("1.12") at least `need`? Compared part by part as numbers; an unknown version is not. */
export function versionAtLeast(have: string | null | undefined, need: string): boolean {
  if (!have || !/^\d+(\.\d+)*$/.test(have)) return false;
  const a = have.split(".").map(Number), b = need.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const x = a[i] ?? 0, y = b[i] ?? 0; if (x !== y) return x > y; }
  return true;
}

/** A broker time (seconds, already on the broker's clock) as "14 Dec 16:49". Never shifted to the reader's time zone:
 *  it has to match the time axis of the chart and what MT5 shows. */
export function fmtBrokerTime(t: number | null | undefined): string {
  if (t == null || !Number.isFinite(t) || t <= 0) return "";
  const d = new Date(t * 1000), two = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

// ---- where a moment sits among the candles ----

/** Where a time sits among the bars, as a bar index that can be fractional or lie past either end. */
export function indexOfTime(bars: readonly Bar[], t: number): number {
  const n = bars.length;
  if (!n) return 0;
  if (n === 1) return (t - bars[0].t) / 60;
  if (t <= bars[0].t) return (t - bars[0].t) / Math.max(1, bars[1].t - bars[0].t);
  if (t >= bars[n - 1].t) return n - 1 + (t - bars[n - 1].t) / Math.max(1, bars[n - 1].t - bars[n - 2].t);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (bars[mid].t <= t) lo = mid; else hi = mid; }
  return lo + (t - bars[lo].t) / Math.max(1, bars[hi].t - bars[lo].t);
}
/** The inverse of indexOfTime. */
export function timeOfIndex(bars: readonly Bar[], i: number): number {
  const n = bars.length;
  if (!n) return 0;
  if (n === 1) return bars[0].t + i * 60;
  if (i <= 0) return bars[0].t + i * Math.max(1, bars[1].t - bars[0].t);
  if (i >= n - 1) return bars[n - 1].t + (i - (n - 1)) * Math.max(1, bars[n - 1].t - bars[n - 2].t);
  const lo = Math.floor(i);
  return bars[lo].t + (i - lo) * (bars[lo + 1].t - bars[lo].t);
}

/** The open time of the bar a moment falls in; null when it is older than the first bar. A moment after the last bar belongs to it. */
export function barTimeOf(bars: readonly Bar[], t: number | null | undefined): number | null {
  if (t == null || !bars.length || !Number.isFinite(t) || t < bars[0].t) return null;
  return bars[Math.min(bars.length - 1, Math.max(0, Math.floor(indexOfTime(bars, t) + 1e-9)))].t;
}
/** Seconds in one candle of each timeframe. */
export const TF_SECONDS: Readonly<Record<string, number>> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800 };

type At = { t: number; p: number };
export type PlacedPattern = { points: (At & { n: number; high: boolean })[]; lines: { from: At; to: At; end: At | null }[]; breakout: { t: number; up: boolean } | null };

/** A pattern found on candles of `srcSec` seconds, placed on `bars` of `tfSec` seconds (the same or smaller).
 *  On smaller candles each swing point moves to the candle that made that high (or low) inside the larger one. A line
 *  keeps the slope it has per larger candle, counted in smaller candles (so a weekend does not bend it), and runs on to
 *  the newest candle; one that starts before the first candle is drawn from there. Points before the first candle are
 *  left out. Null when nothing of it can be drawn. */
export function placePattern(pattern: Pick<Pattern, "points" | "lines" | "confirmedT" | "breakout">, bars: readonly Bar[], srcSec: number, tfSec: number): PlacedPattern | null {
  const n = bars.length;
  if (!n || !(srcSec > 0) || !(tfSec > 0) || tfSec > srcSec) return null;
  const same = srcSec === tfSec, ratio = tfSec / srcSec, pts = pattern.points;
  /** a swing's side as the scan stored it; older stored shapes have none, and the side is guessed from its neighbours */
  const isHigh = (i: number) => { const p = pts[i], prev = pts[i - 1], next = pts[i + 1]; return p.high ?? (prev ? p.p > prev.p : next ? p.p > next.p : true); };
  /** index of the first bar at or after t */
  const from = (t: number) => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].t < t) lo = m + 1; else hi = m; } return lo; };
  /** the index of the bar a moment of the larger timeframe lands on: the extreme one inside that larger candle */
  const land = (t: number, high: boolean | null): number | null => {
    if (t < bars[0].t - (same ? 0 : srcSec - tfSec)) return null;
    if (same) { const tt = barTimeOf(bars, t); return tt == null ? null : from(tt); }
    let best = -1;
    for (let i = from(t); i < n && bars[i].t < t + srcSec; i++) {
      if (best < 0) { best = i; if (high == null) break; continue; }
      if (high ? bars[i].h > bars[best].h : bars[i].l < bars[best].l) best = i;
    }
    return best < 0 ? null : best;
  };
  const points: PlacedPattern["points"] = [];
  pts.forEach((p, k) => { const high = isHigh(k), i = land(p.t, high); if (i != null) points.push({ t: bars[i].t, p: p.p, n: k, high }); });
  const sideOf = (q: Pick<Pattern["points"][number], "t" | "high">) => { if (q.high !== undefined) return q.high; const k = pts.findIndex((x) => x.t === q.t); return k < 0 ? null : isHigh(k); };
  // two sides that meet ahead (a triangle) stop where they meet, counted in bars of the found timeframe
  const L = pattern.lines, slopeOf = (l: Pattern["lines"][number]) => (l.to.p - l.from.p) / (l.to.i - l.from.i);
  let meet = Infinity;
  if (L.length === 2 && L.every((l) => l.to.i > l.from.i)) {
    const [m0, m1] = L.map(slopeOf);
    if (Math.abs(m0 - m1) > 1e-12) { const x = (L[1].from.p - L[0].from.p + m0 * L[0].from.i - m1 * L[1].from.i) / (m0 - m1); if (x > Math.max(L[0].to.i, L[1].to.i)) meet = x; }
  }
  const lines: PlacedPattern["lines"] = [];
  for (const l of L) {
    const a = l.from, b = l.to;
    if (!(b.i > a.i)) continue;
    const ib = land(b.t, sideOf(b));
    if (ib == null) continue;
    const ia = land(a.t, sideOf(a));
    // per bar of this chart: the segment as drawn when both ends are on it, else the found slope scaled down
    const slope = ia != null && ib > ia ? (b.p - a.p) / (ib - ia) : ((b.p - a.p) / (b.i - a.i)) * ratio;
    const start = ia != null ? { t: bars[ia].t, p: a.p } : { t: bars[0].t, p: b.p - slope * ib };
    if (!(bars[ib].t > start.t)) continue;
    const stop = Math.min(n - 1, Number.isFinite(meet) ? ib + Math.floor((meet - b.i) / ratio) : n - 1);
    lines.push({ from: start, to: { t: bars[ib].t, p: b.p }, end: stop > ib ? { t: bars[stop].t, p: b.p + slope * (stop - ib) } : null });
  }
  // the breakout candle: on a smaller timeframe the last one inside it (its close is the larger candle's close)
  let breakout: PlacedPattern["breakout"] = null;
  const bt = pattern.confirmedT;
  if (bt != null && pattern.breakout && bt >= bars[0].t - (same ? 0 : srcSec - tfSec)) {
    const k = same ? from(barTimeOf(bars, bt) ?? Infinity) : from(bt + srcSec) - 1;
    if (k >= 0 && k < n && bars[k].t >= bt) breakout = { t: bars[k].t, up: pattern.breakout === "up" };
  }
  return points.length || lines.length ? { points, lines, breakout } : null;
}
/** How many candles of `tfSec` a chart needs to reach back to `t` (with room for closed markets), between `min` and
 *  1,500, in steps of 300 so that the count does not change with every passing minute. */
export function candlesToReach(t: number, newest: number, tfSec: number, min = 600): number {
  if (!(tfSec > 0) || !(newest > t)) return min;
  return Math.max(min, Math.min(1500, Math.ceil((((newest - t) / tfSec) * 1.6 + 60) / 300) * 300));
}
/** The bars to show so that a stretch of time is in view with room around it: the newest bar stays in sight when the
 *  stretch ends near it. Null when the stretch lies before the first bar. */
export function focusRange(bars: readonly Bar[], from: number, to: number): { from: number; to: number } | null {
  if (!bars.length || to < bars[0].t) return null;
  const a = Math.max(0, indexOfTime(bars, from)), b = Math.max(a, indexOfTime(bars, to)), last = bars.length - 1;
  const span = Math.max(b - a, 12), pad = Math.max(10, span * 0.4);
  return { from: a - pad, to: last - b <= Math.max(60, span) ? last + 8 : b + pad };
}

/** The symbols MT5 offers, with the folder each sits in there ("Forex/Majors", "Crypto"). Folders come from EA 1.13;
 *  an older EA sends names only and every symbol is ungrouped. */
export interface MarketList { names: string[]; folders: string[] }
export interface SymbolGroup { name: string; count: number }

/** The top folder of a symbol ("Forex/Majors" -> "Forex"), or "" when MT5 gave none. */
export const topFolder = (folder: string | undefined) => (folder ?? "").split("/")[0].trim();

/** MT5's top folders with how many symbols each holds, biggest first (ties by name). Empty when no folders are known. */
export function symbolGroups(list: MarketList): SymbolGroup[] {
  const count = new Map<string, number>();
  list.names.forEach((_, i) => { const g = topFolder(list.folders[i]); if (g) count.set(g, (count.get(g) ?? 0) + 1); });
  return [...count].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** The symbols to list for a search and a group ("" = every group): a match on the name or the folder, names that start
 *  with the search first. Each comes with its folder. */
export function findSymbols(list: MarketList, query: string, group: string): { s: string; folder: string }[] {
  const q = query.trim().toLowerCase();
  const out: { s: string; folder: string; rank: number }[] = [];
  list.names.forEach((s, i) => {
    const folder = list.folders[i] ?? "";
    if (group && topFolder(folder) !== group) return;
    const name = s.toLowerCase();
    if (q && !name.includes(q) && !folder.toLowerCase().includes(q)) return;
    out.push({ s, folder, rank: !q ? 0 : name.startsWith(q) ? 0 : name.includes(q) ? 1 : 2 });
  });
  return out.sort((a, b) => a.rank - b.rank).map(({ s, folder }) => ({ s, folder }));
}

/** The size of one pip for a symbol, in price (0.0001 on most pairs, 0.01 on yen pairs, 0.10 on gold...). */
export const pipSizeOf = (sym: Pick<SymbolInfo, "s" | "digits"> | undefined) => (sym ? guessPipSize(sym.s, sym.digits ?? 5) : 0);

/** What the long or short position box of an open trade says, in pips only: how far the target and the stop are from
 *  the entry, where the trade stands now, and reward over risk. A level on the wrong side of the entry (a stop already
 *  moved past it into profit) counts as no risk: the ratio is then left out. */
export function positionFigures(side: "buy" | "sell", entry: number, sl: number | null, tp: number | null, now: number | null, pip: number, unit: Unit = "pips") {
  const dir = side === "buy" ? 1 : -1;
  const p = (d: number) => (unit === "pct" ? moveFor("pct", undefined, entry, d) : pip > 0 ? Math.round((d / pip) * 10) / 10 : null);
  return {
    target: tp == null ? null : p((tp - entry) * dir),
    stop: sl == null ? null : p((entry - sl) * dir),
    result: now == null ? null : p((now - entry) * dir),
    ratio: rMultiple(side, entry, sl, tp),
  };
}
