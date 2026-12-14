// Alerts: a price to be told about, and chart shapes on chosen timeframes. J watches them while MT5 is running,
// also with this page closed, and sends a notification when one happens.
import { useEffect, useState } from "react";
import { ALERT_TFS, type Alert, type AlertsState, type TerminalApi } from "../../lib/terminal/api";
import { fmtPrice, type SymbolInfo } from "../../lib/terminal/math";

const when = (iso: string) => new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const chip = (on: boolean) => `focus-ring h-8 shrink-0 rounded-[9px] px-2.5 text-[13px] ${on ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`;

function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: string; disabled?: boolean }) {
  return (
    <label className={`flex items-center gap-2 text-[13px] ${disabled ? "text-muted/60" : "text-muted"}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="focus-ring h-4 w-4 rounded accent-[#bfc3c9]" />
      {children}
    </label>
  );
}

export function AlertsPanel({ api, data, symbol, sym, canAdd, onChanged, onPick, seed }: {
  api: TerminalApi; data: AlertsState | null; symbol: string | null; sym: SymbolInfo | undefined;
  /** false while there is no price to compare with */
  canAdd: boolean; onChanged: () => void; onPick: (symbol: string) => void;
  /** a price handed over from the chart ("Alert" in the header): fills the form */
  seed: { symbol: string; price: number; n: number } | null;
}) {
  const digits = sym?.digits ?? 5;
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const [members, setMembers] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // a price typed for one symbol means nothing on another; a price handed over from the chart belongs to its symbol
  useEffect(() => { setPrice(seed && seed.symbol === symbol ? seed.price.toFixed(digits) : ""); setError(null); }, [seed, symbol, digits]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await fn(); onChanged(); return true; } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); return false; } finally { setBusy(false); }
  };
  const value = Number(price.replace(",", "."));
  const valid = price.trim() !== "" && Number.isFinite(value) && value > 0;
  const side = valid && sym?.bid != null ? (value > sym.bid ? "rises to" : "falls to") : null;
  const add = async () => {
    if (!symbol || !valid) return;
    if (await act(() => api.alertAdd({ symbol, price: value, note: note.trim() || null, members }))) { setPrice(""); setNote(""); }
  };

  const waiting = (data?.alerts ?? []).filter((a) => a.status === "active");
  const fired = (data?.alerts ?? []).filter((a) => a.status === "fired").slice(0, 12);
  const tfs = data?.pattern_tfs ?? [];
  const setTfs = (next: string[], m = data?.pattern_members ?? false) => void act(() => api.patternWatch(next, m));
  const row = (a: Alert) => (
    <li key={a.id} className="flex items-center gap-3 px-3 py-2">
      <button type="button" onClick={() => onPick(a.symbol)} className="focus-ring w-[84px] shrink-0 truncate rounded-md text-left text-[13px] text-text underline decoration-border underline-offset-4">{a.symbol}</button>
      <span className="min-w-0 flex-1">
        <span className="block font-mono text-[13px] tabular text-text">{a.side === "above" ? "≥" : "≤"} {a.price}</span>
        <span className="block truncate text-[12px] text-muted">
          {a.status === "fired" ? `Reached ${a.fired_at ? when(a.fired_at) : ""}` : a.side === "above" ? "Waiting for a rise" : "Waiting for a fall"}
          {a.audience === "members" ? ", members too" : ""}{a.note ? `: ${a.note}` : ""}
        </span>
      </span>
      <button type="button" disabled={busy} onClick={() => void act(() => api.alertRemove(a.id))} aria-label={`Remove the alert on ${a.symbol} at ${a.price}`}
        className="focus-ring grid h-8 w-8 shrink-0 place-items-center rounded-[9px] text-muted hover:bg-surface-2 hover:text-text">
        <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M2 2l8 8M10 2l-8 8" /></svg>
      </button>
    </li>
  );

  return (
    <div className="grid gap-x-8 gap-y-5 p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section aria-labelledby="al-price">
        <h2 id="al-price" className="text-[13px] text-text">Price alert{symbol ? ` on ${symbol}` : ""}</h2>
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <label className="block w-[132px]">
            <span className="mb-1 block text-[12px] text-muted">Price</span>
            <input inputMode="decimal" autoComplete="off" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={fmtPrice(sym?.bid, digits)}
              className="focus-ring h-10 w-full rounded-[10px] border border-border bg-surface-2 px-3 font-mono text-[14px] tabular text-text outline-none placeholder:text-muted/50" />
          </label>
          <label className="block min-w-[140px] flex-1">
            <span className="mb-1 block text-[12px] text-muted">Note (optional)</span>
            <input value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} placeholder="Break of the range high"
              className="focus-ring h-10 w-full rounded-[10px] border border-border bg-surface-2 px-3 text-[14px] text-text outline-none placeholder:text-muted/50" />
          </label>
          <button type="submit" disabled={!canAdd || !valid || busy} className="focus-ring h-10 rounded-[12px] bg-text px-4 text-[14px] font-medium text-black disabled:opacity-40">Set alert</button>
        </form>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          {data?.can_members ? <Check checked={members} onChange={setMembers}>Also notify members with Alerts on</Check> : null}
          <p className="text-[12px] text-muted">{!canAdd ? "No live price for this chart yet." : side ? `Tells you once when the price ${side} ${price}.` : "You can also drag an alert line on the chart."}</p>
        </div>
        {error ? <p role="alert" className="mt-2 rounded-[12px] border border-sell/50 px-3 py-2 text-[13px] text-sell">{error}</p> : null}
        {waiting.length ? <ul className="mt-3 divide-y divide-border/60 rounded-[12px] border border-border">{waiting.map(row)}</ul>
          : <p className="mt-3 text-[13px] text-muted">{data ? "No alert is waiting." : "Loading…"}</p>}
        {fired.length ? (<><h3 className="mt-4 text-[12px] text-muted">Reached</h3><ul className="mt-1 divide-y divide-border/60 rounded-[12px] border border-border">{fired.map(row)}</ul></>) : null}
      </section>
      <section aria-labelledby="al-shape">
        <h2 id="al-shape" className="text-[13px] text-text">Pattern alerts</h2>
        <p className="mt-1 max-w-[56ch] text-[12px] leading-relaxed text-muted">
          J scans your watchlist every five minutes on the timeframes you pick and tells you when a new shape appears or breaks out. Up to four timeframes.
        </p>
        <div className="mt-2 flex gap-1 overflow-x-auto rounded-[12px] border border-border p-1 [scrollbar-width:none]" role="group" aria-label="Timeframes for pattern alerts">
          {ALERT_TFS.map((t) => { const on = tfs.includes(t); return (
            <button key={t} type="button" aria-pressed={on} disabled={busy || !data || (!on && tfs.length >= 4)} onClick={() => setTfs(on ? tfs.filter((x) => x !== t) : [...tfs, t])} className={`${chip(on)} flex-1 disabled:opacity-40`}>{t}</button>
          ); })}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          {data?.can_members ? <Check checked={data.pattern_members} disabled={busy || !tfs.length} onChange={(v) => setTfs(tfs, v)}>Also notify members with Alerts on</Check> : null}
          <p className="text-[12px] text-muted">{tfs.length ? `On for ${tfs.join(", ")}.` : "Off. Pick a timeframe to switch it on."}</p>
        </div>
        <p className="mt-3 max-w-[56ch] text-[12px] leading-relaxed text-muted">
          Alerts work while MT5 and the EA are running. A price alert is checked each time MT5 reports prices, so a very short spike between two reports can be missed.
        </p>
      </section>
    </div>
  );
}
