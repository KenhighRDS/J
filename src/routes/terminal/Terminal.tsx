// J Terminal (web only): the member's own MT5 on charts. Prices, candles and trades come from the J_Terminal EA;
// every order sent from here shows what MT5 did with it. One to four charts, each of which can also live in a
// window of its own on another screen.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Sheet } from "../../components/ui";
import { api as liveApi, HISTORY_EA, TIMEFRAMES, usePolled, useTerminalState, type Notice, type TerminalApi, type Tf, type Venue, type Venues } from "../../lib/terminal/api";
import { UnitContext, useUnit } from "./unit";
import { DRAW_COLORS, type Drawing, type Tool } from "../../lib/terminal/draw";
import { startLines } from "../../lib/terminal/indicators";
import { closedMove, findSymbols, focusSymbols, fmtMove, fmtPrice, isBusy, levelProblem, moveFor, pipSizeOf, presetSymbols, snapPrice, symbolGroups, TF_SECONDS, versionAtLeast, type ClosedTrade, type MarketList, type PendingOrder, type Position, type SymbolInfo } from "../../lib/terminal/math";
import { PANELS_CHANNEL, readHit, readPanelMsg, type PanelMsg } from "../../lib/terminal/panels";
import { scanPatterns } from "../../lib/terminal/patterns";
import { AlertsPanel } from "./Alerts";
import { ChartCell, type Cell } from "./Cell";
import { INDICATORS, type ChartFocus, type ChartLine, type ChartPosition, type ChartTrade, type IndicatorKey } from "./Chart";
import { Activity, Orders, Positions } from "./Dock";
import { DrawTools } from "./Draw";
import { History } from "./History";
import { autoTagOf } from "../../lib/terminal/autotrade";
import { Scanner, patternName, type Scan, type ScanHit } from "./Scanner";
import { LinkSteps, SettingsPanel } from "./Setup";
import { Ticket, emptyDraft, type Draft } from "./Ticket";

const load = <T,>(key: string, fallback: T): T => { try { const v = localStorage.getItem(key); return v == null ? fallback : (JSON.parse(v) as T); } catch { return fallback; } };
const save = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: the choice just does not stick */ } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isTf = (t: unknown): t is Tf => (TIMEFRAMES as readonly unknown[]).includes(t);
/** Bring a part of the page into view (the charts after a pick in a list under them, on a page that scrolls). */
const reveal = (id: string) => document.getElementById(id)?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
const TABS = ["trade", "positions", "orders", "history", "activity", "alerts", "scanner", "watchlist", "settings"] as const;
type Tab = (typeof TABS)[number];
type Layout = 1 | 2 | 4;
/** A window of its own: charts only, or the panels only. Read once from the address. */
type Pop = { kind: "chart"; symbol: string | null; tf: Tf; hit: ScanHit | null } | { kind: "panel"; symbol: string | null; tab: Tab } | null;
function readPop(): Pop {
  const q = new URLSearchParams(window.location.search), kind = q.get("pop"), s = q.get("s"), tf = q.get("tf"), tab = q.get("tab");
  if (kind === "chart") {
    // a shape that was on the chart when the window was opened comes along in the address
    let hit: ScanHit | null = null;
    try { const h = readHit(JSON.parse(q.get("hit") ?? "null")) as ScanHit | null; if (h && h.symbol === s && h.tf === tf && isTf(h.tf)) hit = h; } catch { /* a cut-off address: the chart opens without the shape */ }
    return { kind, symbol: s, tf: isTf(tf) ? tf : "H1", hit };
  }
  if (kind === "panel") return { kind, symbol: s, tab: (TABS as readonly string[]).includes(tab ?? "") ? (tab as Tab) : "positions" };
  return null;
}
const SPARE_TFS: Tf[] = ["H1", "H4", "D1", "M15"];
/** The charts open on each account are remembered apart: a gold chart means nothing on Bybit. */
const cellsKey = (venue: Venue) => (venue === "bybit" ? "jt.cells.bybit" : "jt.cells");
function firstCells(pop: Pop, venue: Venue): { cells: Cell[]; layout: Layout } {
  const blank = (symbol: string | null): Cell[] => SPARE_TFS.map((tf) => ({ symbol, tf }));
  if (pop) { const c = blank(pop.symbol); if (pop.kind === "chart") c[0].tf = pop.tf; return { cells: c, layout: 1 }; }
  const old = venue === "bybit" ? null : load<string | null>("jt.symbol", null), oldTf = load<string>("jt.tf", "H1");
  const saved = load<{ cells?: { symbol?: unknown; tf?: unknown }[]; layout?: unknown } | null>(cellsKey(venue), null);
  const cells = blank(old); if (isTf(oldTf)) cells[0].tf = oldTf;
  (saved?.cells ?? []).slice(0, 4).forEach((c, i) => { cells[i] = { symbol: typeof c?.symbol === "string" ? c.symbol : null, tf: isTf(c?.tf) ? c.tf : cells[i].tf }; });
  return { cells, layout: saved?.layout === 2 || saved?.layout === 4 ? saved.layout : 1 };
}
function useMedia(query: string) {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => { const m = window.matchMedia(query), f = () => setOn(m.matches); m.addEventListener("change", f); f(); return () => m.removeEventListener("change", f); }, [query]);
  return on;
}
/** A short tone when an alert arrives. Browsers allow it only after the page was clicked once; before that it stays silent. */
function beep() {
  try {
    const ctx = new AudioContext(), o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
    o.frequency.value = 880; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.15, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(t + 0.55); o.onended = () => void ctx.close();
  } catch { /* no sound: the toast is still shown */ }
}

const headBtn = "focus-ring h-8 rounded-[9px] border border-border px-2.5 text-[13px] text-text hover:bg-surface-2";
const iconBtn = (on = false) => `focus-ring grid h-8 w-8 shrink-0 place-items-center rounded-[9px] ${on ? "bg-surface-2 text-text" : "text-muted hover:bg-surface-2 hover:text-text"}`;
const ico = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

/** A button with a small menu under it. Escape and a click outside close it. */
function Menu({ label, button, className, width = 200, children }: { label?: string; button: ReactNode; className: string; width?: number; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative min-w-0" onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } }}>
      <button type="button" aria-label={label} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((v) => !v)} className={className}>{button}</button>
      {open ? (
        <>
          <button type="button" aria-label="Close the menu" tabIndex={-1} className="fixed inset-0 z-20 cursor-default" onClick={() => setOpen(false)} />
          <div style={{ width }} className="absolute left-0 top-10 z-30 max-h-[60vh] max-w-[calc(100vw-24px)] overflow-y-auto rounded-[12px] border border-border bg-surface p-1 shadow-[0_12px_40px_rgba(0,0,0,0.7)]">{children(() => setOpen(false))}</div>
        </>
      ) : null}
    </div>
  );
}

function Watchlist({ symbols, watch, current, hits, canEdit, onPick, onRemove, onAdd }: {
  symbols: SymbolInfo[]; watch: string[]; current: string | null; hits: ScanHit[]; canEdit: boolean; onPick: (s: string) => void; onRemove: (s: string) => void; onAdd: () => void;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between px-3 pb-1 pt-3">
        <h2 className="text-[13px] text-muted">Watchlist</h2>
        {canEdit ? <button type="button" onClick={onAdd} className="focus-ring h-8 rounded-[9px] border border-border px-2.5 text-[12px] text-text hover:bg-surface-2">Add symbol</button> : null}
      </div>
      {watch.length === 0 ? <p className="px-3 py-3 text-[13px] leading-relaxed text-muted">{canEdit ? "Add the symbols you trade. They get live prices here and are what the scanner looks at." : "The watchlist is empty."}</p> : null}
      <ul className="min-h-0 flex-1 overflow-y-auto pb-2">
        {watch.map((w) => {
          const s = symbols.find((x) => x.s === w), hit = hits.find((h) => h.symbol === w), on = current === w;
          return (
            <li key={w} className="group relative">
              <button type="button" onClick={() => onPick(w)} aria-current={on ? "true" : undefined}
                className={`focus-ring flex w-full items-center gap-2 px-3 py-2 text-left ${on ? "bg-surface-2" : "hover:bg-surface"}`}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] text-text">{w}</span>
                  {hit ? <span className="block truncate text-[11px] text-chrome-2">{patternName[hit.pattern.kind]}</span> : null}
                </span>
                <span className={`text-right font-mono text-[12px] leading-tight tabular ${s?.live ? "text-text" : "text-muted"}`}>
                  <span className="block">{fmtPrice(s?.bid, s?.digits) || "–"}</span><span className="block text-muted">{fmtPrice(s?.ask, s?.digits) || "–"}</span>
                </span>
              </button>
              {canEdit ? <button type="button" onClick={() => onRemove(w)} aria-label={`Remove ${w} from the watchlist`}
                className="focus-ring absolute right-1 top-1/2 hidden h-7 w-7 -translate-y-1/2 place-items-center rounded-md bg-surface-2 text-muted hover:text-text group-hover:grid focus-visible:grid">
                <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M2 2l8 8M10 2l-8 8" /></svg></button> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function SymbolPicker({ open, onClose, api, watch, onToggle, onSet }: { open: boolean; onClose: () => void; api: TerminalApi; watch: string[]; onToggle: (s: string) => void; onSet: (list: string[]) => void }) {
  const [all, setAll] = useState<MarketList | null>(null);
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  useEffect(() => { if (open) { setQ(""); api.marketWatch().then(setAll).catch(() => setAll({ names: [], folders: [] })); } }, [open, api]);
  const groups = useMemo(() => (all ? symbolGroups(all) : []), [all]);
  const found = useMemo(() => (all ? findSymbols(all, q, group) : []), [all, q, group]);
  const SHOW = 200;
  const list = found.slice(0, SHOW);
  // the 28 currency pairs, gold, silver and oil, under the names this broker gives them
  const preset = useMemo(() => presetSymbols(all?.names ?? []).filter((s) => !watch.includes(s)), [all, watch]);
  const room = Math.max(0, 80 - watch.length);
  // the few markets worth watching every day; offered until the watchlist is exactly that
  const focus = useMemo(() => focusSymbols(all?.names ?? []), [all]);
  const isFocus = focus.length > 0 && focus.length === watch.length && focus.every((s) => watch.includes(s));
  const useFocus = () => {
    const others = watch.filter((s) => !focus.includes(s)).length;
    if (others > 0 && !window.confirm(`Replace your watchlist with the focus list? ${others} symbol${others === 1 ? "" : "s"} will be taken off it. Open trades, charts and alerts stay.`)) return;
    onSet(focus);
  };
  const chip = (key: string, label: string, n: number) => (
    <button key={key || "all"} type="button" onClick={() => setGroup(key)} aria-pressed={group === key}
      className={`focus-ring inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] ${group === key ? "bg-text text-black" : "bg-surface-2 text-muted hover:text-text"}`}>
      {label}<span className={group === key ? "text-black/60" : "text-muted"}>{n}</span></button>
  );
  return (
    <Sheet open={open} onClose={onClose} title="Symbols in your MT5">
      {all && all.names.length ? <p className="-mt-1 mb-2 text-[13px] text-muted">Everything your broker offers: {all.names.length} symbols.{groups.length ? "" : " To sort them into MT5's folders (Forex, Crypto…) and list past 2000, download the EA again under Settings and put it back on the chart."}</p> : null}
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search, e.g. BTC or Crypto" aria-label="Search symbols" className="focus-ring h-11 w-full rounded-[12px] border border-border bg-surface-2 px-3 text-[15px] outline-none" />
      {groups.length > 1 ? (
        <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]" role="group" aria-label="MT5 folders">
          {chip("", "All", all?.names.length ?? 0)}
          {groups.map((g) => chip(g.name, g.name, g.count))}
        </div>
      ) : null}
      {focus.length && !isFocus && !group && !q ? (
        <button type="button" onClick={useFocus} className="focus-ring mt-2 flex w-full items-start justify-between gap-3 rounded-[12px] border border-text/40 px-3 py-2.5 text-left hover:bg-surface-2">
          <span className="min-w-0"><span className="block text-[14px] text-text">Use the focus list</span>
            <span className="mt-0.5 block text-[12px] leading-snug text-muted">{focus.join(", ")}. The markets that move most for their spread, without near-copies. Replaces your watchlist.</span></span>
          <span className="shrink-0 text-[13px] text-muted">{focus.length} symbols</span>
        </button>
      ) : null}
      {preset.length && room > 0 && !group && !q ? (
        <button type="button" onClick={() => onSet([...watch, ...preset.slice(0, room)])} className="focus-ring mt-2 flex w-full items-center justify-between gap-3 rounded-[12px] border border-border px-3 py-2.5 text-left hover:bg-surface-2">
          <span className="text-[14px] text-text">Add all FX pairs, gold and oil</span><span className="shrink-0 text-[13px] text-muted">{Math.min(preset.length, room)} symbols</span>
        </button>
      ) : null}
      <ul className="mt-2 max-h-[40vh] overflow-y-auto">
        {all == null ? <li className="py-4 text-[14px] text-muted">Loading…</li> : list.length === 0 ? <li className="py-4 text-[14px] text-muted">{all.names.length ? "No symbol matches." : "MT5 has not sent its symbols yet. Symbols shown in MT5's Market Watch appear here."}</li> : null}
        {list.map(({ s, folder }) => { const on = watch.includes(s); return (
          <li key={s}><button type="button" onClick={() => onToggle(s)} aria-pressed={on} className="focus-ring flex w-full items-center justify-between gap-3 rounded-[10px] px-2 py-2.5 text-left hover:bg-surface-2">
            <span className="min-w-0"><span className="block truncate text-[15px]">{s}</span>{folder ? <span className="block truncate text-[12px] text-muted">{folder}</span> : null}</span>
            <span className={`shrink-0 text-[13px] ${on ? "text-buy" : "text-muted"}`}>{on ? "On the watchlist" : "Add"}</span></button></li>
        ); })}
        {found.length > SHOW ? <li className="px-2 py-3 text-[13px] text-muted">Showing {SHOW} of {found.length}. Search or pick a folder to narrow it down.</li> : null}
      </ul>
    </Sheet>
  );
}

/** The account switch: the terminal works on the MT5 or on Bybit. Each has its own EA, link, limits and charts. */
function VenueSwitch({ venues, onPick, busy }: { venues: Venues; onPick: (v: Venue) => void; busy: boolean }) {
  const opt = (v: Venue, label: string) => {
    const on = venues.venue === v, i = venues[v], dot = i.own || i.house ? (i.online ? "bg-buy" : "bg-sell") : "bg-chrome-3";
    return (
      <button type="button" aria-pressed={on} disabled={busy} onClick={() => onPick(v)} title={i.own || i.house ? (i.online ? `${label} online` : `${label} offline`) : `${label} not linked`}
        className={`focus-ring flex h-7 items-center gap-1.5 rounded-[8px] px-2.5 text-[13px] transition-colors disabled:opacity-60 ${on ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />{label}
      </button>
    );
  };
  return <div className="inline-flex shrink-0 gap-0.5 rounded-[10px] border border-border p-0.5" role="group" aria-label="Account">{opt("mt5", "MT5")}{opt("bybit", "Bybit")}</div>;
}

/** A pattern found on `found` shows on charts of that timeframe or a smaller one. */
const fitsTf = (found: string, chart: string) => (TF_SECONDS[chart] ?? Infinity) <= (TF_SECONDS[found] ?? 0);

export function Terminal({ api = liveApi, previewCode }: { api?: TerminalApi; previewCode?: string }) {
  const [venues, setVenues] = useState<Venues | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    // an account switched in another tab or window shows here at the next look
    const get = () => api.venues().then((v) => { if (on) { setVenues(v); setReady(true); } }).catch(() => { if (on) setReady(true); });
    void get(); const t = setInterval(get, 15000);
    return () => { on = false; clearInterval(t); };
  }, [api]);
  const venue: Venue = venues?.venue ?? "mt5";
  const pick = async (v: Venue) => {
    if (v === venue || busy) return;
    setBusy(true);
    try { await api.useVenue(v); setVenues(await api.venues()); } catch { /* the switch stays where it was */ } finally { setBusy(false); }
  };
  if (!ready) return <div className="grid h-full place-items-center text-[14px] text-muted">Loading the terminal…</div>;
  return (
    <UnitContext.Provider value={venue === "bybit" ? "pct" : "pips"}>
      <Desk key={venue} api={api} previewCode={previewCode} venue={venue} switcher={venues ? <VenueSwitch venues={venues} onPick={(v) => void pick(v)} busy={busy} /> : null} />
    </UnitContext.Provider>
  );
}

function Desk({ api, previewCode, venue, switcher }: { api: TerminalApi; previewCode?: string; venue: Venue; switcher: ReactNode }) {
  const unit = useUnit(), bybit = venue === "bybit", eaName = bybit ? "J_Bybit" : "MT5";
  const pop = useMemo(readPop, []);
  const first = useMemo(() => firstCells(pop, venue), [pop, venue]);
  const [cells, setCells] = useState<Cell[]>(first.cells);
  const [layout, setLayout] = useState<Layout>(first.layout);
  const [activeIdx, setActiveIdx] = useState(0);
  const [indicators, setIndicators] = useState<IndicatorKey[]>(() => startLines(load<unknown>("jt.ind", null)).filter((k): k is IndicatorKey => INDICATORS.some((i) => i.key === k)));
  const [tab, setTab] = useState<Tab>(pop?.kind === "panel" ? pop.tab : "positions");
  const [draft, setDraft] = useState<Draft>(() => {
    const s = load<{ mode?: unknown; riskPct?: unknown }>("jt.size", {});
    return { ...emptyDraft, mode: s.mode === "risk" ? "risk" : "lots", riskPct: typeof s.riskPct === "number" && s.riskPct > 0 && s.riskPct <= 10 ? s.riskPct : 1 };
  });
  const [flash, setFlash] = useState<string | null>(null);
  const [lastId, setLastId] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [scan, setScan] = useState<Scan>({ tf: "H1", running: false, done: 0, total: 0, hits: [], missing: [], at: null });
  const [shown, setShown] = useState<ScanHit | null>(pop?.kind === "chart" ? pop.hit : null);
  // the stretch of a chart the page was last asked to show: a found shape (on its timeframe) or a past trade (on any)
  const [focus, setFocus] = useState<(ChartFocus & { symbol: string; tf: Tf | null; deal?: number }) | null>(() => {
    const h = pop?.kind === "chart" ? pop.hit : null, pts = h?.pattern.points ?? [];
    return h && pts.length ? { symbol: h.symbol, tf: h.tf, from: pts[0].t, to: pts[pts.length - 1].t, n: 1 } : null;
  });
  const [histMarks, setHistMarks] = useState(() => load<boolean>("jt.histMarks", true) !== false);
  const [tool, setTool] = useState<Tool>("none");
  const [color, setColor] = useState<string>(DRAW_COLORS[0]);
  const [drawn, setDrawn] = useState<Record<string, Drawing[]>>({});
  const [shareIdx, setShareIdx] = useState<number | null>(null);
  const [seed, setSeed] = useState<{ symbol: string; price: number; n: number } | null>(null);
  const [toasts, setToasts] = useState<Notice[]>([]);
  const [full, setFull] = useState(false);
  const [dockMin, setDockMin] = useState(() => !pop && load<boolean>("jt.dockMin", false) === true);
  // the panels in a window of their own: the main page then leaves them out, unless it is asked to show them too
  const [panelOut, setPanelOut] = useState(false);
  const [dockHere, setDockHere] = useState(false);
  // the watchlist and the ticket beside the charts can be put away; a chart window starts without them
  const sideKey = pop ? "jt.side.window" : "jt.side";
  const [side, setSide] = useState(() => {
    const s = load<{ watch?: unknown; ticket?: unknown } | null>(sideKey, null);
    return { watch: typeof s?.watch === "boolean" ? s.watch : !pop, ticket: typeof s?.ticket === "boolean" ? s.ticket : !pop };
  });
  const toggleSide = (k: "watch" | "ticket") => { const next = { ...side, [k]: !side[k] }; setSide(next); save(sideKey, next); };
  const root = useRef<HTMLDivElement>(null);

  // a phone shows one chart; the others keep their place for a wider screen
  const roomy = useMedia("(min-width: 768px)"), sideFits = useMedia(pop ? "(min-width: 640px)" : "(min-width: 1024px)");
  const count = pop?.kind === "panel" ? 1 : roomy ? layout : 1;
  const active = Math.min(activeIdx, count - 1);
  const symbol = cells[active].symbol, tf = cells[active].tf;
  const chartsOn = pop?.kind !== "panel", chartsOnly = chartsOn && (full || pop?.kind === "chart"), panelOnly = !chartsOn;

  const { state, stateFor, error, refresh } = useTerminalState(symbol, tf, api);
  const linked = !!state?.linked;
  useEffect(() => { if (!pop) save(cellsKey(venue), { cells, layout }); }, [cells, layout, pop, venue]);
  useEffect(() => save("jt.ind", indicators), [indicators]);
  useEffect(() => save("jt.size", { mode: draft.mode, riskPct: draft.riskPct }), [draft.mode, draft.riskPct]);

  const own = !!state?.own, online = !!state?.online;
  const symbols = useMemo(() => state?.symbols ?? [], [state?.symbols]);
  const watch = useMemo(() => state?.watch ?? [], [state?.watch]);
  const positions = useMemo(() => state?.positions ?? [], [state?.positions]);
  const orders = useMemo(() => state?.orders ?? [], [state?.orders]);
  const commands = useMemo(() => state?.commands ?? [], [state?.commands]);
  const sym = symbols.find((s) => s.s === symbol);
  const digits = sym?.digits ?? 2;
  const balance = state?.account?.balance;

  // first visit: open the first chart there is, on every chart that has none
  useEffect(() => {
    if (!linked || cells.every((c) => c.symbol)) return;
    const firstSymbol = cells.find((c) => c.symbol)?.symbol ?? watch[0] ?? positions[0]?.symbol ?? symbols[0]?.s;
    if (firstSymbol) setCells((cs) => cs.map((c) => (c.symbol ? c : { ...c, symbol: firstSymbol })));
  }, [linked, cells, watch, positions, symbols]);

  // live candles: the chart being worked on gets them with the page's own poll, the other charts with one extra call
  const others = useMemo(() => (chartsOn ? cells.slice(0, count).filter((c, i) => i !== active && c.symbol).map((c) => ({ s: c.symbol as string, tf: c.tf })) : []), [cells, count, active, chartsOn]);
  const othersKey = others.map((o) => `${o.s}|${o.tf}`).join(",");
  const tails = usePolled(linked && others.length ? () => api.tails(others) : null, 1000, `${linked}|${othersKey}`);
  const tailFor = (c: Cell, i: number) => (i === active ? (stateFor === `${c.symbol}|${c.tf}` ? state?.tail : undefined) : tails.data?.[`${c.symbol}|${c.tf}`]);

  // closed trades: MT5 uploads them a little after a trade closes, so look again shortly after the open trades change
  const histOn = linked && own;
  const histPoll = usePolled(histOn ? () => api.history(300) : null, 10000, `h${histOn}`);
  const history = histPoll.data, refreshHistory = histPoll.refresh, openCount = positions.length;
  useEffect(() => { if (!histOn) return; const t = setTimeout(refreshHistory, 3000); return () => clearTimeout(t); }, [histOn, openCount, refreshHistory]);
  const eaOk = versionAtLeast(state?.account?.ea_version, HISTORY_EA);
  // auto trades of a strategy, by ticket: fetched again whenever one more opens
  const autoDone = commands.filter((c) => c.kind === "auto" && c.status === "done").length;
  const autoPoll = usePolled(histOn ? () => api.autoTickets() : null, 60000, `a${histOn}|${autoDone}`);
  const autoTag = useCallback((ticket: number | null | undefined) => autoTagOf(ticket, autoPoll.data ?? {}, commands), [autoPoll.data, commands]);

  // alerts and what they sent
  const alertsPoll = usePolled(linked ? () => api.alerts() : null, 4000, `a${linked}`);
  const noticesPoll = usePolled(linked ? () => api.notices() : null, 5000, `n${linked}`);
  const alertList = useMemo(() => (alertsPoll.data?.alerts ?? []).filter((a) => a.status === "active"), [alertsPoll.data]);
  const seenNotice = useRef<number | null>(null);
  const refreshAlerts = alertsPoll.refresh, quiet = !!pop;
  useEffect(() => {
    const list = noticesPoll.data;
    if (!list) return;
    const top = list.reduce((m, n) => Math.max(m, n.id), 0), seen = seenNotice.current;
    seenNotice.current = Math.max(top, seen ?? 0);
    if (seen == null) return;   // what was sent before this page opened is on the Alerts page, not in a toast
    const fresh = list.filter((n) => n.id > seen);
    if (!fresh.length) return;
    setToasts((t) => [...fresh, ...t].slice(0, 3));
    if (!quiet) beep();   // one window makes the sound, not every window that is open
    refreshAlerts();
  }, [noticesPoll.data, refreshAlerts, quiet]);
  useEffect(() => { if (!toasts.length) return; const t = setTimeout(() => setToasts([]), 30_000); return () => clearTimeout(t); }, [toasts]);

  // full screen: the charts alone, as many as are open
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void root.current?.requestFullscreen?.().catch(() => setFlash("The browser did not allow full screen."));
  };
  const openWindow = (params: Record<string, string>, name: string, w: number, h: number) => {
    const q = new URLSearchParams(window.location.search);
    for (const k of ["pop", "s", "tf", "tab", "hit"]) q.delete(k);
    for (const [k, v] of Object.entries(params)) q.set(k, v);
    const path = window.location.pathname === "/terminal" ? "/terminal/window" : window.location.pathname;
    const win = window.open(`${path}?${q}`, name, `popup=yes,width=${w},height=${h}`);
    if (!win) setFlash("The browser blocked the new window. Allow pop-ups for J and try again.");
    return win;
  };

  const chan = useRef<BroadcastChannel | null>(null), onMsg = useRef<(m: PanelMsg) => void>(() => {});
  const pingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), panelWin = useRef<Window | null>(null);
  const tell = (m: PanelMsg) => { try { chan.current?.postMessage(m); } catch { /* the other window is gone */ } };
  const popKind = pop?.kind ?? null;
  useEffect(() => {
    if (popKind === "chart" || typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(PANELS_CHANNEL); chan.current = ch;
    ch.onmessage = (e) => { const m = readPanelMsg(e.data); if (m) onMsg.current(m); };
    if (popKind === "panel") {
      const bye = () => ch.postMessage({ t: "bye" });
      ch.postMessage({ t: "here" });
      window.addEventListener("pagehide", bye);
      return () => { window.removeEventListener("pagehide", bye); bye(); ch.close(); chan.current = null; };
    }
    // the main page asks when it opens and whenever it comes back in front; no answer means no panels window
    const ask = () => { ch.postMessage({ t: "ping" }); clearTimeout(pingTimer.current); pingTimer.current = setTimeout(() => { setPanelOut(false); setDockHere(false); }, 900); };
    const seen = () => { if (document.visibilityState === "visible") ask(); };
    // a window this page opened can be watched directly, for the case where it closed without a word
    const closedCheck = setInterval(() => { if (panelWin.current?.closed) { panelWin.current = null; ask(); } }, 1000);
    ask(); window.addEventListener("focus", ask); document.addEventListener("visibilitychange", seen);
    return () => { clearInterval(closedCheck); clearTimeout(pingTimer.current); window.removeEventListener("focus", ask); document.removeEventListener("visibilitychange", seen); ch.close(); chan.current = null; };
  }, [popKind]);

  // drawings: kept per symbol, loaded when a chart of that symbol opens, saved a moment after the last stroke
  const loadedDraw = useRef(new Set<string>()), pendingDraw = useRef(new Map<string, Drawing[]>()), saveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const openSymbols = useMemo(() => [...new Set(cells.slice(0, count).map((c) => c.symbol).filter((s): s is string => !!s))], [cells, count]);
  const openRef = useRef(openSymbols); openRef.current = openSymbols;
  const fetchDrawings = useCallback((list: string[], again: boolean) => {
    for (const s of list) {
      if (pendingDraw.current.has(s) || (!again && loadedDraw.current.has(s))) continue;
      loadedDraw.current.add(s);
      api.drawings(s).then((items) => { if (!pendingDraw.current.has(s)) setDrawn((d) => ({ ...d, [s]: items })); }).catch(() => { loadedDraw.current.delete(s); });
    }
  }, [api]);
  const openKey = openSymbols.join(",");
  useEffect(() => { if (linked && chartsOn) fetchDrawings(openRef.current, false); }, [linked, chartsOn, openKey, fetchDrawings]);
  const flushDraw = useCallback((s: string) => {
    const items = pendingDraw.current.get(s);
    clearTimeout(saveTimers.current.get(s)); saveTimers.current.delete(s);
    if (!items) return;
    pendingDraw.current.delete(s);
    api.saveDrawings(s, items).catch((e) => setFlash(e instanceof Error ? e.message : "The drawing was not saved."));
  }, [api]);
  // every change to a symbol's drawings can be taken back, newest first (kept for as long as the page is open)
  const undone = useRef(new Map<string, Drawing[][]>());
  const [undoable, setUndoable] = useState<Record<string, number>>({});
  const onDraw = (s: string | null, items: Drawing[], back = false) => {
    if (!s) return;
    if (!back) {
      const stack = undone.current.get(s) ?? [];
      stack.push(drawn[s] ?? []); if (stack.length > 60) stack.shift();
      undone.current.set(s, stack);
    }
    setUndoable((u) => ({ ...u, [s]: undone.current.get(s)?.length ?? 0 }));
    setDrawn((d) => ({ ...d, [s]: items }));
    pendingDraw.current.set(s, items);
    clearTimeout(saveTimers.current.get(s));
    saveTimers.current.set(s, setTimeout(() => flushDraw(s), 700));
  };
  useEffect(() => {
    const flushAll = () => { for (const s of Array.from(pendingDraw.current.keys())) flushDraw(s); };
    // another window may have drawn on the same symbol: look again when this one is back in front
    const again = () => { if (linked && chartsOn) fetchDrawings(openRef.current, true); };
    window.addEventListener("pagehide", flushAll); window.addEventListener("focus", again);
    return () => { window.removeEventListener("pagehide", flushAll); window.removeEventListener("focus", again); flushAll(); };
  }, [flushDraw, fetchDrawings, linked, chartsOn]);

  const run = useCallback(async (fn: () => Promise<string>) => {
    setFlash(null);
    try { const id = await fn(); setLastId(id); refresh(); return true; } catch (e) { setFlash(e instanceof Error ? e.message : "Not sent."); return false; }
  }, [refresh]);

  const last = useMemo(() => commands.find((c) => c.id === lastId) ?? null, [commands, lastId]);
  const sendDraft = async (lots: number) => {
    if (!symbol) return;
    await run(() => api.order({ symbol, side: draft.side, type: draft.type, lots, price: draft.type === "market" ? null : draft.price, sl: draft.sl, tp: draft.tp }));
  };
  const setLeverage = async (leverage: number) => { if (symbol) await run(() => api.leverage(symbol, leverage)); };
  const modifyPos = (p: Position, sl: number | null, tp: number | null) => {
    const q = symbols.find((x) => x.s === p.symbol), now = q?.live ? (p.side === "buy" ? q.bid : q.ask) : null;
    const bad = levelProblem(p.side, now ?? p.price_current, sl, tp);
    if (bad) { setFlash(bad); return; }
    void run(() => api.modify(p.ticket, sl, tp));
  };
  const modifyOrd = (o: PendingOrder, sl: number | null, tp: number | null, price: number | null) => {
    const bad = levelProblem(o.type.startsWith("buy") ? "buy" : "sell", price ?? o.price, sl, tp);
    if (bad) { setFlash(bad); return; }
    void run(() => api.modify(o.ticket, sl, tp, price ?? o.price));
  };
  const closePos = (p: Position, lots: number | null) => void run(() => api.close(p.ticket, lots));
  const cancelOrd = (o: PendingOrder) => void run(() => api.cancel(o.ticket));
  // Prices typed for one symbol mean nothing on another: every switch of chart clears them.
  const clearLevels = () => setDraft((d) => ({ ...d, price: null, sl: null, tp: null }));
  const setCell = (i: number, patch: Partial<Cell>) => setCells((cs) => cs.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  const pick = (s: string) => { if (s !== symbol) clearLevels(); setCell(active, { symbol: s }); setShown(null); setFocus(null); if (panelOnly) tell({ t: "pick", symbol: s }); };
  const activate = (i: number) => { if (i === active) return; if (cells[i].symbol !== symbol) clearLevels(); setActiveIdx(i); setTool("none"); };
  const changeLayout = (n: Layout) => { setLayout(n); if (activeIdx >= n) activate(0); };

  // lines on each chart: that symbol's trades, orders and alerts, changes still on their way to MT5, and (on the
  // chart being worked on) the ticket's draft
  const cellLines = useMemo<ChartLine[][]>(() => cells.slice(0, count).map((cell, i) => {
    const s = cell.symbol, q = symbols.find((x) => x.s === s);
    if (!s) return [];
    // the distance to a level, signed as a result: pips on MT5, percent of the entry on Bybit
    const out: ChartLine[] = [], move = (base: number | null | undefined, dist: number) => fmtMove(unit, moveFor(unit, q, base, dist)) || undefined;
    for (const p of positions.filter((x) => x.symbol === s)) {
      const busy = commands.some((c) => c.ticket === p.ticket && isBusy(c));
      out.push({ id: `pos:${p.ticket}:open`, price: p.price_open, tone: "entry", label: `${p.side === "buy" ? "Buy" : "Sell"} ${p.volume}`, note: p.price_current != null ? move(p.price_open, p.side === "buy" ? p.price_current - p.price_open : p.price_open - p.price_current) : undefined });
      if (p.liq != null && p.liq > 0) out.push({ id: `pos:${p.ticket}:liq`, price: p.liq, tone: "liq", label: "Liquidation", note: move(p.price_open, -Math.abs(p.price_open - p.liq)) });
      if (p.sl != null) out.push({ id: `pos:${p.ticket}:sl`, price: p.sl, tone: "sl", label: "Stop", draggable: own && !busy, note: move(p.price_open, p.side === "buy" ? p.sl - p.price_open : p.price_open - p.sl) });
      if (p.tp != null) out.push({ id: `pos:${p.ticket}:tp`, price: p.tp, tone: "tp", label: "Target", draggable: own && !busy, note: move(p.price_open, p.side === "buy" ? p.tp - p.price_open : p.price_open - p.tp) });
    }
    for (const o of orders.filter((x) => x.symbol === s)) {
      const busy = commands.some((c) => c.ticket === o.ticket && isBusy(c)), side = o.type.startsWith("buy") ? "Buy" : "Sell";
      out.push({ id: `ord:${o.ticket}:price`, price: o.price, tone: "entry", label: `${side} ${o.type.includes("limit") ? "limit" : "stop"} ${o.volume}`, draggable: own && !busy });
      if (o.sl != null) out.push({ id: `ord:${o.ticket}:sl`, price: o.sl, tone: "sl", label: "Order stop", draggable: own && !busy });
      if (o.tp != null) out.push({ id: `ord:${o.ticket}:tp`, price: o.tp, tone: "tp", label: "Order target", draggable: own && !busy });
    }
    for (const c of commands.filter((x) => x.symbol === s && x.kind === "modify" && isBusy(x))) {
      if (c.sl != null) out.push({ id: `cmd:${c.id}:sl`, price: c.sl, tone: "ghost", label: "Stop, sending" });
      if (c.tp != null) out.push({ id: `cmd:${c.id}:tp`, price: c.tp, tone: "ghost", label: "Target, sending" });
    }
    for (const a of alertList.filter((x) => x.symbol === s)) out.push({ id: `alert:${a.id}`, price: a.price, tone: "alert", label: "Alert", draggable: true, note: a.note ?? undefined });
    if (own && i === active) {
      const entry = draft.type === "market" ? (draft.side === "buy" ? q?.ask : q?.bid) ?? null : draft.price;
      if (draft.type !== "market" && draft.price != null) out.push({ id: "draft:price", price: draft.price, tone: "entry", label: `New ${draft.side} ${draft.type}`, draggable: true });
      if (draft.sl != null) out.push({ id: "draft:sl", price: draft.sl, tone: "sl", label: "New stop", draggable: true, note: entry != null ? move(entry, -Math.abs(entry - draft.sl)) : undefined });
      if (draft.tp != null) out.push({ id: "draft:tp", price: draft.tp, tone: "tp", label: "New target", draggable: true, note: entry != null ? move(entry, Math.abs(draft.tp - entry)) : undefined });
    }
    return out;
  }), [cells, count, active, symbols, positions, orders, commands, alertList, draft, own, unit]);

  // trades on each chart: an arrow where every open trade started, and the closed trades of that symbol
  const cellTrades = useMemo<ChartTrade[][]>(() => cells.slice(0, count).map((cell) => {
    const s = cell.symbol;
    if (!s) return [];
    const out: ChartTrade[] = [];
    if (histMarks || focus?.deal != null) {
      const closed = (history ?? []).filter((t) => t.symbol === s && (histMarks || t.deal === focus?.deal)).slice(0, 40).reverse();
      for (const t of closed) { const v = closedMove(unit, t); out.push({ id: `h${t.deal}`, side: t.side, openT: (t.opened_at ?? 0) > 0 ? t.opened_at : null, openP: t.price_open, closeT: t.closed_at, closeP: t.price_close, text: v == null ? undefined : fmtMove(unit, v), tone: v == null || v === 0 ? "flat" : v > 0 ? "up" : "down" }); }
    }
    for (const p of positions) if (p.symbol === s) out.push({ id: `p${p.ticket}`, side: p.side, openT: p.opened_at, openP: p.price_open });
    return out;
  }), [cells, count, positions, history, histMarks, focus?.deal, unit]);

  // every open trade, whether J, MT5 or another EA opened it, drawn as a long or short position box, and the closed
  // trades on the chart likewise
  const cellPositions = useMemo<ChartPosition[][]>(() => cells.slice(0, count).map((cell) => {
    const s = cell.symbol, q = symbols.find((x) => x.s === s), pip = pipSizeOf(q ?? (s ? { s, digits: null } : undefined));
    if (!s) return [];
    const out: ChartPosition[] = positions.filter((p) => p.symbol === s).map((p) => ({
      id: `p${p.ticket}`, side: p.side, openT: p.opened_at, entry: p.price_open, sl: p.sl, tp: p.tp, pip, unit,
      now: p.price_current ?? (p.side === "buy" ? q?.bid : q?.ask) ?? null, slLine: `pos:${p.ticket}:sl`, tpLine: `pos:${p.ticket}:tp`,
    }));
    // closed trades shown on the chart (History switch, or the one picked in History) end their box on the closing candle
    if (histMarks || focus?.deal != null) {
      for (const t of (history ?? []).filter((x) => x.symbol === s && (histMarks || x.deal === focus?.deal) && (x.sl != null || x.tp != null) && (x.opened_at ?? 0) > 0).slice(0, 40))
        out.push({ id: `h${t.deal}`, side: t.side, openT: t.opened_at, closeT: t.closed_at, entry: t.price_open, sl: t.sl, tp: t.tp, now: t.price_close, pip: pipSizeOf({ s: t.symbol, digits: t.digits ?? 5 }), unit });
    }
    return out;
  }), [cells, count, positions, symbols, history, histMarks, focus?.deal, unit]);

  const onMove = (s: string | null) => (id: string, price: number) => {
    const [kind, ref, part] = id.split(":"), p = snapPrice(price, symbols.find((x) => x.s === s));
    if (kind === "draft") { setDraft((d) => ({ ...d, [ref === "price" ? "price" : ref]: p })); return; }
    if (kind === "alert") { api.alertMove(ref, p).then(refreshAlerts).catch((e) => setFlash(e instanceof Error ? e.message : "The alert was not moved.")); return; }
    const ticket = Number(ref);
    if (kind === "pos") { const x = positions.find((v) => v.ticket === ticket); if (x) modifyPos(x, part === "sl" ? p : x.sl, part === "tp" ? p : x.tp); }
    if (kind === "ord") { const x = orders.find((v) => v.ticket === ticket); if (x) modifyOrd(x, part === "sl" ? p : x.sl, part === "tp" ? p : x.tp, part === "price" ? p : null); }
  };

  const setWatch = async (list: string[]) => { try { await api.setWatch(list); refresh(); } catch (e) { setFlash(e instanceof Error ? e.message : "Not saved."); } };
  const toggleWatch = (s: string) => setWatch(watch.includes(s) ? watch.filter((w) => w !== s) : [...watch, s]);

  // the scanner: fetch closed candles for each watched symbol on the chosen timeframe, three at a time, and look for shapes
  const scanRun = useRef(0);
  const startScan = async () => {
    const run = ++scanRun.current, list = watch.slice(), stf = scan.tf, hits: ScanHit[] = [], missing: string[] = [];
    setShown(null); setScan((s) => ({ ...s, running: true, done: 0, total: list.length, hits: [], missing: [], at: null }));
    let next = 0;
    const worker = async () => {
      while (next < list.length && scanRun.current === run) {
        const s = list[next++];
        let got = await api.candles(s, stf, 400).catch(() => null);
        for (let i = 0; got?.pending && i < 20 && scanRun.current === run; i++) { await wait(1000); got = await api.candles(s, stf, 400).catch(() => null); }
        if (scanRun.current !== run) return;
        const closed = (got?.bars ?? []).slice(0, -1);   // the last bar is still forming: shapes are read from closed bars only
        if (closed.length < 60) missing.push(s);
        else for (const p of scanPatterns(closed)) hits.push({ symbol: s, tf: stf, pattern: p, closedBars: closed.length });
        setScan((v) => ({ ...v, done: v.done + 1, hits: hits.slice() }));
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (scanRun.current === run) setScan((v) => ({ ...v, running: false, hits: hits.slice(), missing, at: Date.now() }));
  };
  // a pick in a list under the charts: the chart takes that symbol, moves to that stretch of candles, and comes into view
  const openHit = (h: ScanHit) => {
    if (h.symbol !== symbol) clearLevels();
    const pts = h.pattern.points;
    setCell(active, { symbol: h.symbol, tf: h.tf }); setShown(h);
    if (pts.length) setFocus({ symbol: h.symbol, tf: h.tf, from: pts[0].t, to: pts[pts.length - 1].t, n: Date.now() });
    reveal("jt-charts");
    if (panelOnly) tell({ t: "hit", hit: h });
  };
  const openTrade = (t: ClosedTrade) => {
    if (t.symbol !== symbol) clearLevels();
    setCell(active, { symbol: t.symbol }); setShown(null);
    setFocus({ symbol: t.symbol, tf: null, from: t.opened_at ?? t.closed_at, to: t.closed_at, n: Date.now(), deal: t.deal });
    reveal("jt-charts");
    if (panelOnly) tell({ t: "trade", trade: t });
  };
  const setMarks = (on: boolean) => { setHistMarks(on); save("jt.histMarks", on); if (panelOnly) tell({ t: "marks", on }); };

  // the two windows: the panels window says it is there, the main page answers by leaving its own panels out
  const dockAway = !pop && panelOut && !dockHere;
  const minimise = (on: boolean) => { setDockMin(on); save("jt.dockMin", on); };
  /** Open one of the panels, wherever they are: here (opened up again if they were minimised) or in their own window. */
  const showTab = (t: Tab, at?: { symbol: string; price: number }, bringIntoView = false) => {
    setTab(t); if (dockMin) minimise(false);
    if (at) setSeed({ ...at, n: Date.now() });
    if (dockAway) tell({ t: "tab", tab: t, ...(at ? { seed: at } : {}) });
    else if (bringIntoView) setTimeout(() => reveal("jt-dock"), 0);
  };
  onMsg.current = (m) => {
    if (panelOnly) {
      if (m.t === "ping") tell({ t: "here" });
      if (m.t === "tab" && (TABS as readonly string[]).includes(m.tab)) { setTab(m.tab as Tab); if (m.seed) setSeed({ ...m.seed, n: Date.now() }); }
      return;
    }
    if (m.t === "here") { clearTimeout(pingTimer.current); setPanelOut(true); }
    if (m.t === "bye") { setPanelOut(false); setDockHere(false); }
    if (m.t === "pick") pick(m.symbol);
    if (m.t === "hit") { const h = m.hit as ScanHit; if (isTf(h.tf)) openHit(h); }
    if (m.t === "trade") openTrade(m.trade as ClosedTrade);
    if (m.t === "marks") setHistMarks(m.on);
  };
  const openNotice = (n: Notice) => {
    setToasts((t) => t.filter((x) => x.id !== n.id));
    if (!n.symbol) return;
    if (n.symbol !== symbol) clearLevels();
    setCell(active, { symbol: n.symbol, ...(isTf(n.tf) ? { tf: n.tf } : {}) });
  };

  const frame = pop ? "h-dvh" : "min-h-full lg:h-full lg:min-h-0";
  if (error && !state) return <div className="p-6 text-[15px] text-muted" role="alert">{/no terminal access/i.test(error) ? "The terminal is not switched on for your account." : `Could not load the terminal: ${error}`}</div>;
  if (!state) return <div className={`grid place-items-center text-[14px] text-muted ${pop ? "h-dvh" : "h-full"}`}>Loading the terminal…</div>;
  if (!state.linked) return <div className="jt mx-auto max-w-[720px] p-5">{switcher ? <div className="mb-5">{switcher}</div> : null}<LinkSteps api={api} online={false} account={undefined} onChanged={refresh} preview={previewCode} /></div>;

  const busyCount = commands.filter(isBusy).length;
  const tabs: { key: Tab; label: string; small?: boolean }[] = [
    ...(own ? [{ key: "trade" as const, label: "Trade", small: true }] : []),
    { key: "watchlist", label: "Watchlist", small: true },
    ...(own ? [{ key: "positions" as const, label: `Trades${positions.length ? ` ${positions.length}` : ""}` }, { key: "orders" as const, label: `Orders${orders.length ? ` ${orders.length}` : ""}` }, { key: "history" as const, label: "History" }, { key: "activity" as const, label: busyCount ? "Activity…" : "Activity" }] : []),
    { key: "alerts", label: `Alerts${alertList.length ? ` ${alertList.length}` : ""}` },
    { key: "scanner", label: `Scanner${scan.hits.length ? ` ${scan.hits.length}` : ""}` },
    { key: "settings", label: own ? "Settings" : bybit ? "Link Bybit" : "Link MT5" },
  ];
  const tabOn = tabs.some((t) => t.key === tab) ? tab : own ? "positions" : "scanner";
  const narrowOnly = panelOnly ? "" : "lg:hidden";   // the ticket and the watchlist have their own columns on a wide page
  const ticket = own ? <Ticket sym={sym} draft={draft} setDraft={setDraft} settings={state.settings} balance={balance} online={online} last={last} onSend={sendDraft} error={flash} onLeverage={bybit ? setLeverage : undefined} /> : null;
  const watchlist = <Watchlist symbols={symbols} watch={watch} current={symbol} hits={scan.hits} canEdit={own} onPick={pick} onRemove={(s) => void toggleWatch(s)} onAdd={() => setPicker(true)} />;
  const emptyText = own ? "Add a symbol to the watchlist to open its chart." : "Pick a symbol from the watchlist.";
  const items = symbol ? drawn[symbol] ?? [] : [];
  const alertHere = () => showTab("alerts", symbol && sym?.bid != null ? { symbol, price: sym.bid } : undefined, true);
  const dockOpen = panelOnly || !dockMin;
  const dockShut = dockAway || !dockOpen;   // the charts take the room the panels gave up
  const sidesOn = chartsOn && !full, sideCls = pop ? "hidden sm:block" : "hidden lg:block";
  const ticketSeen = own && sidesOn && side.ticket && sideFits;
  const flashToast = !!flash && !ticketSeen && (chartsOnly || dockShut);   // the ticket shows it when it is on screen, the panels when they are
  const hitHere = shown && shown.symbol === symbol && fitsTf(shown.tf, tf) ? shown : null;
  const closeShape = () => {
    setShown(null);
    if (pop?.kind !== "chart") return;
    const u = new URL(window.location.href); u.searchParams.delete("hit"); window.history.replaceState(null, "", u);   // so a reload does not bring it back
  };
  const gridShape = count === 1 ? "grid-cols-1 grid-rows-1" : count === 2 ? "grid-cols-1 grid-rows-2 @3xl:grid-cols-2 @3xl:grid-rows-1" : "grid-cols-2 grid-rows-2";

  return (
    <div ref={root} className={`jt flex flex-col bg-black ${full ? "h-full" : frame}`}>
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-2 border-b border-border px-3 py-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="min-w-0 text-[17px] font-semibold tracking-[-0.01em]">
            <Menu width={236} label={symbol ? `${symbol}: choose another symbol` : "Choose a symbol"} className="focus-ring flex max-w-full items-center gap-1 rounded-[7px] text-left"
              button={<><span className="truncate">{symbol ?? "Terminal"}</span><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-muted" aria-hidden><path d="M2 3.5l3 3 3-3" /></svg></>}>
              {(close) => (
                <>
                  {watch.length === 0 ? <p className="px-2.5 py-2 text-[13px] font-normal text-muted">The watchlist is empty.</p> : null}
                  {watch.map((w) => { const q = symbols.find((x) => x.s === w); return (
                    <button key={w} type="button" role="menuitemradio" aria-checked={w === symbol} onClick={() => { pick(w); close(); }}
                      className={`focus-ring flex w-full items-center justify-between gap-3 rounded-[9px] px-2.5 py-2 text-left text-[14px] font-normal ${w === symbol ? "bg-surface-2" : "hover:bg-surface-2"}`}>
                      <span className="truncate">{w}</span><span className="font-mono text-[12px] tabular text-muted">{fmtPrice(q?.bid, q?.digits)}</span></button>
                  ); })}
                  {own ? <button type="button" onClick={() => { close(); setPicker(true); }} className="focus-ring mt-1 w-full rounded-[9px] border-t border-border px-2.5 py-2 text-left text-[13px] font-normal text-muted hover:text-text">Add symbols…</button> : null}
                </>
              )}
            </Menu>
          </h1>
          {sym ? <span className="font-mono text-[13px] tabular text-muted"><span className={sym.live ? "text-text" : ""}>{fmtPrice(sym.bid, digits)}</span> / {fmtPrice(sym.ask, digits)}</span> : null}
        </div>
        {chartsOn ? (
          <>
            <div className="flex gap-0.5 overflow-x-auto [scrollbar-width:none]" role="group" aria-label="Timeframe">
              {TIMEFRAMES.map((t) => <button key={t} type="button" aria-pressed={tf === t} onClick={() => setCell(active, { tf: t })} className={`focus-ring h-8 shrink-0 rounded-[9px] px-2 text-[13px] ${tf === t ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>{t}</button>)}
            </div>
            <Menu className={headBtn} button={`Indicators${indicators.length ? ` ${indicators.length}` : ""}`}>
              {() => INDICATORS.map((i) => { const on = indicators.includes(i.key); return (
                <button key={i.key} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => setIndicators(on ? indicators.filter((k) => k !== i.key) : [...indicators, i.key])}
                  className="focus-ring flex w-full items-center justify-between rounded-[9px] px-2.5 py-2 text-left text-[14px] hover:bg-surface-2"><span>{i.label}</span><span className={`text-[12px] ${on ? "text-buy" : "text-muted"}`}>{on ? "On" : i.pane ? "Own pane" : ""}</span></button>
              ); })}
            </Menu>
            <DrawTools tool={tool} onTool={setTool} color={color} onColor={setColor} count={items.length} canUndo={!!symbol && (undoable[symbol] ?? 0) > 0} onUndo={() => { const prev = symbol ? undone.current.get(symbol)?.pop() : undefined; if (prev) onDraw(symbol, prev, true); }} onClear={() => onDraw(symbol, [])} />
            {!chartsOnly ? <button type="button" onClick={alertHere} disabled={!symbol} className={`${headBtn} disabled:opacity-40`}>Alert</button> : null}
            <div className="flex items-center gap-0.5">
              <div className="hidden items-center gap-0.5 md:flex" role="group" aria-label="Charts on screen">
                {([1, 2, 4] as const).map((n) => (
                  <button key={n} type="button" aria-pressed={layout === n} aria-label={n === 1 ? "One chart" : `${n} charts`} title={n === 1 ? "One chart" : `${n} charts`} onClick={() => changeLayout(n)} className={iconBtn(layout === n)}>
                    <svg {...ico}>{n === 1 ? <rect x="2.5" y="3" width="11" height="10" rx="1.5" /> : n === 2 ? <><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M8 3v10" /></> : <><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M8 3v10M2.5 8h11" /></>}</svg>
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setShareIdx(active)} disabled={!symbol} aria-label="Share this chart as a picture" title="Share as a picture" className={`${iconBtn()} disabled:opacity-40`}>
                <svg {...ico}><path d="M8 10V2.5M5.2 5L8 2.2 10.8 5M3 9.5v3a1 1 0 001 1h8a1 1 0 001-1v-3" /></svg>
              </button>
              <button type="button" onClick={() => openWindow({ pop: "chart", s: symbol ?? "", tf, ...(hitHere ? { hit: JSON.stringify(hitHere) } : {}) }, `jt-chart-${Date.now()}`, 1200, 720)} aria-label="Open this chart in a new window" title="New window" className={`${iconBtn()} hidden md:grid`}>
                <svg {...ico}><rect x="2" y="5" width="9" height="8.5" rx="1.5" /><path d="M5.5 5V3.5a1 1 0 011-1H13a1 1 0 011 1V10a1 1 0 01-1 1h-2" /></svg>
              </button>
              {document.fullscreenEnabled ? (
                <button type="button" onClick={toggleFull} aria-label={full ? "Leave full screen" : count > 1 ? `Show the ${count} charts on the full screen` : "Show the chart on the full screen"} title={full ? "Leave full screen" : "Full screen"} className={iconBtn(full)}>
                  <svg {...ico}>{full ? <path d="M6 2.5V6H2.5M10 2.5V6h3.5M6 13.5V10H2.5M10 13.5V10h3.5" /> : <path d="M2.5 6V2.5H6M13.5 6V2.5H10M2.5 10v3.5H6M13.5 10v3.5H10" />}</svg>
                </button>
              ) : null}
              {sidesOn ? (
                <div className={`items-center gap-0.5 ${pop ? "hidden sm:flex" : "hidden lg:flex"}`} role="group" aria-label="Beside the charts">
                  <button type="button" aria-pressed={side.watch} onClick={() => toggleSide("watch")} aria-label={side.watch ? "Hide the watchlist" : "Show the watchlist"} title={side.watch ? "Hide the watchlist" : "Show the watchlist"} className={iconBtn(side.watch)}>
                    <svg {...ico}><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M6.5 3v10" /><path d="M4.5 6v4" strokeWidth="2.2" /></svg>
                  </button>
                  {own ? (
                    <button type="button" aria-pressed={side.ticket} onClick={() => toggleSide("ticket")} aria-label={side.ticket ? "Hide the order ticket" : "Show the order ticket"} title={side.ticket ? "Hide the order ticket" : "Show the order ticket"} className={iconBtn(side.ticket)}>
                      <svg {...ico}><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M9.5 3v10" /><path d="M11.5 6v4" strokeWidth="2.2" /></svg>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </>
        ) : null}
        <div className="ml-auto flex items-center gap-3 text-[13px]">
          {pop ? null : switcher}
          <span className="flex items-center gap-1.5" role="status"><span className={`h-2 w-2 rounded-full ${online ? "bg-buy" : "bg-sell"}`} aria-hidden /><span className={online ? "text-muted" : "text-sell"}>{online ? (own ? `${eaName} online` : "Live prices") : `${eaName} offline`}</span></span>
        </div>
      </header>
      {!online ? <p className="shrink-0 border-b border-border bg-surface px-3 py-2 text-[13px] text-muted">{own ? `${eaName} is not answering. Prices are frozen and no order can be sent until the EA is running again.` : "The price feed is offline right now."}</p> : null}
      {own && online && state.settings && !state.settings.trading_enabled && !chartsOnly ? (
        <p className="shrink-0 border-b border-border bg-surface px-3 py-2 text-[13px] text-muted">New trades from J are off. <button type="button" className="focus-ring rounded text-text underline decoration-border underline-offset-4" onClick={() => showTab("settings", undefined, true)}>Open settings</button> to switch them on.</p>
      ) : null}
      <div className={`flex min-h-0 flex-1 flex-col ${pop ? "sm:flex-row" : "lg:flex-row"}`}>
        {sidesOn && side.watch ? <aside className={`${sideCls} w-[224px] shrink-0 border-r border-border`} aria-label="Watchlist">{watchlist}</aside> : null}
        <div className="flex min-w-0 flex-1 flex-col">
          {chartsOn ? (
            <div id="jt-charts" className={`@container relative scroll-mt-24 ${chartsOnly ? "min-h-0 flex-1" : dockShut ? `${count > 1 ? "min-h-[78vh]" : "min-h-[52vh]"} flex-1 lg:min-h-0` : `${count > 1 ? "h-[78vh]" : "h-[52vh]"} min-h-[300px] shrink-0 lg:h-auto lg:min-h-0 lg:flex-1`}`}>
              <div className={`absolute inset-0 grid gap-px bg-border ${gridShape}`}>
                {cells.slice(0, count).map((cell, i) => {
                  const q = symbols.find((x) => x.s === cell.symbol);
                  return (
                    <ChartCell key={i} api={api} cell={cell} linked={linked} sym={q} tail={tailFor(cell, i)} indicators={indicators} lines={cellLines[i] ?? []} onMove={onMove(cell.symbol)}
                      pattern={shown && shown.symbol === cell.symbol && fitsTf(shown.tf, cell.tf) ? shown.pattern : null} patternTf={shown?.tf} onPatternClose={closeShape}
                      focus={focus && focus.symbol === cell.symbol && (focus.tf == null || focus.tf === cell.tf) ? focus : null} trades={cellTrades[i] ?? []} positions={cellPositions[i] ?? []}
                      drawings={cell.symbol ? drawn[cell.symbol] ?? [] : []} onDraw={(next) => onDraw(cell.symbol, next)} tool={tool} color={color} onToolDone={() => setTool("none")}
                      active={i === active} multi={count > 1} onActivate={() => activate(i)} emptyText={emptyText} sharing={shareIdx === i} onShareClose={() => setShareIdx(null)} unit={unit} />
                  );
                })}
              </div>
            </div>
          ) : null}
          {dockAway && !chartsOnly ? (
            <section id="jt-dock" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-3 py-1.5" aria-label="Trades, orders and tools">
              <p className="min-w-0 flex-1 text-[13px] text-muted">Trades, orders and tools are open in their own window.</p>
              <button type="button" onClick={() => setDockHere(true)} className={headBtn}>Show them here too</button>
            </section>
          ) : !chartsOnly ? (
            <section id="jt-dock" className={panelOnly ? "flex min-h-0 flex-1 flex-col" : `flex shrink-0 flex-col border-t border-border ${dockOpen ? "lg:h-[272px]" : ""}`} aria-label="Trades, orders and tools">
              <div className={`flex shrink-0 items-center ${dockOpen ? "border-b border-border" : ""}`}>
                <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto px-2 py-1.5 [scrollbar-width:none]" role="tablist">
                  {tabs.map((t) => <button key={t.key} type="button" role="tab" aria-selected={dockOpen && tabOn === t.key} onClick={() => showTab(t.key)}
                    className={`focus-ring h-8 shrink-0 rounded-[9px] px-3 text-[13px] ${t.small ? narrowOnly : ""} ${dockOpen && tabOn === t.key ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>{t.label}</button>)}
                </div>
                {!pop ? (
                  <div className="mr-2 flex shrink-0 items-center gap-0.5">
                    <button type="button" onClick={() => { const w = openWindow({ pop: "panel", tab: tabOn, s: symbol ?? "" }, "jt-panel", 820, 640); if (w) { panelWin.current = w; setDockHere(false); } }}
                      aria-label="Open these panels in a new window" title="Panels in a new window" className={`${iconBtn()} hidden md:grid`}>
                      <svg {...ico}><rect x="2" y="5" width="9" height="8.5" rx="1.5" /><path d="M5.5 5V3.5a1 1 0 011-1H13a1 1 0 011 1V10a1 1 0 01-1 1h-2" /></svg>
                    </button>
                    <button type="button" onClick={() => minimise(dockOpen)} aria-expanded={dockOpen} aria-controls="jt-dock-body" aria-label={dockOpen ? "Minimise these panels" : "Open these panels"} title={dockOpen ? "Minimise" : "Open"} className={iconBtn()}>
                      <svg {...ico}><path d={dockOpen ? "M4 6l4 4 4-4" : "M4 10l4-4 4 4"} /></svg>
                    </button>
                  </div>
                ) : null}
              </div>
              {dockOpen ? (
              <div id="jt-dock-body" className={`min-h-[220px] ${panelOnly ? "min-h-0 flex-1 overflow-y-auto" : "lg:min-h-0 lg:flex-1 lg:overflow-y-auto"}`} role="tabpanel">
                {tabOn === "trade" ? <div className={`mx-auto max-w-[420px] ${narrowOnly}`}>{ticket}</div> : null}
                {tabOn === "watchlist" ? <div className={narrowOnly}>{watchlist}</div> : null}
                {tabOn === "positions" ? <Positions positions={positions} symbols={symbols} commands={commands} autoTag={autoTag} canAct={online} onPick={pick} onModify={modifyPos} onClose={closePos} /> : null}
                {tabOn === "orders" ? <Orders orders={orders} symbols={symbols} commands={commands} canAct={online} onPick={pick} onModify={modifyOrd} onCancel={cancelOrd} /> : null}
                {tabOn === "history" ? <History trades={history} autoTag={autoTag} symbol={symbol} eaVersion={state.account?.ea_version ?? null} eaOk={eaOk} online={online} onOpen={openTrade} open={focus?.deal ?? null}
                  marks={histMarks} onMarks={setMarks} /> : null}
                {tabOn === "activity" ? <Activity commands={commands} events={state.events ?? []} symbols={symbols} /> : null}
                {tabOn === "alerts" ? <AlertsPanel api={api} data={alertsPoll.data} symbol={symbol} sym={sym} canAdd={!!sym?.live && sym.bid != null} onChanged={refreshAlerts} onPick={pick} seed={seed} /> : null}
                {tabOn === "scanner" ? <Scanner scan={scan} count={watch.length} onTf={(t) => setScan((s) => ({ ...s, tf: t }))} onScan={startScan} onOpen={openHit} open={shown} /> : null}
                {tabOn === "settings" ? (own && state.settings
                  ? <SettingsPanel api={api} settings={state.settings} account={state.account} online={online} onChanged={refresh} />
                  : <div className="p-4"><LinkSteps api={api} online={false} account={undefined} onChanged={refresh} preview={previewCode} /><p className="mt-2 max-w-[60ch] text-[13px] text-muted">Until you link your own MT5 you see the shared price feed and can use the charts and the scanner. Trading needs your own link.</p></div>) : null}
                {flash && tabOn !== "trade" ? <p role="alert" className={`mx-3 my-2 rounded-[12px] border border-sell/50 px-3 py-2 text-[13px] text-sell ${ticketSeen ? "hidden" : ""}`}>{flash}</p> : null}
              </div>
              ) : null}
            </section>
          ) : null}
        </div>
        {own && sidesOn && side.ticket ? <aside className={`${sideCls} w-[292px] shrink-0 overflow-y-auto border-l border-border`} aria-label="Order ticket">{ticket}</aside> : null}
      </div>
      {toasts.length || flashToast ? (
        <div className="fixed bottom-20 right-3 z-40 flex w-[min(340px,calc(100vw-24px))] flex-col gap-2">
          {flashToast ? (
            <div role="alert" className="flex items-start gap-2 rounded-[12px] border border-sell/50 bg-surface px-3 py-2.5 shadow-[0_12px_40px_rgba(0,0,0,0.7)]">
              <p className="min-w-0 flex-1 text-[13px] text-sell">{flash}</p>
              <button type="button" onClick={() => setFlash(null)} className="focus-ring rounded-md text-[12px] text-muted hover:text-text">Close</button>
            </div>
          ) : null}
          {toasts.map((n) => (
            <div key={n.id} role="status" className="flex items-start gap-2 rounded-[12px] border border-[#e8c468]/60 bg-surface px-3 py-2.5 shadow-[0_12px_40px_rgba(0,0,0,0.7)]">
              <button type="button" onClick={() => openNotice(n)} className="focus-ring min-w-0 flex-1 rounded-md text-left">
                <span className="block text-[14px] text-text">{n.title}</span>
                <span className="block break-words text-[13px] leading-snug text-muted">{n.body}</span>
              </button>
              <button type="button" onClick={() => setToasts((t) => t.filter((x) => x.id !== n.id))} className="focus-ring rounded-md text-[12px] text-muted hover:text-text">Close</button>
            </div>
          ))}
        </div>
      ) : null}
      <SymbolPicker open={picker} onClose={() => setPicker(false)} api={api} watch={watch} onToggle={(s) => void toggleWatch(s)} onSet={(list) => void setWatch(list)} />
    </div>
  );
}
