// Pure rules of the terminal page: money at risk, lot steps, what an order's status means, merging live bars.
import type { Bar } from "./types.ts";

export type SymbolInfo = {
  s: string; digits: number | null; point: number | null; tick_size: number | null; tick_value: number | null; contract: number | null;
  vol_min: number | null; vol_max: number | null; vol_step: number | null; stops: number | null;
  bid: number | null; ask: number | null; qt: number | null; live: boolean;
};
export type Position = {
  ticket: number; symbol: string; side: "buy" | "sell"; volume: number; price_open: number; sl: number | null; tp: number | null;
  price_current: number | null; profit: number | null; swap: number | null; magic: number | null; comment: string | null; opened_at: number | null;
};
export type PendingOrder = {
  ticket: number; symbol: string; type: string; volume: number; price: number; sl: number | null; tp: number | null;
  magic: number | null; comment: string | null; placed_at: number | null;
};
export type CommandStatus = "queued" | "sent" | "done" | "rejected" | "expired";
export type Command = {
  id: string; kind: "market" | "pending" | "modify" | "close" | "cancel"; symbol: string | null; side: "buy" | "sell" | null;
  order_type: "market" | "limit" | "stop" | null; volume: number | null; price: number | null; sl: number | null; tp: number | null; ticket: number | null;
  status: CommandStatus; created_at: string; expires_at: string; sent_at: string | null; done_at: string | null;
  retcode: number | null; message: string | null; fill_price: number | null; fill_volume: number | null;
};

/** Money moved by a price distance, for a lot size: distance / tick size x tick value x lots. Null when MT5 has not sent the specs. */
export function moneyFor(sym: Pick<SymbolInfo, "tick_size" | "tick_value"> | undefined, distance: number, lots: number): number | null {
  if (!sym || !sym.tick_size || !sym.tick_value || !(lots > 0) || !Number.isFinite(distance)) return null;
  return (Math.abs(distance) / sym.tick_size) * sym.tick_value * lots;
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
}): string | null {
  const { sym } = a;
  if (!sym || sym.vol_min == null) return "Waiting for MT5 to send this symbol.";
  if (!sym.live || sym.bid == null || sym.ask == null) return "No live price.";
  if (!(a.lots > 0)) return "Enter a lot size.";
  if (a.maxLot != null && a.lots > a.maxLot) return `Above your limit of ${a.maxLot} lots.`;
  if (a.lots < sym.vol_min || (sym.vol_max != null && a.lots > sym.vol_max)) return `The broker takes ${sym.vol_min} to ${sym.vol_max} lots.`;
  let ref = a.side === "buy" ? sym.ask : sym.bid;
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

/** What a command's status means on screen. step: 0 waiting for MT5, 1 at MT5, 2 answered. */
export function statusView(c: Command, digits = 5): StatusView {
  const what = c.kind === "market" || c.kind === "pending" ? `${c.side === "buy" ? "Buy" : "Sell"} ${c.volume ?? ""} ${c.symbol ?? ""}`.trim()
    : c.kind === "modify" ? `Change #${c.ticket}` : c.kind === "close" ? `Close #${c.ticket}${c.volume ? ` (${c.volume})` : ""}` : `Cancel #${c.ticket}`;
  if (c.status === "queued") return { step: 0, tone: "wait", label: "Waiting for MT5", detail: what };
  if (c.status === "sent") return { step: 1, tone: "wait", label: "Sent to MT5", detail: what };
  if (c.status === "expired") return { step: 2, tone: "bad", label: "No result", detail: c.message ?? "MT5 did not answer." };
  if (c.status === "rejected") return { step: 2, tone: "bad", label: "Rejected", detail: c.message ?? "The broker refused it." };
  const took = c.done_at ? Math.max(0, (Date.parse(c.done_at) - Date.parse(c.created_at)) / 1000) : null;
  const time = took == null ? "" : ` in ${took < 10 ? took.toFixed(1) : Math.round(took)} s`;
  if (c.kind === "market") return { step: 2, tone: "ok", label: "Filled", detail: `${what} at ${c.fill_price != null ? c.fill_price.toFixed(digits) : "market"}${c.ticket ? `, ticket #${c.ticket}` : ""}${time}` };
  if (c.kind === "pending") return { step: 2, tone: "ok", label: "Order placed", detail: `${what} ${c.order_type} at ${c.price?.toFixed(digits) ?? ""}${c.ticket ? `, ticket #${c.ticket}` : ""}${time}` };
  if (c.kind === "close") return { step: 2, tone: "ok", label: "Closed", detail: `#${c.ticket}${c.fill_volume ? ` ${c.fill_volume} lots` : ""}${c.fill_price != null ? ` at ${c.fill_price.toFixed(digits)}` : ""}${time}` };
  if (c.kind === "cancel") return { step: 2, tone: "ok", label: "Cancelled", detail: `Order #${c.ticket}${time}` };
  return { step: 2, tone: "ok", label: "Changed", detail: `#${c.ticket}${c.sl != null ? ` stop ${c.sl.toFixed(digits)}` : ""}${c.tp != null ? ` target ${c.tp.toFixed(digits)}` : ""}${time}` };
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
export const fmtMoney = (v: number | null | undefined, currency?: string | null) =>
  v == null ? "" : `${v < 0 ? "-" : ""}${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency ? ` ${currency}` : ""}`;
