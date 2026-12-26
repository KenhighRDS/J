// Under the chart: open trades, pending orders, and the record of what was sent and what MT5 did.
import { useEffect, useState } from "react";
import { fmtMove, fmtPrice, isBusy, moveFor, pipSizeOf, statusView, type Command, type PendingOrder, type Position, type SymbolInfo } from "../../lib/terminal/math";
import type { TerminalEvent } from "../../lib/terminal/api";
import { useUnit } from "./unit";
import { StrategyTag } from "../../components/StrategyTag";
import type { Strategy } from "../../lib/strategy";

const th = "whitespace-nowrap px-3 py-2 text-left text-[12px] font-normal text-muted";
const td = "whitespace-nowrap px-3 py-2 font-mono text-[13px] tabular";
const btnBase = "focus-ring h-8 rounded-[9px] border px-2.5 text-[12px] disabled:opacity-40";
const smallBtn = `${btnBase} border-border text-text hover:bg-surface-2`;

/** A button that asks once more before it acts. The second press must come within 4 seconds. */
function Confirm({ label, confirm, onGo, disabled, danger }: { label: string; confirm: string; onGo: () => void; disabled?: boolean; danger?: boolean }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(t); }, [armed]);
  return (
    <button type="button" disabled={disabled} onClick={() => { if (armed) { setArmed(false); onGo(); } else setArmed(true); }}
      className={armed ? `${btnBase} font-semibold text-black ${danger ? "border-sell bg-sell" : "border-text bg-text"}`
        : danger ? `${btnBase} border-border text-sell hover:bg-surface-2` : smallBtn}>{armed ? confirm : label}</button>
  );
}

function LevelCell({ value, digits, label, onSave, disabled }: { value: number | null; digits: number; label: string; onSave: (v: number | null) => void; disabled?: boolean }) {
  const [edit, setEdit] = useState<string | null>(null);
  if (edit == null) {
    return <button type="button" disabled={disabled} onClick={() => setEdit(value == null ? "" : value.toFixed(digits))} aria-label={`${label}: ${value == null ? "none" : value.toFixed(digits)}. Change`}
      className="focus-ring -mx-1 rounded-md px-1 py-0.5 font-mono text-[13px] tabular hover:bg-surface-2 disabled:opacity-50">{value == null ? <span className="text-muted">add</span> : value.toFixed(digits)}</button>;
  }
  const commit = () => { const t = edit.trim().replace(",", "."); setEdit(null); const v = t === "" ? null : Number(t); if (v === null || (Number.isFinite(v) && v > 0)) { if (v !== value) onSave(v); } };
  return <input autoFocus aria-label={label} inputMode="decimal" value={edit} onChange={(e) => setEdit(e.target.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEdit(null); }}
    className="focus-ring h-7 w-[92px] rounded-md border border-chrome-3 bg-black px-1.5 font-mono text-[13px] tabular outline-none" />;
}

export function Positions({ positions, symbols, commands, autoTag, canAct, onPick, onModify, onClose }: {
  positions: Position[]; symbols: SymbolInfo[]; commands: Command[]; canAct: boolean;
  /** the strategy that opened a trade by itself, if one did */
  autoTag?: (ticket: number | null) => Strategy | null;
  onPick: (symbol: string) => void; onModify: (p: Position, sl: number | null, tp: number | null) => void; onClose: (p: Position, lots: number | null) => void;
}) {
  const [part, setPart] = useState<{ ticket: number; lots: string } | null>(null);
  const unit = useUnit();
  if (!positions.length) return <p className="px-4 py-6 text-[14px] text-muted">No open trades on this account.</p>;
  // results in pips (MT5) or percent of the open price (Bybit), from the open price to the price now: the page never shows money
  const pipsOf = (p: Position) => (p.price_current == null ? null : moveFor(unit, symbols.find((s) => s.s === p.symbol), p.price_open, p.side === "buy" ? p.price_current - p.price_open : p.price_open - p.price_current));
  const total = positions.reduce((a, p) => a + (pipsOf(p) ?? 0), 0);
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr className="border-b border-border"><th className={th}>Symbol</th><th className={th}>Side</th><th className={th}>{unit === "pct" ? "Size" : "Lots"}</th><th className={th}>Open</th><th className={th}>Stop</th><th className={th}>Target</th><th className={th}>Price</th><th className={`${th} text-right`}>Result</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {positions.map((p) => {
            const d = symbols.find((s) => s.s === p.symbol)?.digits ?? 5, busy = commands.some((c) => c.ticket === p.ticket && isBusy(c)), pl = pipsOf(p), auto = autoTag?.(p.ticket) ?? null;
            return (
              <tr key={p.ticket} className="border-b border-border/60 last:border-b-0">
                <td className="px-3 py-2"><button type="button" onClick={() => onPick(p.symbol)} className="focus-ring rounded-md text-[13px] text-text underline decoration-border underline-offset-4">{p.symbol}</button>{auto ? <span className="mt-1 block"><StrategyTag strategy={auto} /></span> : null}</td>
                <td className={`px-3 py-2 text-[13px] ${p.side === "buy" ? "text-buy" : "text-sell"}`}>{p.side === "buy" ? "Buy" : "Sell"}</td>
                <td className={td}>{p.volume}</td>
                <td className={td}>{fmtPrice(p.price_open, d)}</td>
                <td className="px-3 py-1.5"><LevelCell value={p.sl} digits={d} label={`Stop of ${p.symbol} #${p.ticket}`} disabled={!canAct || busy} onSave={(v) => onModify(p, v, p.tp)} /></td>
                <td className="px-3 py-1.5"><LevelCell value={p.tp} digits={d} label={`Target of ${p.symbol} #${p.ticket}`} disabled={!canAct || busy} onSave={(v) => onModify(p, p.sl, v)} /></td>
                <td className={td}>{fmtPrice(p.price_current, d)}</td>
                <td className={`${td} whitespace-nowrap text-right ${pl == null ? "text-muted" : pl >= 0 ? "text-buy" : "text-sell"}`}>{pl == null ? "–" : fmtMove(unit, pl)}</td>
                <td className="px-3 py-1.5">
                  <div className="flex items-center justify-end gap-1.5">
                    {busy ? <span className="text-[12px] text-muted">Sending…</span> : part?.ticket === p.ticket ? (
                      <>
                        <input autoFocus aria-label="Lots to close" inputMode="decimal" value={part.lots} onChange={(e) => setPart({ ticket: p.ticket, lots: e.target.value })} className="focus-ring h-8 w-16 rounded-[9px] border border-chrome-3 bg-black px-2 font-mono text-[13px] tabular outline-none" />
                        <button type="button" className={smallBtn} onClick={() => { const v = Number(part.lots.replace(",", ".")); setPart(null); if (Number.isFinite(v) && v > 0 && v <= p.volume) onClose(p, v >= p.volume ? null : v); }}>Close lots</button>
                        <button type="button" className={`${smallBtn} border-transparent text-muted`} onClick={() => setPart(null)}>Back</button>
                      </>
                    ) : (
                      <>
                        <button type="button" disabled={!canAct} className={smallBtn} onClick={() => setPart({ ticket: p.ticket, lots: String(p.volume) })}>Part</button>
                        <Confirm label="Close" confirm="Close now" danger disabled={!canAct} onGo={() => onClose(p, null)} />
                      </>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        {positions.length > 1 ? <tfoot><tr><td colSpan={7} className="px-3 py-2 text-[12px] text-muted">{positions.length} open trades</td><td className={`${td} whitespace-nowrap text-right ${total >= 0 ? "text-buy" : "text-sell"}`}>{unit === "pct" ? "" : fmtMove(unit, Math.round(total * 10) / 10)}</td><td /></tr></tfoot> : null}
      </table>
    </div>
  );
}

const typeName: Record<string, string> = { buy_limit: "Buy limit", sell_limit: "Sell limit", buy_stop: "Buy stop", sell_stop: "Sell stop", buy_stop_limit: "Buy stop limit", sell_stop_limit: "Sell stop limit" };
export function Orders({ orders, symbols, commands, canAct, onPick, onModify, onCancel }: {
  orders: PendingOrder[]; symbols: SymbolInfo[]; commands: Command[]; canAct: boolean; onPick: (symbol: string) => void;
  onModify: (o: PendingOrder, sl: number | null, tp: number | null, price: number | null) => void; onCancel: (o: PendingOrder) => void;
}) {
  const unit = useUnit();
  if (!orders.length) return <p className="px-4 py-6 text-[14px] text-muted">No orders waiting. A limit or stop order placed from the ticket shows here until it fills.</p>;
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr className="border-b border-border"><th className={th}>Symbol</th><th className={th}>Type</th><th className={th}>{unit === "pct" ? "Size" : "Lots"}</th><th className={th}>Price</th><th className={th}>Stop</th><th className={th}>Target</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {orders.map((o) => {
            const d = symbols.find((s) => s.s === o.symbol)?.digits ?? 5, busy = commands.some((c) => c.ticket === o.ticket && isBusy(c));
            return (
              <tr key={o.ticket} className="border-b border-border/60 last:border-b-0">
                <td className="px-3 py-2"><button type="button" onClick={() => onPick(o.symbol)} className="focus-ring rounded-md text-[13px] text-text underline decoration-border underline-offset-4">{o.symbol}</button></td>
                <td className={`px-3 py-2 text-[13px] ${o.type.startsWith("buy") ? "text-buy" : "text-sell"}`}>{typeName[o.type] ?? o.type}</td>
                <td className={td}>{o.volume}</td>
                <td className="px-3 py-1.5"><LevelCell value={o.price} digits={d} label={`Price of order #${o.ticket}`} disabled={!canAct || busy} onSave={(v) => { if (v != null) onModify(o, o.sl, o.tp, v); }} /></td>
                <td className="px-3 py-1.5"><LevelCell value={o.sl} digits={d} label={`Stop of order #${o.ticket}`} disabled={!canAct || busy} onSave={(v) => onModify(o, v, o.tp, null)} /></td>
                <td className="px-3 py-1.5"><LevelCell value={o.tp} digits={d} label={`Target of order #${o.ticket}`} disabled={!canAct || busy} onSave={(v) => onModify(o, o.sl, v, null)} /></td>
                <td className="px-3 py-1.5 text-right">{busy ? <span className="text-[12px] text-muted">Sending…</span> : <Confirm label="Cancel" confirm="Cancel order" danger disabled={!canAct} onGo={() => onCancel(o)} />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
export function Activity({ commands, events, symbols }: { commands: Command[]; events: TerminalEvent[]; symbols: SymbolInfo[] }) {
  const unit = useUnit();
  const rows = [
    ...commands.map((c) => { const y = symbols.find((s) => s.s === c.symbol); const v = statusView(c, y?.digits ?? 5, unit === "pct" ? "Bybit" : "MT5", pipSizeOf(y)); return { key: `c${c.id}`, at: c.created_at, tone: v.tone, label: v.label, detail: v.detail }; }),
    ...events.map((e) => ({ key: `e${e.id}`, at: e.at, tone: "note" as const, label: e.kind === "trail" ? "Trailing stop" : unit === "pct" ? "J_Bybit" : "MT5", detail: e.body })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 60);
  if (!rows.length) return <p className="px-4 py-6 text-[14px] text-muted">Nothing yet. Every order sent from here is listed with what MT5 answered.</p>;
  return (
    <ul className="divide-y divide-border/60">
      {rows.map((r) => (
        <li key={r.key} className="flex items-baseline gap-3 px-4 py-2">
          <span className="w-[68px] shrink-0 font-mono text-[12px] tabular text-muted">{clock(r.at)}</span>
          <span className={`w-[104px] shrink-0 text-[13px] ${r.tone === "ok" ? "text-buy" : r.tone === "bad" ? "text-sell" : r.tone === "wait" ? "text-text" : "text-chrome-2"}`}>{r.label}</span>
          <span className="min-w-0 break-words text-[13px] text-muted">{r.detail}</span>
        </li>
      ))}
    </ul>
  );
}
