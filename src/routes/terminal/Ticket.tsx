// The order ticket, and the strip that shows what happened to the last order: waiting, at MT5, filled or refused.
import { useEffect, useState } from "react";
import { entryProblem, fmtAway, fmtMove, fmtPrice, lotsForRisk, moneyFor, moveFor, rMultiple, snapLots, snapPrice, statusView, type Command, type SymbolInfo } from "../../lib/terminal/math";
import type { Settings } from "../../lib/terminal/api";
import { useUnit } from "./unit";

export type Draft = {
  side: "buy" | "sell"; type: "market" | "limit" | "stop"; lots: number; price: number | null; sl: number | null; tp: number | null;
  /** how the size is chosen: typed lots, or a share of the balance that the stop may cost */
  mode: "lots" | "risk"; riskPct: number;
};
export const emptyDraft: Draft = { side: "buy", type: "market", lots: 0.01, price: null, sl: null, tp: null, mode: "lots", riskPct: 1 };

/** The lots this ticket would send. With "risk" they come from the balance, the entry and the stop; `why` says what is missing. */
export function sizeOf(draft: Draft, sym: SymbolInfo | undefined, maxLot: number | null | undefined, balance: number | null | undefined): { lots: number | null; why: string | null } {
  if (draft.mode === "lots") return { lots: draft.lots, why: null };
  const entry = draft.type === "market" ? (draft.side === "buy" ? sym?.ask : sym?.bid) ?? null : draft.price;
  const r = lotsForRisk({ balance, pct: draft.riskPct, entry, sl: draft.sl, sym, maxLot });
  return { lots: r.lots, why: r.why };
}

/** Bybit: the leverage of one contract, for both sides. J_Bybit sets it at Bybit; the answer shows under Activity. */
function Leverage({ symbol, disabled, onSet }: { symbol: string; disabled: boolean; onSet: (leverage: number) => Promise<void> }) {
  const [text, setText] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const v = Number(text.replace(",", "."));
  const ok = text !== "" && Number.isFinite(v) && v >= 1 && v <= 200;
  const go = async () => { if (!ok) return; setSent(null); await onSet(Math.round(v * 100) / 100); setSent(`${Math.round(v * 100) / 100}x sent for ${symbol}`); };
  return (
    <div className="flex items-end gap-2">
      <label className="block min-w-0 flex-1">
        <span className="mb-1 block text-[12px] text-muted">Leverage</span>
        <span className="flex h-10 items-center rounded-[10px] border border-border bg-surface-2 pr-3 focus-within:border-chrome-3">
          <input inputMode="decimal" value={text} placeholder="e.g. 10" aria-label={`Leverage for ${symbol}`} onChange={(e) => { setText(e.target.value); setSent(null); }}
            onKeyDown={(e) => { if (e.key === "Enter") void go(); }} className="h-full min-w-0 flex-1 bg-transparent px-3 font-mono text-[14px] tabular outline-none placeholder:text-muted/60" />
          <span className="text-[13px] text-muted" aria-hidden>x</span>
        </span>
      </label>
      <button type="button" disabled={disabled || !ok} onClick={() => void go()} className="focus-ring h-10 shrink-0 rounded-[10px] border border-border px-3 text-[13px] text-text hover:bg-surface-2 disabled:opacity-40">Set</button>
      <span className="sr-only" role="status">{sent ?? ""}</span>
    </div>
  );
}

const seg = (on: boolean) => `focus-ring h-9 flex-1 rounded-[10px] text-[13px] ${on ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`;

function NumberBox({ label, value, onChange, step, digits, placeholder, onClear, hint }: {
  label: string; value: number | null; onChange: (v: number | null) => void; step: number; digits: number; placeholder?: string; onClear?: () => void; hint?: string;
}) {
  const [text, setText] = useState(value == null ? "" : value.toFixed(digits));
  useEffect(() => { setText((t) => (value == null ? "" : Number(t) === value ? t : value.toFixed(digits))); }, [value, digits]);
  const id = `tk-${label.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <label htmlFor={id} className="block">
      <span className="mb-1 flex items-baseline justify-between text-[12px] text-muted"><span>{label}</span>{hint ? <span className="font-mono tabular">{hint}</span> : null}</span>
      <span className="flex h-10 items-center rounded-[10px] border border-border bg-surface-2 focus-within:border-chrome-3">
        <input id={id} inputMode="decimal" autoComplete="off" value={text} placeholder={placeholder}
          onChange={(e) => { const t = e.target.value.replace(",", "."); setText(t); if (t.trim() === "") onChange(null); else if (Number.isFinite(Number(t))) onChange(Number(t)); }}
          onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); if (value != null) onChange(Number((value + (e.key === "ArrowUp" ? step : -step) * (e.shiftKey ? 10 : 1)).toFixed(digits))); } }}
          className="h-full min-w-0 flex-1 bg-transparent px-3 font-mono text-[14px] tabular text-text outline-none placeholder:text-muted/50" />
        {onClear && value != null ? <button type="button" onClick={onClear} aria-label={`Remove ${label.toLowerCase()}`} className="focus-ring mr-1 grid h-7 w-7 place-items-center rounded-md text-muted hover:text-text">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M2 2l8 8M10 2l-8 8" /></svg></button> : null}
      </span>
    </label>
  );
}

/** The life of one order, left to right. The dot that is lit is where it is now. */
export function StatusStrip({ command, digits }: { command: Command; digits: number }) {
  const v = statusView(command, digits, useUnit() === "pct" ? "Bybit" : "MT5");
  const dot = (i: number) => `h-2 w-2 rounded-full ${i < v.step ? "bg-chrome-2" : i === v.step ? (v.tone === "ok" ? "bg-buy" : v.tone === "bad" ? "bg-sell" : "bg-text pulse") : "bg-border"}`;
  return (
    <div role="status" aria-live="polite" className={`rounded-[12px] border px-3 py-2.5 ${v.tone === "bad" ? "border-sell/50" : v.tone === "ok" ? "border-buy/40" : "border-border"}`}>
      <div className="flex items-center gap-2">
        <span className="flex items-center gap-1" aria-hidden><span className={dot(0)} /><span className="h-px w-3 bg-border" /><span className={dot(1)} /><span className="h-px w-3 bg-border" /><span className={dot(2)} /></span>
        <span className={`text-[13px] font-medium ${v.tone === "bad" ? "text-sell" : v.tone === "ok" ? "text-buy" : "text-text"}`}>{v.label}</span>
      </div>
      <p className="mt-1 break-words text-[13px] leading-snug text-muted">{v.detail}</p>
    </div>
  );
}

export function Ticket({ sym, draft, setDraft, settings, balance, online, last, onSend, error, onLeverage }: {
  sym: SymbolInfo | undefined; draft: Draft; setDraft: (d: Draft) => void; settings: Settings | undefined;
  balance: number | null | undefined; online: boolean; last: Command | null; onSend: (lots: number) => Promise<void>; error: string | null;
  /** Bybit: set the leverage of this contract */
  onLeverage?: (leverage: number) => Promise<void>;
}) {
  const unit = useUnit(), bybit = unit === "pct", venue = bybit ? "J_Bybit" : "MT5";
  // The confirm step belongs to one exact order. Anything that changes the order (another chart, a line dragged
  // on the chart, a new lot size) makes it a different order, and the button goes back to its first step.
  // With "risk" the lots follow the price, so the confirm step holds the lots it showed when it was armed.
  const [armedFor, setArmedFor] = useState<{ key: string; lots: number } | null>(null);
  const byRisk = draft.mode === "risk";
  const size = sizeOf(draft, sym, bybit ? null : settings?.max_lot, balance);
  const orderKey = `${sym?.s}|${draft.side}|${draft.type}|${byRisk ? `risk ${draft.riskPct}` : draft.lots}|${draft.price}|${draft.sl}|${draft.tp}`;
  const armed = armedFor?.key === orderKey;
  const lots = armed ? armedFor.lots : size.lots ?? 0;
  const setArmed = (on: boolean) => setArmedFor(on && size.lots != null ? { key: orderKey, lots: size.lots } : null);
  const [busy, setBusy] = useState(false);
  const digits = sym?.digits ?? 2, tick = sym?.tick_size || 1 / 10 ** digits;
  const market = draft.side === "buy" ? sym?.ask : sym?.bid;
  const entry = draft.type === "market" ? market ?? null : draft.price;
  const problem = !online ? `${venue} is offline.` : !settings?.trading_enabled ? "Trading from J is switched off." : (byRisk && size.why)
    || entryProblem({ ...draft, lots, sym, maxLot: bybit ? null : settings?.max_lot ?? null, maxValue: bybit ? settings?.max_value ?? 1000 : null });
  const risk = entry != null && draft.sl != null && lots > 0 ? moneyFor(sym, entry - draft.sl, lots) : null;
  // what the page shows: the stop and target as pips (Bybit: percent) from the entry, the risk as a share of the balance. Never money.
  const riskPct = risk != null && balance ? `${((risk / balance) * 100).toFixed(2)}%` : null;
  const slPips = entry != null && draft.sl != null ? moveFor(unit, sym, entry, -Math.abs(entry - draft.sl)) : null;
  const tpPips = entry != null && draft.tp != null ? moveFor(unit, sym, entry, Math.abs(draft.tp - entry)) : null;
  const r = entry != null ? rMultiple(draft.side, entry, draft.sl, draft.tp) : null;
  const set = (p: Partial<Draft>) => { setArmed(false); setDraft({ ...draft, ...p }); };
  // the confirm step lapses by itself: an armed button must not sit there waiting for a stray click
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmedFor(null), 5000); return () => clearTimeout(t); }, [armed]);
  const flip = (side: "buy" | "sell") => {
    if (side === draft.side) return;
    const e = entry;   // mirror the levels around the entry so a flipped ticket is still a valid trade
    set({ side, sl: e != null && draft.sl != null ? snapPrice(2 * e - draft.sl, sym) : draft.sl, tp: e != null && draft.tp != null ? snapPrice(2 * e - draft.tp, sym) : draft.tp });
  };
  const send = async () => {
    if (problem) return;
    if (!armed) { setArmed(true); return; }
    const sendLots = armedFor.lots;
    setArmed(false); setBusy(true);
    try { await onSend(sendLots); } finally { setBusy(false); }
  };
  const pctStep = (d: number) => set({ riskPct: Math.min(10, Math.max(0.05, Number((draft.riskPct + d).toFixed(2)))) });
  const what = `${draft.side === "buy" ? "Buy" : "Sell"} ${lots > 0 ? lots : ""} ${sym?.s ?? ""}${draft.type === "market" ? "" : ` ${draft.type}`}`;
  const lotStep = sym?.vol_step || 0.01, maxLot = bybit ? null : settings?.max_lot;
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="grid grid-cols-2 gap-2">
        {(["sell", "buy"] as const).map((s) => (
          <button key={s} type="button" onClick={() => flip(s)} aria-pressed={draft.side === s}
            className={`focus-ring flex h-[52px] flex-col items-center justify-center rounded-[12px] border text-[13px] transition-colors ${draft.side === s ? (s === "buy" ? "border-buy bg-buy/10 text-buy" : "border-sell bg-sell/10 text-sell") : "border-border text-muted hover:text-text"}`}>
            <span>{s === "buy" ? "Buy" : "Sell"}</span>
            <span className="font-mono text-[14px] tabular text-text">{fmtPrice(s === "buy" ? sym?.ask : sym?.bid, digits) || "–"}</span>
          </button>
        ))}
      </div>
      <div className="flex gap-1 rounded-[12px] border border-border p-1" role="group" aria-label="Order type">
        {(["market", "limit", "stop"] as const).map((t) => (
          <button key={t} type="button" aria-pressed={draft.type === t} onClick={() => set({ type: t, price: t === "market" ? null : draft.price ?? (market != null ? snapPrice(market, sym) : null) })} className={seg(draft.type === t)}>
            {t === "market" ? "Market" : t === "limit" ? "Limit" : "Stop"}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <span className="mb-1 flex items-center gap-2 text-[12px]" role="group" aria-label="Size by">
            {(["lots", "risk"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={draft.mode === m} onClick={() => set({ mode: m })}
                className={`focus-ring rounded-[5px] ${draft.mode === m ? "text-text" : "text-muted underline decoration-border underline-offset-4 hover:text-text"}`}>{m === "lots" ? (bybit ? "Size" : "Lots") : "Risk %"}</button>
            ))}
          </span>
          {byRisk ? (
            <div className="flex h-10 items-center rounded-[10px] border border-border bg-surface-2">
              <button type="button" aria-label="Less risk" onClick={() => pctStep(-0.25)} className="focus-ring grid h-full w-9 place-items-center rounded-l-[10px] text-muted hover:text-text">−</button>
              <input aria-label="Risk in percent of the balance" inputMode="decimal" value={draft.riskPct} onChange={(e) => { const v = Number(e.target.value.replace(",", ".")); if (Number.isFinite(v) && v >= 0) set({ riskPct: v }); }}
                className="h-full min-w-0 flex-1 bg-transparent text-center font-mono text-[14px] tabular outline-none" />
              <span className="pr-1 text-[13px] text-muted" aria-hidden>%</span>
              <button type="button" aria-label="More risk" onClick={() => pctStep(0.25)} className="focus-ring grid h-full w-9 place-items-center rounded-r-[10px] text-muted hover:text-text">+</button>
            </div>
          ) : (
            <div className="flex h-10 items-center rounded-[10px] border border-border bg-surface-2">
              <button type="button" aria-label={bybit ? "Smaller" : "Fewer lots"} onClick={() => set({ lots: snapLots(draft.lots - lotStep, sym, maxLot) })} className="focus-ring grid h-full w-9 place-items-center rounded-l-[10px] text-muted hover:text-text">−</button>
              <input aria-label={bybit ? "Size in coins" : "Lots"} inputMode="decimal" value={draft.lots} onChange={(e) => { const v = Number(e.target.value.replace(",", ".")); if (Number.isFinite(v)) set({ lots: v }); }}
                onBlur={() => set({ lots: snapLots(draft.lots, sym, maxLot) })} className="h-full min-w-0 flex-1 bg-transparent text-center font-mono text-[14px] tabular outline-none" />
              <button type="button" aria-label={bybit ? "Larger" : "More lots"} onClick={() => set({ lots: snapLots(draft.lots + lotStep, sym, maxLot) })} className="focus-ring grid h-full w-9 place-items-center rounded-r-[10px] text-muted hover:text-text">+</button>
            </div>
          )}
        </div>
        {draft.type === "market"
          ? <div><span className="mb-1 block text-[12px] text-muted">Entry</span><div className="flex h-10 items-center rounded-[10px] border border-border px-3 text-[14px] text-muted">At market</div></div>
          : <NumberBox label="Entry price" value={draft.price} onChange={(v) => set({ price: v })} step={tick} digits={digits} />}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberBox label="Stop" value={draft.sl} onChange={(v) => set({ sl: v })} step={tick} digits={digits} placeholder="none" onClear={() => set({ sl: null })} hint={fmtMove(unit, slPips) || undefined} />
        <NumberBox label="Target" value={draft.tp} onChange={(v) => set({ tp: v })} step={tick} digits={digits} placeholder="none" onClear={() => set({ tp: null })} hint={fmtMove(unit, tpPips) || undefined} />
      </div>
      {entry != null && (draft.sl == null || draft.tp == null) ? (
        <div className="flex gap-2 text-[12px]">
          {draft.sl == null ? <button type="button" className="focus-ring rounded-md text-muted underline decoration-border underline-offset-4 hover:text-text" onClick={() => set({ sl: snapPrice(entry * (draft.side === "buy" ? 0.995 : 1.005), sym) })}>Put a stop on the chart</button> : null}
          {draft.tp == null ? <button type="button" className="focus-ring rounded-md text-muted underline decoration-border underline-offset-4 hover:text-text" onClick={() => set({ tp: snapPrice(entry * (draft.side === "buy" ? 1.01 : 0.99), sym) })}>Put a target on the chart</button> : null}
        </div>
      ) : null}
      {bybit && onLeverage && sym ? <Leverage key={sym.s} symbol={sym.s} disabled={!online} onSet={onLeverage} /> : null}
      <p className="min-h-[18px] text-[12px] leading-relaxed text-muted">
        {byRisk && size.lots != null && riskPct ? <><span className="font-mono tabular text-text">{lots} {bybit ? sym?.s.replace(/USDT?$|PERP$/, "") ?? "" : "lots"}</span> risks <span className="font-mono tabular text-text">{riskPct}</span> of the balance</>
          : byRisk ? null
          : riskPct ? <>Risk <span className="font-mono tabular text-text">{riskPct}</span> of the balance</>
          : slPips != null ? <>Stop <span className="font-mono tabular text-text">{fmtAway(unit, slPips)}</span> away</> : "No stop: the risk is open."}
        {r != null && (!byRisk || size.lots != null) ? <>, reward <span className="font-mono tabular text-text">{r.toFixed(2)}R</span></> : null}
      </p>
      <button type="button" disabled={!!problem || busy} onClick={send}
        className={`focus-ring h-12 rounded-[14px] text-[15px] font-medium transition-colors disabled:opacity-40 ${armed ? "bg-text text-black" : draft.side === "buy" ? "bg-buy text-black" : "bg-sell text-white"}`}>
        {busy ? "Sending…" : armed ? `Confirm: ${what}` : what}
      </button>
      {problem ? <p className="text-[13px] text-muted">{problem}</p> : armed ? <p className="text-[13px] text-muted">Press again within 5 seconds to send it to {bybit ? "Bybit" : "MT5"}.</p> : null}
      {error ? <p role="alert" className="rounded-[12px] border border-sell/50 px-3 py-2 text-[13px] text-sell">{error}</p> : null}
      {last ? <StatusStrip command={last} digits={digits} /> : null}
    </div>
  );
}
