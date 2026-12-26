// The terminal page's talk with J: one poll for everything on screen, and one call per action.
import { useCallback, useEffect, useRef, useState } from "react";
import type { AutoTickets, AutotradeState } from "./autotrade";
import { supabase, supabaseAnonKey, supabasePublishableKey, supabaseUrl } from "../supabase";
import type { Bar } from "./types";
import { tidy, type Drawing } from "./draw";
import { isBusy, linkCode, toBars, type ClosedTrade, type Command, type MarketList, type PendingOrder, type Position, type SymbolInfo } from "./math";

export const TIMEFRAMES = ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1"] as const;
export type Tf = (typeof TIMEFRAMES)[number];

export type Account = {
  login: string | null; server: string | null; company: string | null; currency: string | null; balance: number | null; equity: number | null;
  margin: number | null; margin_free: number | null; leverage: number | null; trade_allowed: boolean | null; hedging: boolean | null; ea_version: string | null; house: boolean;
};
/** The account the terminal works on: the MT5 (J_Terminal EA) or Bybit's USDT futures (J_Bybit EA). */
export type Venue = "mt5" | "bybit";
export type VenueInfo = { own: boolean; house: boolean; online: boolean; ea_version: string | null };
export type Venues = { venue: Venue; mt5: VenueInfo; bybit: VenueInfo };
export type Settings = {
  trading_enabled: boolean; max_lot: number; max_value?: number; max_positions: number; daily_loss_limit: number;
  trail_enabled: boolean; trail_scope: "manual" | "all"; trail_atr_period: number; trail_atr_tf: string; trail_atr_mult: number; trail_start_atr: number; trail_step_atr: number;
};
export type TerminalEvent = { id: number; at: string; kind: string; body: string };
export type TerminalState = {
  linked: boolean; own: boolean; online?: boolean; last_sync?: string | null; watch?: string[]; symbols?: SymbolInfo[]; tail?: number[][];
  account?: Account; settings?: Settings; positions?: Position[]; orders?: PendingOrder[]; commands?: Command[]; events?: TerminalEvent[];
};

export type Alert = {
  id: string; symbol: string; price: number; side: "above" | "below"; note: string | null; audience: "me" | "members";
  status: "active" | "fired"; created_at: string; fired_at: string | null; fired_price: number | null;
};
export type AlertsState = { alerts: Alert[]; pattern_tfs: string[]; pattern_members: boolean; can_members: boolean };
export type Notice = { id: number; kind: "price" | "pattern"; symbol: string | null; tf: string | null; title: string; body: string; at: string };
/** Timeframes pattern alerts can run on (the scan runs every five minutes, so nothing faster). */
export const ALERT_TFS = ["M15", "M30", "H1", "H4", "D1", "W1"] as const;

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const api = {
  state: (symbol: string | null, tf: Tf | null) => rpc<TerminalState>("terminal_state", { p_symbol: symbol, p_tf: tf }),
  candles: async (symbol: string, tf: Tf, count = 500) => {
    const r = await rpc<{ linked: boolean; pending: boolean; bars: number[][] }>("terminal_candles", { p_symbol: symbol, p_tf: tf, p_count: count });
    return { pending: r.pending, bars: toBars(r.bars ?? []) };
  },
  /** Every symbol the broker offers, with MT5's folder for each. */
  marketWatch: async (): Promise<MarketList> => {
    const r = await rpc<{ s?: string[]; p?: string[] } | null>("terminal_market_list");
    return { names: r?.s ?? [], folders: r?.p ?? [] };
  },
  setWatch: (symbols: string[]) => rpc<null>("terminal_set_watch", { p_symbols: symbols }),
  saveSettings: (p: Partial<Settings>) => rpc<null>("terminal_save_settings", { p }),
  newKey: () => rpc<string>("terminal_new_key"),
  unlink: () => rpc<null>("terminal_unlink"),
  order: (a: { symbol: string; side: "buy" | "sell"; type: "market" | "limit" | "stop"; lots: number; price: number | null; sl: number | null; tp: number | null }) =>
    rpc<string>("terminal_order", { p_symbol: a.symbol, p_side: a.side, p_type: a.type, p_volume: a.lots, p_price: a.price, p_sl: a.sl, p_tp: a.tp }),
  modify: (ticket: number, sl: number | null, tp: number | null, price: number | null = null) => rpc<string>("terminal_modify", { p_ticket: ticket, p_sl: sl, p_tp: tp, p_price: price }),
  close: (ticket: number, lots: number | null = null) => rpc<string>("terminal_close", { p_ticket: ticket, p_volume: lots }),
  cancel: (ticket: number) => rpc<string>("terminal_cancel", { p_ticket: ticket }),
  /** the last candles of several charts at once, keyed "SYMBOL|TF" */
  tails: (charts: { s: string; tf: Tf }[]) => rpc<Record<string, number[][]>>("terminal_tails", { p_charts: charts }),
  drawings: async (symbol: string) => tidy(await rpc<unknown>("terminal_drawings", { p_symbol: symbol })),
  saveDrawings: (symbol: string, items: Drawing[]) => rpc<null>("terminal_save_drawings", { p_symbol: symbol, p_data: items }),
  alerts: () => rpc<AlertsState>("terminal_alerts"),
  alertAdd: (a: { symbol: string; price: number; note: string | null; members: boolean }) => rpc<string>("terminal_alert_add", { p_symbol: a.symbol, p_price: a.price, p_note: a.note, p_members: a.members }),
  alertMove: (id: string, price: number) => rpc<null>("terminal_alert_move", { p_id: id, p_price: price }),
  alertRemove: (id: string) => rpc<null>("terminal_alert_remove", { p_id: id }),
  patternWatch: (tfs: string[], members: boolean) => rpc<null>("terminal_pattern_watch_set", { p_tfs: tfs, p_members: members }),
  notices: () => rpc<Notice[]>("terminal_notices_list"),
  /** closed trades of the linked MT5 account, newest first; `before` (a close time in ms) asks for older ones */
  history: (limit = 200, before: number | null = null) => rpc<ClosedTrade[]>("terminal_history", { p_limit: limit, p_before: before }),
  /** which account the page is on, and which are linked */
  venues: () => rpc<Venues>("terminal_venues"),
  useVenue: (venue: Venue) => rpc<null>("terminal_use", { p_venue: venue }),
  /** Auto trading of a strategy (Gold Breakout): available or why not, the member's choice, and their gold price */
  autotrade: () => rpc<AutotradeState>("autotrade_state"),
  autotradeSet: (channel: string, enabled: boolean, risk: number) => rpc<null>("autotrade_set", { p_channel: channel, p_enabled: enabled, p_risk: risk }),
  /** the auto trades of the account the page is on, by MT5 position ticket */
  autoTickets: () => rpc<AutoTickets>("terminal_auto_tickets"),
  /** Bybit: leverage of a contract, both sides */
  leverage: (symbol: string, leverage: number) => rpc<string>("terminal_leverage", { p_symbol: symbol, p_leverage: leverage }),
};
/** The first EA version that uploads the trade history. */
export const HISTORY_EA = "1.12";
export type TerminalApi = typeof api;

/** The line to paste into the EA. See `linkCode` for why the short key matters. */
export const connectionCode = (key: string) => linkCode(supabaseUrl, [supabasePublishableKey, supabaseAnonKey], key);
export const webRequestUrl = supabaseUrl;

/** Everything on screen, refreshed once a second while the tab is visible (three times a second while an order is on its way).
 *  The poll is also what tells MT5 that somebody is watching. */
export function useTerminalState(symbol: string | null, tf: Tf | null, source: Pick<TerminalApi, "state"> = api) {
  const [state, setState] = useState<TerminalState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stateFor, setStateFor] = useState("");   // which chart the answer's live bars belong to
  const want = useRef({ symbol, tf });
  want.current = { symbol, tf };
  const kick = useRef<() => void>(() => undefined);
  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined, running = false, busy = false;
    const run = async () => {
      if (!alive || running) return;
      if (document.hidden) { timer = setTimeout(run, 1000); return; }
      running = true;
      try {
        const asked = `${want.current.symbol}|${want.current.tf}`;
        const s = await source.state(want.current.symbol, want.current.tf);
        if (!alive) return;
        busy = (s.commands ?? []).some(isBusy);
        setState(s); setStateFor(asked); setError(null);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "No connection.");
      } finally {
        running = false;
        if (alive) timer = setTimeout(run, busy ? 300 : 1000);
      }
    };
    kick.current = () => { clearTimeout(timer); void run(); };
    void run();
    const onVisible = () => { if (!document.hidden) kick.current(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { alive = false; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [source]);
  const refresh = useCallback(() => kick.current(), []);
  return { state, stateFor, error, refresh };
}

/** Candles for one chart. Shows what J already has at once, then asks again until MT5 has sent a fresh set. */
export function useCandles(symbol: string | null, tf: Tf, source: Pick<TerminalApi, "candles"> = api, count = 600) {
  const [bars, setBars] = useState<Bar[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shownFor = useRef("");
  useEffect(() => {
    if (!symbol) { setBars([]); shownFor.current = ""; return; }
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined, tries = 0;
    // more candles of the same chart: the ones on screen stay while the rest come
    const key = `${symbol}|${tf}`, more = shownFor.current === key;
    shownFor.current = key;
    if (!more) setBars([]);
    setLoading(true); setError(null);
    const load = async () => {
      try {
        const r = await source.candles(symbol, tf, count);
        if (!alive) return;
        if (r.bars.length) setBars(r.bars);
        if (r.pending && ++tries < 25) timer = setTimeout(load, 1000);
        else { setLoading(false); if (!r.bars.length) setError(r.pending ? "MT5 has not sent candles for this chart. Is it online?" : "MT5 has no history for this chart."); }
      } catch (e) {
        if (alive) { setLoading(false); setError(e instanceof Error ? e.message : "No connection."); }
      }
    };
    void load();
    return () => { alive = false; clearTimeout(timer); };
  }, [symbol, tf, source, count]);
  return { bars, loading, error };
}

/** Something polled on a slow beat while the tab is visible (alerts, the last candles of the other charts). */
export function usePolled<T>(load: (() => Promise<T>) | null, everyMs: number, key: string) {
  const [data, setData] = useState<T | null>(null);
  const fn = useRef(load); fn.current = load;
  const kick = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!fn.current) return;
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      if (!alive) return;
      if (!document.hidden && fn.current) { try { const d = await fn.current(); if (alive) setData(d); } catch { /* the next beat tries again */ } }
      if (alive) timer = setTimeout(run, everyMs);
    };
    kick.current = () => { clearTimeout(timer); void run(); };
    void run();
    return () => { alive = false; clearTimeout(timer); };
  }, [everyMs, key]);
  const refresh = useCallback(() => kick.current(), []);
  return { data, refresh };
}
