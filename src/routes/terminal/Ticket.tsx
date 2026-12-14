// The order ticket, and the strip that shows what happened to the last order: waiting, at MT5, filled or refused.
import { useEffect, useState } from "react";
import { entryProblem, fmtMoney, fmtPrice, moneyFor, rMultiple, snapLots, snapPrice, statusView, type Command, type SymbolInfo } from "../../lib/terminal/math";
import type { Settings } from "../../lib/terminal/api";

export type Draft = { side: "buy" | "sell"; type: "market" | "limit" | "stop"; lots: number; price: number | null; sl: number | null; tp: number | null };
export const emptyDraft: Draft = { side: "buy", type: "market", lots: 0.01, price: null, sl: null, tp: null };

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
  const v = statusView(command, digits);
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

export function Ticket({ sym, draft, setDraft, settings, currency, online, last, onSend, error }: {
  sym: SymbolInfo | undefined; draft: Draft; setDraft: (d: Draft) => void; settings: Settings | undefined; currency: string | null | undefined;
  online: boolean; last: Command | null; onSend: () => Promise<void>; error: string | null;
}) {
  // The confirm step belongs to one exact order. Anything that changes the order (another chart, a line dragged
  // on the chart, a new lot size) makes it a different order, and the button goes back to its first step.
  const [armedFor, setArmedFor] = useState<string | null>(null);
  const orderKey = `${sym?.s}|${draft.side}|${draft.type}|${draft.lots}|${draft.price}|${draft.sl}|${draft.tp}`;
  const armed = armedFor === orderKey;
  const setArmed = (on: boolean) => setArmedFor(on ? orderKey : null);
  const [busy, setBusy] = useState(false);
  const digits = sym?.digits ?? 2, tick = sym?.tick_size || 1 / 10 ** digits;
  const market = draft.side === "buy" ? sym?.ask : sym?.bid;
  const entry = draft.type === "market" ? market ?? null : draft.price;
  const problem = !online ? "MT5 is offline." : !settings?.trading_enabled ? "Trading from J is switched off." : entryProblem({ ...draft, sym, maxLot: settings?.max_lot ?? null });
  const risk = entry != null && draft.sl != null ? moneyFor(sym, entry - draft.sl, draft.lots) : null;
  const reward = entry != null && draft.tp != null ? moneyFor(sym, draft.tp - entry, draft.lots) : null;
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
    setArmed(false); setBusy(true);
    try { await onSend(); } finally { setBusy(false); }
  };
  const what = `${draft.side === "buy" ? "Buy" : "Sell"} ${draft.lots} ${sym?.s ?? ""}${draft.type === "market" ? "" : ` ${draft.type}`}`;
  const lotStep = sym?.vol_step || 0.01;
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
          <span className="mb-1 block text-[12px] text-muted">Lots</span>
          <div className="flex h-10 items-center rounded-[10px] border border-border bg-surface-2">
            <button type="button" aria-label="Fewer lots" onClick={() => set({ lots: snapLots(draft.lots - lotStep, sym, settings?.max_lot) })} className="focus-ring grid h-full w-9 place-items-center rounded-l-[10px] text-muted hover:text-text">−</button>
            <input aria-label="Lots" inputMode="decimal" value={draft.lots} onChange={(e) => { const v = Number(e.target.value.replace(",", ".")); if (Number.isFinite(v)) set({ lots: v }); }}
              onBlur={() => set({ lots: snapLots(draft.lots, sym, settings?.max_lot) })} className="h-full min-w-0 flex-1 bg-transparent text-center font-mono text-[14px] tabular outline-none" />
            <button type="button" aria-label="More lots" onClick={() => set({ lots: snapLots(draft.lots + lotStep, sym, settings?.max_lot) })} className="focus-ring grid h-full w-9 place-items-center rounded-r-[10px] text-muted hover:text-text">+</button>
          </div>
        </div>
        {draft.type === "market"
          ? <div><span className="mb-1 block text-[12px] text-muted">Entry</span><div className="flex h-10 items-center rounded-[10px] border border-border px-3 text-[14px] text-muted">At market</div></div>
          : <NumberBox label="Entry price" value={draft.price} onChange={(v) => set({ price: v })} step={tick} digits={digits} />}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberBox label="Stop" value={draft.sl} onChange={(v) => set({ sl: v })} step={tick} digits={digits} placeholder="none" onClear={() => set({ sl: null })} hint={risk != null ? `-${fmtMoney(risk)}` : undefined} />
        <NumberBox label="Target" value={draft.tp} onChange={(v) => set({ tp: v })} step={tick} digits={digits} placeholder="none" onClear={() => set({ tp: null })} hint={reward != null ? `+${fmtMoney(reward)}` : undefined} />
      </div>
      {entry != null && (draft.sl == null || draft.tp == null) ? (
        <div className="flex gap-2 text-[12px]">
          {draft.sl == null ? <button type="button" className="focus-ring rounded-md text-muted underline decoration-border underline-offset-4 hover:text-text" onClick={() => set({ sl: snapPrice(entry * (draft.side === "buy" ? 0.995 : 1.005), sym) })}>Put a stop on the chart</button> : null}
          {draft.tp == null ? <button type="button" className="focus-ring rounded-md text-muted underline decoration-border underline-offset-4 hover:text-text" onClick={() => set({ tp: snapPrice(entry * (draft.side === "buy" ? 1.01 : 0.99), sym) })}>Put a target on the chart</button> : null}
        </div>
      ) : null}
      <p className="min-h-[18px] text-[12px] text-muted">
        {risk != null ? <>Risk <span className="font-mono tabular text-text">{fmtMoney(risk, currency)}</span></> : "No stop: the risk is open."}
        {r != null ? <>, reward <span className="font-mono tabular text-text">{r.toFixed(2)}R</span></> : null}
      </p>
      <button type="button" disabled={!!problem || busy} onClick={send}
        className={`focus-ring h-12 rounded-[14px] text-[15px] font-medium transition-colors disabled:opacity-40 ${armed ? "bg-text text-black" : draft.side === "buy" ? "bg-buy text-black" : "bg-sell text-white"}`}>
        {busy ? "Sending…" : armed ? `Confirm: ${what}` : what}
      </button>
      {problem ? <p className="text-[13px] text-muted">{problem}</p> : armed ? <p className="text-[13px] text-muted">Press again within 5 seconds to send it to MT5.</p> : null}
      {error ? <p role="alert" className="rounded-[12px] border border-sell/50 px-3 py-2 text-[13px] text-sell">{error}</p> : null}
      {last ? <StatusStrip command={last} digits={digits} /> : null}
    </div>
  );
}
