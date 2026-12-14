// J Terminal (web only): the member's own MT5 on a chart. Prices, candles and trades come from the J_Terminal EA;
// every order sent from here shows what MT5 did with it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sheet } from "../../components/ui";
import { api as liveApi, TIMEFRAMES, useCandles, useTerminalState, type TerminalApi, type Tf } from "../../lib/terminal/api";
import { fmtMoney, fmtPrice, isBusy, levelProblem, mergeTail, moneyFor, snapPrice, toBars, type PendingOrder, type Position, type SymbolInfo } from "../../lib/terminal/math";
import { scanPatterns } from "../../lib/terminal/patterns";
import { Chart, INDICATORS, type ChartLine, type IndicatorKey } from "./Chart";
import { Activity, Orders, Positions } from "./Dock";
import { Scanner, patternName, type Scan, type ScanHit } from "./Scanner";
import { LinkSteps, SettingsPanel } from "./Setup";
import { Ticket, emptyDraft, type Draft } from "./Ticket";

const load = <T,>(key: string, fallback: T): T => { try { const v = localStorage.getItem(key); return v == null ? fallback : (JSON.parse(v) as T); } catch { return fallback; } };
const save = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: the choice just does not stick */ } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Tab = "trade" | "positions" | "orders" | "activity" | "scanner" | "watchlist" | "settings";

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

function SymbolPicker({ open, onClose, api, watch, onToggle }: { open: boolean; onClose: () => void; api: TerminalApi; watch: string[]; onToggle: (s: string) => void }) {
  const [all, setAll] = useState<string[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => { if (open) { setQ(""); api.marketWatch().then(setAll).catch(() => setAll([])); } }, [open, api]);
  const list = (all ?? []).filter((s) => s.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 80);
  return (
    <Sheet open={open} onClose={onClose} title="Symbols in your MT5">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search symbols" className="focus-ring h-11 w-full rounded-[12px] border border-border bg-surface-2 px-3 text-[15px] outline-none" />
      <ul className="mt-2 max-h-[46vh] overflow-y-auto">
        {all == null ? <li className="py-4 text-[14px] text-muted">Loading…</li> : list.length === 0 ? <li className="py-4 text-[14px] text-muted">{all.length ? "No symbol matches." : "MT5 has not sent its symbols yet. Symbols shown in MT5's Market Watch appear here."}</li> : null}
        {list.map((s) => { const on = watch.includes(s); return (
          <li key={s}><button type="button" onClick={() => onToggle(s)} aria-pressed={on} className="focus-ring flex w-full items-center justify-between rounded-[10px] px-2 py-2.5 text-left hover:bg-surface-2">
            <span className="text-[15px]">{s}</span><span className={`text-[13px] ${on ? "text-buy" : "text-muted"}`}>{on ? "On the watchlist" : "Add"}</span></button></li>
        ); })}
      </ul>
    </Sheet>
  );
}

export function Terminal({ api = liveApi, previewCode }: { api?: TerminalApi; previewCode?: string }) {
  const [symbol, setSymbol] = useState<string | null>(() => load<string | null>("jt.symbol", null));
  const [tf, setTf] = useState<Tf>(() => { const t = load<string>("jt.tf", "H1"); return (TIMEFRAMES as readonly string[]).includes(t) ? (t as Tf) : "H1"; });
  const [indicators, setIndicators] = useState<IndicatorKey[]>(() => load<IndicatorKey[]>("jt.ind", ["ema20", "ema50"]).filter((k) => INDICATORS.some((i) => i.key === k)));
  const [tab, setTab] = useState<Tab>("positions");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [flash, setFlash] = useState<string | null>(null);
  const [lastId, setLastId] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [indMenu, setIndMenu] = useState(false);
  const [scan, setScan] = useState<Scan>({ tf: "H1", running: false, done: 0, total: 0, hits: [], missing: [], at: null });
  const [shown, setShown] = useState<ScanHit | null>(null);

  const { state, stateFor, error, refresh } = useTerminalState(symbol, tf, api);
  const { bars: loaded, loading, error: barsError } = useCandles(state?.linked ? symbol : null, tf, api);
  useEffect(() => save("jt.symbol", symbol), [symbol]);
  useEffect(() => save("jt.tf", tf), [tf]);
  useEffect(() => save("jt.ind", indicators), [indicators]);

  const own = !!state?.own, online = !!state?.online;
  const symbols = useMemo(() => state?.symbols ?? [], [state?.symbols]);
  const watch = useMemo(() => state?.watch ?? [], [state?.watch]);
  const positions = useMemo(() => state?.positions ?? [], [state?.positions]);
  const orders = useMemo(() => state?.orders ?? [], [state?.orders]);
  const commands = useMemo(() => state?.commands ?? [], [state?.commands]);
  const sym = symbols.find((s) => s.s === symbol);
  const digits = sym?.digits ?? 2, tick = sym?.tick_size || 1 / 10 ** digits;
  const currency = state?.account?.currency;

  // first visit: open the first chart there is
  useEffect(() => {
    if (symbol || !state?.linked) return;
    const first = watch[0] ?? positions[0]?.symbol ?? symbols[0]?.s;
    if (first) setSymbol(first);
  }, [symbol, state?.linked, watch, positions, symbols]);

  // the live candle: the last bars MT5 sends with every poll, laid over what was loaded. Only for the chart they were asked for.
  const tail = stateFor === `${symbol}|${tf}` ? state?.tail : undefined;
  const bars = useMemo(() => (loaded.length && tail?.length ? mergeTail(loaded, toBars(tail)) : loaded), [loaded, tail]);

  const run = useCallback(async (fn: () => Promise<string>) => {
    setFlash(null);
    try { const id = await fn(); setLastId(id); refresh(); return true; } catch (e) { setFlash(e instanceof Error ? e.message : "Not sent."); return false; }
  }, [refresh]);

  const last = useMemo(() => commands.find((c) => c.id === lastId) ?? null, [commands, lastId]);
  const sendDraft = async () => {
    if (!symbol) return;
    await run(() => api.order({ symbol, side: draft.side, type: draft.type, lots: draft.lots, price: draft.type === "market" ? null : draft.price, sl: draft.sl, tp: draft.tp }));
  };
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
  const pick = (s: string) => { if (s !== symbol) clearLevels(); setSymbol(s); setShown(null); };

  // lines on the chart: this symbol's trades and orders, the ticket's draft, and changes still on their way to MT5
  const lines = useMemo<ChartLine[]>(() => {
    if (!symbol) return [];
    const out: ChartLine[] = [], money = (dist: number, lots: number, sign: string) => { const m = moneyFor(sym, dist, lots); return m == null ? undefined : `${sign}${fmtMoney(m)}`; };
    for (const p of positions.filter((x) => x.symbol === symbol)) {
      const busy = commands.some((c) => c.ticket === p.ticket && isBusy(c));
      out.push({ id: `pos:${p.ticket}:open`, price: p.price_open, tone: "entry", label: `${p.side === "buy" ? "Buy" : "Sell"} ${p.volume}` });
      if (p.sl != null) out.push({ id: `pos:${p.ticket}:sl`, price: p.sl, tone: "sl", label: "Stop", draggable: own && !busy, note: money(p.sl - p.price_open, p.volume, (p.side === "buy" ? p.sl >= p.price_open : p.sl <= p.price_open) ? "+" : "-") });
      if (p.tp != null) out.push({ id: `pos:${p.ticket}:tp`, price: p.tp, tone: "tp", label: "Target", draggable: own && !busy, note: money(p.tp - p.price_open, p.volume, "+") });
    }
    for (const o of orders.filter((x) => x.symbol === symbol)) {
      const busy = commands.some((c) => c.ticket === o.ticket && isBusy(c)), side = o.type.startsWith("buy") ? "Buy" : "Sell";
      out.push({ id: `ord:${o.ticket}:price`, price: o.price, tone: "entry", label: `${side} ${o.type.includes("limit") ? "limit" : "stop"} ${o.volume}`, draggable: own && !busy });
      if (o.sl != null) out.push({ id: `ord:${o.ticket}:sl`, price: o.sl, tone: "sl", label: "Order stop", draggable: own && !busy });
      if (o.tp != null) out.push({ id: `ord:${o.ticket}:tp`, price: o.tp, tone: "tp", label: "Order target", draggable: own && !busy });
    }
    for (const c of commands.filter((x) => x.symbol === symbol && x.kind === "modify" && isBusy(x))) {
      if (c.sl != null) out.push({ id: `cmd:${c.id}:sl`, price: c.sl, tone: "ghost", label: "Stop, sending" });
      if (c.tp != null) out.push({ id: `cmd:${c.id}:tp`, price: c.tp, tone: "ghost", label: "Target, sending" });
    }
    if (own) {
      const entry = draft.type === "market" ? (draft.side === "buy" ? sym?.ask : sym?.bid) ?? null : draft.price;
      if (draft.type !== "market" && draft.price != null) out.push({ id: "draft:price", price: draft.price, tone: "entry", label: `New ${draft.side} ${draft.type}`, draggable: true });
      if (draft.sl != null) out.push({ id: "draft:sl", price: draft.sl, tone: "sl", label: "New stop", draggable: true, note: entry != null ? money(entry - draft.sl, draft.lots, "-") : undefined });
      if (draft.tp != null) out.push({ id: "draft:tp", price: draft.tp, tone: "tp", label: "New target", draggable: true, note: entry != null ? money(draft.tp - entry, draft.lots, "+") : undefined });
    }
    return out;
  }, [symbol, positions, orders, commands, draft, sym, own]);

  const onMove = (id: string, price: number) => {
    const [kind, ref, part] = id.split(":"), p = snapPrice(price, sym);
    if (kind === "draft") { setDraft((d) => ({ ...d, [ref === "price" ? "price" : ref]: p })); return; }
    const ticket = Number(ref);
    if (kind === "pos") { const x = positions.find((q) => q.ticket === ticket); if (x) modifyPos(x, part === "sl" ? p : x.sl, part === "tp" ? p : x.tp); }
    if (kind === "ord") { const x = orders.find((q) => q.ticket === ticket); if (x) modifyOrd(x, part === "sl" ? p : x.sl, part === "tp" ? p : x.tp, part === "price" ? p : null); }
  };

  const toggleWatch = async (s: string) => {
    try { await api.setWatch(watch.includes(s) ? watch.filter((w) => w !== s) : [...watch, s]); refresh(); } catch (e) { setFlash(e instanceof Error ? e.message : "Not saved."); }
  };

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
  const openHit = (h: ScanHit) => { if (h.symbol !== symbol) clearLevels(); setSymbol(h.symbol); setTf(h.tf); setShown(h); };
  // the shape is drawn only on the chart it was found on
  const pattern = shown && shown.symbol === symbol && shown.tf === tf ? shown.pattern : null;

  if (error && !state) return <div className="p-6 text-[15px] text-muted" role="alert">{/no terminal access/i.test(error) ? "The terminal is not switched on for your account." : `Could not load the terminal: ${error}`}</div>;
  if (!state) return <div className="grid h-full place-items-center text-[14px] text-muted">Loading the terminal…</div>;
  if (!state.linked) return <div className="jt mx-auto max-w-[720px] p-5"><LinkSteps api={api} online={false} account={undefined} onChanged={refresh} preview={previewCode} /></div>;

  const busyCount = commands.filter(isBusy).length;
  const tabs: { key: Tab; label: string; small?: boolean }[] = [
    ...(own ? [{ key: "trade" as const, label: "Trade", small: true }] : []),
    { key: "watchlist", label: "Watchlist", small: true },
    ...(own ? [{ key: "positions" as const, label: `Trades${positions.length ? ` ${positions.length}` : ""}` }, { key: "orders" as const, label: `Orders${orders.length ? ` ${orders.length}` : ""}` }, { key: "activity" as const, label: busyCount ? "Activity…" : "Activity" }] : []),
    { key: "scanner", label: `Scanner${scan.hits.length ? ` ${scan.hits.length}` : ""}` },
    { key: "settings", label: own ? "Settings" : "Link MT5" },
  ];
  const active = tabs.some((t) => t.key === tab) ? tab : own ? "positions" : "scanner";
  const ticket = own ? <Ticket sym={sym} draft={draft} setDraft={setDraft} settings={state.settings} currency={currency} online={online} last={last} onSend={sendDraft} error={flash} /> : null;
  const watchlist = <Watchlist symbols={symbols} watch={watch} current={symbol} hits={scan.hits} canEdit={own} onPick={(s) => { pick(s); }} onRemove={toggleWatch} onAdd={() => setPicker(true)} />;
  const chartMessage = !symbol ? (own ? "Add a symbol to the watchlist to open its chart." : "Pick a symbol from the watchlist.") : bars.length ? null : loading ? "Asking MT5 for candles…" : barsError;

  return (
    <div className="jt flex min-h-full flex-col lg:h-full lg:min-h-0">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="truncate text-[17px] font-semibold tracking-[-0.01em]">{symbol ?? "Terminal"}</h1>
          {sym ? <span className="font-mono text-[13px] tabular text-muted"><span className={sym.live ? "text-text" : ""}>{fmtPrice(sym.bid, digits)}</span> / {fmtPrice(sym.ask, digits)}</span> : null}
        </div>
        <div className="flex gap-0.5 overflow-x-auto [scrollbar-width:none]" role="group" aria-label="Timeframe">
          {TIMEFRAMES.map((t) => <button key={t} type="button" aria-pressed={tf === t} onClick={() => setTf(t)} className={`focus-ring h-8 shrink-0 rounded-[9px] px-2 text-[13px] ${tf === t ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>{t}</button>)}
        </div>
        <div className="relative" onKeyDown={(e) => { if (e.key === "Escape") setIndMenu(false); }}>
          <button type="button" aria-expanded={indMenu} aria-haspopup="true" onClick={() => setIndMenu((v) => !v)} className="focus-ring h-8 rounded-[9px] border border-border px-2.5 text-[13px] text-text hover:bg-surface-2">Indicators{indicators.length ? ` ${indicators.length}` : ""}</button>
          {indMenu ? (
            <>
              <button type="button" aria-label="Close indicators" className="fixed inset-0 z-20 cursor-default" onClick={() => setIndMenu(false)} />
              <div className="absolute left-0 top-10 z-30 w-[200px] rounded-[12px] border border-border bg-surface p-1 shadow-[0_12px_40px_rgba(0,0,0,0.7)]">
                {INDICATORS.map((i) => { const on = indicators.includes(i.key); return (
                  <button key={i.key} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => setIndicators(on ? indicators.filter((k) => k !== i.key) : [...indicators, i.key])}
                    className="focus-ring flex w-full items-center justify-between rounded-[9px] px-2.5 py-2 text-left text-[14px] hover:bg-surface-2"><span>{i.label}</span><span className={`text-[12px] ${on ? "text-buy" : "text-muted"}`}>{on ? "On" : i.pane ? "Own pane" : ""}</span></button>
                ); })}
              </div>
            </>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-3 text-[13px]">
          {own && state.account?.equity != null ? <span className="hidden text-muted sm:inline">Equity <span className="font-mono tabular text-text">{fmtMoney(state.account.equity, currency)}</span></span> : null}
          <span className="flex items-center gap-1.5" role="status"><span className={`h-2 w-2 rounded-full ${online ? "bg-buy" : "bg-sell"}`} aria-hidden /><span className={online ? "text-muted" : "text-sell"}>{online ? (own ? "MT5 online" : "Live prices") : "MT5 offline"}</span></span>
        </div>
      </header>
      {!online ? <p className="shrink-0 border-b border-border bg-surface px-3 py-2 text-[13px] text-muted">{own ? "MT5 is not answering. Prices are frozen and no order can be sent until the EA is running again." : "The price feed is offline right now."}</p> : null}
      {own && online && state.settings && !state.settings.trading_enabled ? (
        <p className="shrink-0 border-b border-border bg-surface px-3 py-2 text-[13px] text-muted">New trades from J are off. <button type="button" className="focus-ring rounded text-text underline decoration-border underline-offset-4" onClick={() => setTab("settings")}>Open settings</button> to switch them on.</p>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="hidden w-[224px] shrink-0 border-r border-border lg:block" aria-label="Watchlist">{watchlist}</aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="h-[52vh] min-h-[300px] shrink-0 lg:h-auto lg:min-h-0 lg:flex-1">
            <Chart bars={bars} digits={digits} tick={tick} lines={lines} onMove={onMove} indicators={indicators} pattern={pattern} message={chartMessage} />
          </div>
          <section className="flex shrink-0 flex-col border-t border-border lg:h-[272px]" aria-label="Trades, orders and tools">
            <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-2 py-1.5 [scrollbar-width:none]" role="tablist">
              {tabs.map((t) => <button key={t.key} type="button" role="tab" aria-selected={active === t.key} onClick={() => setTab(t.key)}
                className={`focus-ring h-8 shrink-0 rounded-[9px] px-3 text-[13px] ${t.small ? "lg:hidden" : ""} ${active === t.key ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>{t.label}</button>)}
            </div>
            <div className="min-h-[220px] lg:min-h-0 lg:flex-1 lg:overflow-y-auto" role="tabpanel">
              {active === "trade" ? <div className="mx-auto max-w-[420px] lg:hidden">{ticket}</div> : null}
              {active === "watchlist" ? <div className="lg:hidden">{watchlist}</div> : null}
              {active === "positions" ? <Positions positions={positions} symbols={symbols} commands={commands} currency={currency} canAct={online} onPick={pick} onModify={modifyPos} onClose={closePos} /> : null}
              {active === "orders" ? <Orders orders={orders} symbols={symbols} commands={commands} canAct={online} onPick={pick} onModify={modifyOrd} onCancel={cancelOrd} /> : null}
              {active === "activity" ? <Activity commands={commands} events={state.events ?? []} symbols={symbols} /> : null}
              {active === "scanner" ? <Scanner scan={scan} count={watch.length} onTf={(t) => setScan((s) => ({ ...s, tf: t }))} onScan={startScan} onOpen={openHit} open={shown} /> : null}
              {active === "settings" ? (own && state.settings
                ? <SettingsPanel api={api} settings={state.settings} account={state.account} online={online} onChanged={refresh} />
                : <div className="p-4"><LinkSteps api={api} online={false} account={undefined} onChanged={refresh} preview={previewCode} /><p className="mt-2 max-w-[60ch] text-[13px] text-muted">Until you link your own MT5 you see the shared price feed and can use the charts and the scanner. Trading needs your own link.</p></div>) : null}
              {flash && active !== "trade" ? <p role="alert" className="mx-3 my-2 rounded-[12px] border border-sell/50 px-3 py-2 text-[13px] text-sell lg:hidden">{flash}</p> : null}
            </div>
          </section>
        </div>
        {own ? <aside className="hidden w-[292px] shrink-0 overflow-y-auto border-l border-border lg:block" aria-label="Order ticket">{ticket}</aside> : null}
      </div>
      <SymbolPicker open={picker} onClose={() => setPicker(false)} api={api} watch={watch} onToggle={toggleWatch} />
    </div>
  );
}
