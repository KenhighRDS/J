// Closed trades of the linked MT5 account, as the EA reported them. Results are in pips: the page never shows money.
import { useState } from "react";
import { closeReason, closedMove, fmtBrokerTime, fmtMove, fmtPrice, historyTotals, type ClosedTrade } from "../../lib/terminal/math";
import { useUnit } from "./unit";
import { StrategyTag } from "../../components/StrategyTag";
import type { Strategy } from "../../lib/strategy";

const th = "whitespace-nowrap px-3 py-2 text-left text-[12px] font-normal text-muted";
const td = "whitespace-nowrap px-3 py-2 font-mono text-[13px] tabular";

export function History({ trades, autoTag, symbol, eaVersion, eaOk, online, onOpen, open, marks, onMarks }: {
  /** null while the first answer is on its way */
  trades: ClosedTrade[] | null;
  /** the strategy that opened a trade by itself, by position ticket */
  autoTag?: (ticket: number | null) => Strategy | null; symbol: string | null; eaVersion: string | null; eaOk: boolean; online: boolean;
  onOpen: (t: ClosedTrade) => void;
  /** the trade the chart was last taken to */
  open: number | null;
  /** closed trades are marked on the charts */
  marks: boolean; onMarks: (on: boolean) => void;
}) {
  const [only, setOnly] = useState(false);
  const unit = useUnit();
  if (!eaOk) {
    return (
      <p className="max-w-[64ch] px-4 py-6 text-[14px] leading-relaxed text-muted">
        The trade history needs version 1.12 or newer of the J Terminal EA. This MT5 runs {eaVersion ? `version ${eaVersion}` : "an older one"}.
        Download the EA again under Settings, compile it in MetaEditor and put it back on the chart. Your connection code stays the same.
      </p>
    );
  }
  if (trades == null) return <p className="px-4 py-6 text-[14px] text-muted">Loading…</p>;
  if (!trades.length) {
    return <p className="max-w-[64ch] px-4 py-6 text-[14px] leading-relaxed text-muted">
      No closed trades yet. {online ? `${unit === "pct" ? "J_Bybit" : "MT5"} sends the trades closed in the last 12 months, a few at a time, so a long history takes a minute to arrive.` : `${unit === "pct" ? "J_Bybit" : "MT5"} is offline: the history arrives when it is back.`}
    </p>;
  }
  const list = only && symbol ? trades.filter((t) => t.symbol === symbol) : trades, sum = historyTotals(list, unit);
  const seg = (on: boolean) => `focus-ring h-8 shrink-0 rounded-[9px] px-2.5 text-[13px] ${on ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 pt-3">
        {symbol ? (
          <div className="flex gap-1 rounded-[12px] border border-border p-1" role="group" aria-label="Which trades">
            <button type="button" aria-pressed={!only} onClick={() => setOnly(false)} className={seg(!only)}>All symbols</button>
            <button type="button" aria-pressed={only} onClick={() => setOnly(true)} className={seg(only)}>{symbol}</button>
          </div>
        ) : null}
        <p className="text-[13px] text-muted">
          <span className="text-text">{sum.trades}</span> {sum.trades === 1 ? "trade" : "trades"}, <span className="text-buy">{sum.wins}</span> won, <span className="text-sell">{sum.losses}</span> lost,{" "}
          <span className={`font-mono tabular ${sum.pips > 0 ? "text-buy" : sum.pips < 0 ? "text-sell" : "text-text"}`}>{fmtMove(unit, sum.pips)}</span>
        </p>
        <label className="ml-auto flex cursor-pointer items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" checked={marks} onChange={(e) => onMarks(e.target.checked)} className="h-4 w-4 accent-[#bfc3c9]" />
          Mark them on the chart
        </label>
      </div>
      {list.length ? (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead><tr className="border-b border-border"><th className={th}>Closed</th><th className={th}>Symbol</th><th className={th}>Side</th><th className={th}>{unit === "pct" ? "Size" : "Lots"}</th><th className={th}>Opened</th><th className={th}>Open</th><th className={th}>Close</th><th className={`${th} text-right`}>Result</th><th className={th}>How it closed</th></tr></thead>
            <tbody>
              {list.map((t) => {
                const d = t.digits ?? 5, pips = closedMove(unit, t), on = open === t.deal, auto = autoTag?.(t.position_id) ?? null;
                return (
                  <tr key={t.deal} className={`border-b border-border/60 last:border-b-0 ${on ? "bg-surface-2" : ""}`}>
                    <td className={`${td} text-muted`}>{fmtBrokerTime(t.closed_at)}</td>
                    <td className="px-3 py-2">
                      <button type="button" onClick={() => onOpen(t)} aria-label={`Show the ${t.symbol} trade closed ${fmtBrokerTime(t.closed_at)} on the chart`} title="Show on the chart"
                        className="focus-ring rounded-md text-[13px] text-text underline decoration-border underline-offset-4">{t.symbol}</button>
                      {auto ? <span className="mt-1 block"><StrategyTag strategy={auto} /></span> : null}
                    </td>
                    <td className={`px-3 py-2 text-[13px] ${t.side === "buy" ? "text-buy" : "text-sell"}`}>{t.side === "buy" ? "Buy" : "Sell"}</td>
                    <td className={td}>{t.volume}</td>
                    <td className={`${td} text-muted`}>{fmtBrokerTime(t.opened_at) || "–"}</td>
                    <td className={td}>{fmtPrice(t.price_open, d)}</td>
                    <td className={td}>{fmtPrice(t.price_close, d)}</td>
                    <td className={`${td} text-right ${pips == null ? "text-muted" : pips > 0 ? "text-buy" : pips < 0 ? "text-sell" : "text-text"}`}>{pips == null ? "–" : fmtMove(unit, pips)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-[13px] text-muted">{closeReason(t, undefined, unit)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="px-4 py-6 text-[14px] text-muted">No closed trades on {symbol}.</p>}
      <p className="px-3 pb-3 pt-2 text-[12px] text-muted">{unit === "pct" ? "Times are UTC, as on the chart." : "Times are the broker's, as on the chart and in MT5."} Press a symbol to see that trade on the chart.</p>
    </div>
  );
}
