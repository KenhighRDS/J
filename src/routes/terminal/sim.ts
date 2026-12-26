// Dev-only: a pretend MT5 that lives in the browser, so the terminal can be clicked through without a broker.
// Every price here is drawn by a seeded random walk (plus one hand-drawn head and shoulders). None of it is market data.
import type { Account, Alert, Settings, TerminalApi, TerminalEvent, TerminalState, Tf, Venue, VenueInfo } from "../../lib/terminal/api";
import type { Drawing } from "../../lib/terminal/draw";
import { FX_PAIRS, type ClosedTrade, type Command, type PendingOrder, type Position, type SymbolInfo } from "../../lib/terminal/math";
import type { Bar } from "../../lib/terminal/types";
import type { AutotradeState } from "../../lib/terminal/autotrade";

/** ?auto=blocked: no allowance; ?auto=on: Gold Breakout auto trading on, with one auto trade open and one skipped;
 *  otherwise allowed and off. */
type AutoMode = "off" | "blocked" | "on";
const autoMode = (): AutoMode => { const v = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("auto"); return v === "blocked" || v === "on" ? v : "off"; };
const GOLD_RULE = { sl: 0.005, tp: 0.01, trail_start: 0.005, trail_dist: 0.001, drift: 0.001, max_age_sec: 60 };

const TF_SEC: Record<Tf, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800 };
type Spec = { s: string; digits: number; base: number; vol: number; tv: number };
const MT5_SPECS: Spec[] = [
  { s: "XAUUSD", digits: 2, base: 2400, vol: 0.0016, tv: 1 }, { s: "USDJPY.s", digits: 3, base: 155.2, vol: 0.0009, tv: 0.65 },
  { s: "EURUSD", digits: 5, base: 1.0832, vol: 0.0007, tv: 1 }, { s: "GBPUSD", digits: 5, base: 1.2715, vol: 0.0008, tv: 1 },
  { s: "US30", digits: 1, base: 39250, vol: 0.0011, tv: 0.1 }, { s: "NAS100", digits: 1, base: 18120, vol: 0.0014, tv: 0.1 },
];
// Bybit USDT perpetuals: one coin a contract, a tick of price worth the tick size in USDT per coin
const CRYPTO: Spec[] = [
  { s: "BTCUSDT", digits: 1, base: 61200, vol: 0.0035, tv: 0.1 }, { s: "ETHUSDT", digits: 2, base: 3050, vol: 0.0045, tv: 0.01 },
  { s: "SOLUSDT", digits: 3, base: 142, vol: 0.006, tv: 0.001 }, { s: "XRPUSDT", digits: 4, base: 0.52, vol: 0.006, tv: 0.0001 },
];
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

/** Straight legs between swing prices, with small candles: a drawn shape for the scanner to find. */
function fromSwings(swings: number[], legBars: number, digits: number, t0: number, step: number, r: () => number): Bar[] {
  const out: Bar[] = []; let prev = swings[0];
  for (let k = 1; k < swings.length; k++) {
    for (let i = 1; i <= legBars; i++) {
      const c = swings[k - 1] + ((swings[k] - swings[k - 1]) * i) / legBars, wig = Math.abs(swings[k] - swings[k - 1]) * 0.04 * (0.5 + r());
      out.push({ t: t0 + out.length * step, o: +prev.toFixed(digits), h: +(Math.max(prev, c) + wig).toFixed(digits), l: +(Math.min(prev, c) - wig).toFixed(digits), c: +c.toFixed(digits), v: 100 + Math.floor(r() * 400) });
      prev = c;
    }
  }
  return out;
}

function series(sym: string, tf: Tf, n: number, now: number): Bar[] {
  const spec = [...MT5_SPECS, ...CRYPTO].find((x) => x.s === sym)!, step = TF_SEC[tf], r = rng(hash(`${sym}|${tf}`)), t0 = Math.floor(now / step) * step - (n - 1) * step;
  if (sym === "GBPUSD" && tf === "H1") {   // the drawn one: a run up, left shoulder, head, right shoulder, still above its neckline
    const b = spec.base, u = b * 0.004;
    const sw = [b - 6 * u, b - 2 * u, b - 3.2 * u, b + 0.2 * u, b - 1.4 * u, b + 2.2 * u, b - 1.3 * u, b + 0.3 * u, b - 0.6 * u];
    const drawn = fromSwings(sw, 9, spec.digits, 0, step, r);
    const lead = n - drawn.length, flat: Bar[] = []; let p = sw[0];
    for (let i = 0; i < lead; i++) { const c = p + (r() - 0.5) * u * 0.25 - (i < lead - 1 ? 0 : 0); flat.push({ t: 0, o: +p.toFixed(5), h: +(Math.max(p, c) + u * 0.05).toFixed(5), l: +(Math.min(p, c) - u * 0.05).toFixed(5), c: +c.toFixed(5), v: 120 }); p = c + (sw[0] - c) * 0.2; }
    return [...flat, ...drawn].map((x, i) => ({ ...x, t: t0 + i * step }));
  }
  const out: Bar[] = []; let p = spec.base * (0.97 + r() * 0.06);
  const scale = spec.vol * Math.sqrt(step / 3600);
  for (let i = 0; i < n; i++) {
    const o = p, c = o * (1 + (r() - 0.5) * 2 * scale + Math.sin(i / 37) * scale * 0.15), hi = Math.max(o, c) * (1 + r() * scale * 0.6), lo = Math.min(o, c) * (1 - r() * scale * 0.6);
    out.push({ t: t0 + i * step, o: +o.toFixed(spec.digits), h: +hi.toFixed(spec.digits), l: +lo.toFixed(spec.digits), c: +c.toFixed(spec.digits), v: 80 + Math.floor(r() * 600) });
    p = c;
  }
  return out;
}

export type SimMode = "live" | "fresh" | "viewer" | "offline" | "empty";

/** The preview's two accounts, MT5 and Bybit, behind one switch like the real page. */
export function makeSim(mode: SimMode = "live", first: Venue = "mt5"): TerminalApi {
  const sims = { mt5: makeVenueSim(mode, "mt5"), bybit: makeVenueSim(mode, "bybit") };
  let venue: Venue = first;
  const info = (v: Venue): VenueInfo => ({ own: mode !== "fresh" && mode !== "viewer", house: false, online: mode !== "offline", ea_version: v === "bybit" ? "1.20" : "1.14" });
  // every call goes to the account the page is on, as the database's own functions do
  const route = Object.fromEntries(Object.keys(sims.mt5).map((k) => [k, (...a: unknown[]) => (sims[venue] as unknown as Record<string, (...x: unknown[]) => unknown>)[k](...a)]));
  return {
    ...(route as unknown as TerminalApi),
    venues: async () => ({ venue, mt5: info("mt5"), bybit: info("bybit") }),
    useVenue: async (v: Venue) => { venue = v; return null; },
  };
}

function makeVenueSim(mode: SimMode, venue: Venue): TerminalApi {
  const bybit = venue === "bybit", SPECS = bybit ? CRYPTO : MT5_SPECS;
  const now0 = Math.floor(Date.now() / 1000), live = rng(now0);
  const cache = new Map<string, Bar[]>();
  const barsOf = (s: string, tf: Tf) => { const k = `${s}|${tf}`; let b = cache.get(k); if (!b) { b = series(s, tf, 600, now0); cache.set(k, b); } return b; };
  const price = new Map<string, number>(SPECS.map((x) => [x.s, barsOf(x.s, "H1")[599].c]));
  let linked = mode !== "fresh", watch = mode === "empty" ? [] : SPECS.map((x) => x.s), seq = 5550, evId = 1;
  const settings: Settings = { trading_enabled: mode !== "empty", max_lot: 1, max_positions: 8, daily_loss_limit: 500, trail_enabled: true, trail_scope: "manual", trail_atr_period: 14, trail_atr_tf: "H1", trail_atr_mult: 2, trail_start_atr: 1, trail_step_atr: 0.25, max_value: 5000 };
  const account: Account = { login: "50012345", server: "Demo-Server", company: "Simulated broker", currency: "USD", balance: 10000, equity: 10000, margin: 0, margin_free: 10000, leverage: 100, trade_allowed: true, hedging: true, ea_version: "1.14", house: true };
  if (bybit) Object.assign(account, { login: "bybit-1048576", server: "Bybit", company: "Bybit", currency: "USDT", balance: 2500, equity: 2500, margin: 0, margin_free: 2500, leverage: 0, hedging: false, ea_version: "1.20", house: false });
  const xau = price.get(bybit ? "BTCUSDT" : "XAUUSD")!, jpy = price.get(bybit ? "ETHUSDT" : "USDJPY.s")!;
  const positions: Position[] = mode === "empty" ? [] : bybit ? [
    { ticket: 7340021, symbol: "BTCUSDT", side: "buy", volume: 0.012, price_open: +(xau * 0.994).toFixed(1), sl: +(xau * 0.982).toFixed(1), tp: +(xau * 1.024).toFixed(1), price_current: xau, profit: 0, swap: 0, magic: 0, comment: "", opened_at: now0 - 5400, liq: +(xau * 0.994 * 0.979).toFixed(1) },
    { ticket: 7340022, symbol: "ETHUSDT", side: "sell", volume: 0.3, price_open: +(jpy * 1.006).toFixed(2), sl: +(jpy * 1.021).toFixed(2), tp: null, price_current: jpy, profit: 0, swap: 0, magic: 0, comment: "", opened_at: now0 - 9000, liq: +(jpy * 1.006 * 1.045).toFixed(2) },
  ] : [
    { ticket: 5541, symbol: "XAUUSD", side: "buy", volume: 0.2, price_open: +(xau - 6.4).toFixed(2), sl: +(xau - 15).toFixed(2), tp: +(xau + 22).toFixed(2), price_current: xau, profit: 0, swap: -0.8, magic: 0, comment: "", opened_at: now0 - 5400 },
    { ticket: 5538, symbol: "USDJPY.s", side: "sell", volume: 0.5, price_open: +(jpy + 0.21).toFixed(3), sl: +(jpy + 0.62).toFixed(3), tp: null, price_current: jpy, profit: 0, swap: 0, magic: 20251, comment: "JARVIS", opened_at: now0 - 9000 },
  ];
  const orders: PendingOrder[] = mode === "empty" ? [] : bybit ? [{ ticket: 7340030, symbol: "BTCUSDT", type: "buy_limit", volume: 0.01, price: +(xau * 0.985).toFixed(1), sl: +(xau * 0.972).toFixed(1), tp: +(xau * 1.01).toFixed(1), magic: 0, comment: "", placed_at: now0 - 1200 }] : [{ ticket: 5547, symbol: "XAUUSD", type: "buy_limit", volume: 0.1, price: +(xau - 11).toFixed(2), sl: +(xau - 19).toFixed(2), tp: +(xau + 9).toFixed(2), magic: 770077, comment: "J:1c0ffee1", placed_at: now0 - 1200 }];
  const commands: Command[] = []; const events: TerminalEvent[] = mode === "empty" || bybit ? [] : [{ id: evId++, at: new Date(Date.now() - 240000).toISOString(), kind: "trail", body: `Stop trailed: BUY XAUUSD #5541 to ${(xau - 15).toFixed(2)}` }];
  // Gold Breakout auto trading
  const auto = autoMode();
  const autoChoice = { enabled: auto === "on", risk_pct: auto === "on" ? 1 : 0.5 };
  if (auto === "on" && !bybit && mode !== "empty") {
    const fill = +(xau * 0.9952).toFixed(2), best = +(xau * 1.0004).toFixed(2), ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
    const rule = { label: "Gold Breakout", risk: 1, sl: GOLD_RULE.sl, tp: GOLD_RULE.tp, trail_start: GOLD_RULE.trail_start, trail_dist: GOLD_RULE.trail_dist };
    positions.unshift({ ticket: 5552, symbol: "XAUUSD", side: "buy", volume: 0.05, price_open: fill, sl: +(best - fill * GOLD_RULE.trail_dist).toFixed(2), tp: +(fill * 1.01).toFixed(2), price_current: xau, profit: 0, swap: 0, magic: 770077, comment: "J:a17b0c2d", opened_at: now0 - 4200 });
    commands.push(
      { id: "a17b0c2d-0000-4000-8000-000000000001", kind: "auto", symbol: "XAUUSD", side: "buy", order_type: "market", volume: 0, price: fill, sl: null, tp: null, ticket: 5552, status: "done", created_at: ago(70), expires_at: ago(69.7), sent_at: ago(70), done_at: ago(70), retcode: 10009, message: "Request completed", fill_price: fill, fill_volume: 0.05, auto: rule },
      { id: "a17b0c2d-0000-4000-8000-000000000002", kind: "auto", symbol: "XAUUSD", side: "sell", order_type: "market", volume: 0, price: +(xau * 0.985).toFixed(2), sl: null, tp: null, ticket: null, status: "rejected", created_at: ago(1500), expires_at: ago(1499.7), sent_at: ago(1500), done_at: ago(1500), retcode: 0, message: `The price moved more than 0.10% from the signal (${(xau * 0.985).toFixed(2)}, now ${(xau * 0.9862).toFixed(2)}). Not opened.`, fill_price: null, fill_volume: null, auto: rule },
    );
    events.unshift({ id: evId++, at: ago(3), kind: "trail", body: `Gold Breakout, auto: stop trailed on XAUUSD #5552 to ${(best - fill * GOLD_RULE.trail_dist).toFixed(2)}` });
  }
  const specOf = (s: string) => SPECS.find((x) => x.s === s)!;
  // closed trades, laid on the hourly candles so their marks sit on real bars: [symbol, bars back at open, bars held, side, how it closed]
  let dealId = 88100;
  const closed: ClosedTrade[] = mode === "empty" || mode === "viewer" ? [] : (bybit ? [
    ["BTCUSDT", 150, 14, "buy", "tp"], ["ETHUSDT", 118, 9, "sell", "sl"], ["SOLUSDT", 96, 20, "buy", "manual"], ["BTCUSDT", 74, 11, "buy", "sl"],
    ["ETHUSDT", 60, 6, "sell", "tp"], ["BTCUSDT", 44, 16, "sell", "manual"], ["SOLUSDT", 30, 5, "buy", "tp"], ["BTCUSDT", 20, 7, "buy", "manual"],
  ] as const : [
    ["XAUUSD", 150, 14, "buy", "tp"], ["XAUUSD", 118, 9, "sell", "sl"], ["EURUSD", 96, 20, "buy", "manual"], ["XAUUSD", 74, 11, "buy", "sl"],
    ["USDJPY.s", 60, 6, "sell", "tp"], ["XAUUSD", 44, 16, "sell", "expert"], ["GBPUSD", 30, 5, "buy", "tp"], ["XAUUSD", 20, 7, "buy", "manual"],
  ] as const).map(([sym, back, held, side, reason]) => {
    const b = barsOf(sym, "H1"), a = b[599 - back], z = b[599 - back + held], d = specOf(sym).digits;
    // a stop only ever closes at a loss here and a target at a gain: the label follows the drawn prices
    const won = side === "buy" ? z.c > a.c : z.c < a.c, why = reason === "tp" || reason === "sl" ? (won ? "tp" : "sl") : reason;
    return { deal: dealId++, position_id: dealId + 4000, symbol: sym, side, volume: bybit ? (sym === "BTCUSDT" ? 0.01 : sym === "ETHUSDT" ? 0.2 : 4) : sym === "XAUUSD" ? 0.2 : 0.5, price_open: a.c, price_close: z.c, opened_at: a.t + 1500, closed_at: z.t + 900, closed_msc: (z.t + 900) * 1000,
      sl: why === "sl" ? z.c : null, tp: why === "tp" ? z.c : null, reason: why, magic: why === "expert" ? 770077 : 0, comment: "", digits: d };
  });
  // a closed Gold Breakout auto trade: its stop trailed into profit, then was hit
  if (auto === "on" && !bybit && mode !== "empty") {
    const b = barsOf("XAUUSD", "H1"), o = b[599 - 52], z = b[599 - 40], at = new Date((o.t + 300) * 1000).toISOString();
    const lo = Math.min(o.c, z.c), hi = Math.max(o.c, z.c), side = z.c >= o.c ? "buy" as const : "sell" as const;
    closed.push({ deal: dealId++, position_id: 5533, symbol: "XAUUSD", side, volume: 0.05, price_open: side === "buy" ? lo : hi, price_close: side === "buy" ? hi : lo, opened_at: o.t + 300, closed_at: z.t + 600, closed_msc: (z.t + 600) * 1000,
      sl: side === "buy" ? hi : lo, tp: null, reason: "sl", magic: 770077, comment: "[sl]", digits: 2 });
    commands.push({ id: "a17b0c2d-0000-4000-8000-000000000003", kind: "auto", symbol: "XAUUSD", side, order_type: "market", volume: 0, price: o.c, sl: null, tp: null, ticket: 5533, status: "done", created_at: at, expires_at: at, sent_at: at, done_at: at, retcode: 10009, message: "Request completed", fill_price: o.c, fill_volume: 0.05, auto: { label: "Gold Breakout", risk: 1, sl: GOLD_RULE.sl, tp: GOLD_RULE.tp, trail_start: GOLD_RULE.trail_start, trail_dist: GOLD_RULE.trail_dist } });
  }
  const info = (s: string): SymbolInfo => { const sp = specOf(s), p = price.get(s)!, pt = 1 / 10 ** sp.digits, spread = pt * (s === "XAUUSD" ? 30 : bybit ? 1 : 12);
    const lot = bybit ? (s === "BTCUSDT" ? 0.001 : s === "ETHUSDT" ? 0.01 : s === "SOLUSDT" ? 0.1 : 1) : 0.01;
    return { s, digits: sp.digits, point: pt, tick_size: pt, tick_value: sp.tv, contract: bybit ? 1 : 100, vol_min: lot, vol_max: bybit ? lot * 100000 : 100, vol_step: lot, stops: 0, bid: +p.toFixed(sp.digits), ask: +(p + spread).toFixed(sp.digits), qt: Math.floor(Date.now() / 1000), live: mode !== "offline" }; };
  const pl = (p: Position) => { const i = info(p.symbol), cur = p.side === "buy" ? i.bid! : i.ask!; p.price_current = cur; p.profit = +(((p.side === "buy" ? cur - p.price_open : p.price_open - cur) / i.tick_size!) * i.tick_value! * p.volume).toFixed(2); };

  const tickAll = () => {
    if (mode === "offline") return;
    for (const sp of SPECS) {
      const p = price.get(sp.s)! * (1 + (live() - 0.5) * sp.vol * 0.12); price.set(sp.s, p);
      for (const tf of Object.keys(TF_SEC) as Tf[]) { const b = cache.get(`${sp.s}|${tf}`); if (b) { const l = b[b.length - 1]; l.c = +p.toFixed(sp.digits); l.h = Math.max(l.h, l.c); l.l = Math.min(l.l, l.c); } }
    }
    positions.forEach(pl);
    account.equity = +(account.balance! + positions.reduce((a, p) => a + (p.profit ?? 0) + (p.swap ?? 0), 0)).toFixed(2);
  };
  // the pretend EA: takes a command about 0.3 s after it was sent, answers about 0.5 s later
  const work = () => {
    const t = Date.now();
    for (const c of commands) {
      const age = t - Date.parse(c.created_at);
      if (c.status === "queued" && mode === "offline") { if (age > 8000) { c.status = "expired"; c.done_at = new Date().toISOString(); c.message = "MT5 did not pick it up in time. Nothing was sent to the broker."; } continue; }
      if (c.status === "queued" && age > 300) { c.status = "sent"; c.sent_at = new Date().toISOString(); }
      if (c.status !== "sent" || age < 800) continue;
      c.done_at = new Date().toISOString(); c.status = "done"; c.retcode = 10009; c.message = "Request completed";
      const i = c.symbol ? info(c.symbol) : undefined;
      if (c.kind === "market" && i) {
        const fill = c.side === "buy" ? i.ask! : i.bid!;
        if (c.sl != null && Math.abs(fill - c.sl) < i.tick_size! * 20) { c.status = "rejected"; c.retcode = 10016; c.message = "Invalid stops"; continue; }
        c.ticket = ++seq; c.fill_price = fill; c.fill_volume = c.volume;
        positions.unshift({ ticket: c.ticket, symbol: c.symbol!, side: c.side!, volume: c.volume!, price_open: fill, sl: c.sl, tp: c.tp, price_current: fill, profit: 0, swap: 0, liq: bybit ? +(fill * (c.side === "buy" ? 0.905 : 1.095)).toFixed(i.digits ?? 2) : undefined, magic: 770077, comment: `J:${c.id.slice(0, 8)}`, opened_at: Math.floor(t / 1000) });
      } else if (c.kind === "pending") {
        c.ticket = ++seq;
        orders.unshift({ ticket: c.ticket, symbol: c.symbol!, type: `${c.side}_${c.order_type}`, volume: c.volume!, price: c.price!, sl: c.sl, tp: c.tp, magic: 770077, comment: `J:${c.id.slice(0, 8)}`, placed_at: Math.floor(t / 1000) });
      } else if (c.kind === "modify") {
        const p = positions.find((x) => x.ticket === c.ticket), o = orders.find((x) => x.ticket === c.ticket);
        const side = p ? p.side : o?.type.startsWith("buy") ? "buy" : "sell", ref = p ? (side === "buy" ? i?.bid : i?.ask) : c.price ?? o?.price;
        const wrong = ref != null && ((c.sl != null && (side === "buy" ? c.sl >= ref : c.sl <= ref)) || (c.tp != null && (side === "buy" ? c.tp <= ref : c.tp >= ref)));
        if ((p || o) && wrong) { c.status = "rejected"; c.retcode = 10016; c.message = "Invalid stops"; }   // what MT5 answers
        else if (p) { p.sl = c.sl; p.tp = c.tp; } else if (o) { o.sl = c.sl; o.tp = c.tp; if (c.price != null) o.price = c.price; } else { c.status = "rejected"; c.message = "That trade is no longer open."; }
      } else if (c.kind === "close") {
        const k = positions.findIndex((x) => x.ticket === c.ticket);
        if (k < 0) { c.status = "rejected"; c.message = "That trade is no longer open."; continue; }
        const p = positions[k], vol = c.volume ?? p.volume; pl(p);
        const at = Math.floor(Date.now() / 1000);
        closed.push({ deal: dealId++, position_id: p.ticket, symbol: p.symbol, side: p.side, volume: vol, price_open: p.price_open, price_close: p.price_current!, opened_at: p.opened_at, closed_at: at, closed_msc: Date.now(),
          sl: p.sl, tp: p.tp, reason: "expert", magic: 770077, comment: "", digits: specOf(p.symbol).digits });
        c.fill_price = p.price_current; c.fill_volume = vol; account.balance = +(account.balance! + (p.profit ?? 0) * (vol / p.volume)).toFixed(2);
        if (vol >= p.volume - 1e-9) positions.splice(k, 1); else p.volume = +(p.volume - vol).toFixed(2);
      } else if (c.kind === "leverage") {
        c.message = `Leverage ${c.volume}x`;
      } else if (c.kind === "cancel") {
        const k = orders.findIndex((x) => x.ticket === c.ticket); if (k >= 0) orders.splice(k, 1);
      }
    }
  };
  const drawn = new Map<string, Drawing[]>();
  const alerts: Alert[] = [];
  let patternTfs: string[] = [], patternMembers = false;
  const add = (c: Partial<Command> & Pick<Command, "kind">): string => {
    if (mode === "offline") throw new Error("MT5 is offline. Nothing was sent.");
    const id = crypto.randomUUID(), t = new Date();
    commands.unshift({ id, symbol: null, side: null, order_type: null, volume: null, price: null, sl: null, tp: null, ticket: null, status: "queued", created_at: t.toISOString(), expires_at: new Date(+t + 8000).toISOString(), sent_at: null, done_at: null, retcode: null, message: null, fill_price: null, fill_volume: null, ...c });
    return id;
  };
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  return {
    state: async (symbol, tf) => {
      await pause(40); tickAll(); work();
      if (!linked) return { linked: false, own: false };
      const own = mode !== "viewer";
      const base: TerminalState = { linked: true, own, online: mode !== "offline", last_sync: new Date().toISOString(), watch, symbols: SPECS.filter((x) => watch.includes(x.s) || x.s === symbol || positions.some((p) => p.symbol === x.s)).map((x) => info(x.s)),
        tail: symbol && tf && specOf(symbol) ? barsOf(symbol, tf).slice(-3).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]) : [] };
      return own ? { ...base, account: { ...account }, settings: { ...settings }, positions: positions.map((p) => ({ ...p })), orders: orders.map((o) => ({ ...o })), commands: commands.slice(0, 30).map((c) => ({ ...c })), events: events.slice() } : base;
    },
    candles: async (symbol, tf, count = 500) => { await pause(250); return { pending: false, bars: specOf(symbol) ? barsOf(symbol, tf).slice(-count).map((b) => ({ ...b })) : [] }; },
    // a broker lists far more than is watched: the pairs, metals and oil are there to try "Add all FX pairs, gold and oil"
    marketWatch: async () => {
      if (bybit) { const names = [...SPECS.map((x) => x.s), "DOGEUSDT", "ADAUSDT", "AVAXUSDT", "LINKUSDT", "BNBUSDT", "BTCUSDT-26DEC25", "ETHUSDT-26DEC25"]; return { names, folders: names.map((n) => (n.includes("-") ? "Crypto/Futures" : "Crypto/Perpetuals")) }; }
      const names = [...new Set([...SPECS.map((x) => x.s), ...FX_PAIRS, "XAGUSD", "USOIL", "UKOIL", "GER40", "US500", "BTCUSD", "ETHUSD", "SOLUSD", "XRPUSD", "AAPL", "NVDA", "TSLA"])];
      const folder = (s: string) => /^(XAU|XAG)/.test(s) ? "Metals" : /OIL/.test(s) ? "Energies" : /^(GER40|US500|US30|NAS100)/.test(s) ? "Indices"
        : /^(BTC|ETH|SOL|XRP)/.test(s) ? "Crypto" : /^[A-Z]{6}(\.|$)/.test(s) ? (/^(EUR|GBP|AUD|NZD)USD|^USD(JPY|CHF|CAD)/.test(s) ? "Forex/Majors" : "Forex/Crosses") : "Stocks/US";
      return { names, folders: names.map(folder) };
    },
    setWatch: async (symbols) => { watch = symbols; return null; },
    saveSettings: async (p) => { Object.assign(settings, p); return null; },
    newKey: async () => { await pause(300); linked = true; return "jx_simulated0000000000000000000000000000000000000000"; },
    unlink: async () => { linked = false; return null; },
    order: async (a) => {
      if (!settings.trading_enabled) throw new Error("Trading from J is switched off.");
      if (bybit) { const i = info(a.symbol), v = a.lots * (a.price ?? (a.side === "buy" ? i.ask! : i.bid!)); if (v > settings.max_value!) throw new Error(`Above your limit of ${settings.max_value} USDT per order.`); }
      else if (a.lots > settings.max_lot) throw new Error(`Above your limit of ${settings.max_lot} lots per order.`);
      return add({ kind: a.type === "market" ? "market" : "pending", symbol: a.symbol, side: a.side, order_type: a.type, volume: a.lots, price: a.price, sl: a.sl, tp: a.tp });
    },
    modify: async (ticket, sl, tp, price = null) => { const p = positions.find((x) => x.ticket === ticket) ?? orders.find((x) => x.ticket === ticket); return add({ kind: "modify", ticket, symbol: p?.symbol ?? null, sl, tp, price }); },
    close: async (ticket, lots = null) => add({ kind: "close", ticket, symbol: positions.find((x) => x.ticket === ticket)?.symbol ?? null, volume: lots }),
    cancel: async (ticket) => add({ kind: "cancel", ticket, symbol: orders.find((x) => x.ticket === ticket)?.symbol ?? null }),
    tails: async (charts) => { await pause(30); tickAll(); return Object.fromEntries(charts.filter((c) => specOf(c.s)).map((c) => [`${c.s}|${c.tf}`, barsOf(c.s, c.tf).slice(-3).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v])])); },
    drawings: async (symbol) => (drawn.get(symbol) ?? []).map((d) => ({ ...d, pts: d.pts.map((q) => ({ ...q })) })),
    saveDrawings: async (symbol, items) => { drawn.set(symbol, items); return null; },
    alerts: async () => {
      tickAll();
      for (const a of alerts) {   // what the database does when MT5 reports a price
        const bid = info(a.symbol)?.bid;
        if (a.status === "active" && bid != null && (a.side === "above" ? bid >= a.price : bid <= a.price)) { a.status = "fired"; a.fired_at = new Date().toISOString(); a.fired_price = bid; }
      }
      return { alerts: alerts.map((a) => ({ ...a })), pattern_tfs: patternTfs.slice(), pattern_members: patternMembers, can_members: mode !== "viewer" };
    },
    alertAdd: async (a) => {
      const bid = info(a.symbol)?.bid;
      if (bid == null) throw new Error(`No recent price for ${a.symbol}. Open its chart, then set the alert.`);
      if (a.price === bid) throw new Error("The price is already there.");
      const id = `al-${++seq}`;
      alerts.unshift({ id, symbol: a.symbol, price: a.price, side: a.price > bid ? "above" : "below", note: a.note, audience: a.members ? "members" : "me", status: "active", created_at: new Date().toISOString(), fired_at: null, fired_price: null });
      return id;
    },
    alertMove: async (id, price) => { const a = alerts.find((x) => x.id === id), bid = a ? info(a.symbol)?.bid : null; if (a && bid != null) Object.assign(a, { price, side: price > bid ? "above" : "below", status: "active", fired_at: null, fired_price: null }); return null; },
    alertRemove: async (id) => { const k = alerts.findIndex((x) => x.id === id); if (k >= 0) alerts.splice(k, 1); return null; },
    leverage: async (symbol, leverage) => { if (!bybit) throw new Error("Leverage is set in MT5, not from J."); return add({ kind: "leverage", symbol, volume: leverage }); },
    venues: async () => { throw new Error("routed by makeSim"); },
    autotrade: async (): Promise<AutotradeState> => {
      const g = info("XAUUSD");
      return { paused: false, strategies: [{ key: "gold_breakout", label: "Gold Breakout", tag: "teal", rule: GOLD_RULE,
        blocker: auto === "blocked" ? "An admin has not allowed auto trading for you." : null, enabled: autoChoice.enabled, risk_pct: autoChoice.risk_pct,
        symbol: { symbol: g.s, digits: g.digits ?? 2, point: g.point ?? 0.01, tick_size: g.tick_size ?? 0.01, tick_value: g.tick_value ?? 1, vol_min: g.vol_min ?? 0.01, vol_step: g.vol_step ?? 0.01, bid: g.bid ?? null, ask: g.ask ?? null } }] };
    },
    autoTickets: async () => Object.fromEntries(commands.filter((c) => c.kind === "auto" && c.status === "done" && c.ticket != null).map((c) => [String(c.ticket), { label: c.auto?.label ?? "Auto", tag: "teal" }])),
    autotradeSet: async (_channel, enabled, risk) => {
      await pause(120);
      if (risk < 0.25 || risk > 2) throw new Error("Risk per trade must be between 0.25% and 2%.");
      if (enabled && auto === "blocked") throw new Error("An admin has not allowed auto trading for you.");
      Object.assign(autoChoice, { enabled, risk_pct: risk });
      return null;
    },
    useVenue: async () => null,
    patternWatch: async (tfs, members) => { patternTfs = tfs.slice(); patternMembers = members; return null; },
    history: async (limit = 200, before = null) => { await pause(120); return closed.filter((t) => before == null || t.closed_msc < before).sort((a, b) => b.closed_msc - a.closed_msc).slice(0, limit).map((t) => ({ ...t })); },
    notices: async () => alerts.filter((a) => a.status === "fired").map((a, i) => ({ id: i + 1, kind: "price" as const, symbol: a.symbol, tf: null, title: `${a.symbol} is ${a.side === "above" ? "up" : "down"} at ${a.price}`, body: `${a.note ? `${a.note}. ` : ""}Price now ${a.fired_price}.`, at: a.fired_at! })),
  };
}
