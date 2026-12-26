import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Empty, PageTitle, Spinner } from "../components/ui";
import { StatusChip } from "../components/StatusChip";
import { supabase } from "../lib/supabase";
import { countdown, headline, pips, timeShort } from "../lib/format";
import type { Profile, Receipt, Signal } from "../lib/types";
import { useRealtime } from "../hooks/useRealtime";
import { WannBadge } from "../components/WannCard";
import { StrategyTag } from "../components/StrategyTag";
import { groupOf, loadFilter, markRenameNoteSeen, renameNoteDue, resultsByStrategy, saveFilter, strategyOf } from "../lib/strategy";

type Row = Receipt & { signal: Signal };

export function Home({ profile, channels, preview }: { profile: Profile; channels?: string[] | null; preview?: Row[] }) {
  const hasWann = (channels ?? []).includes("wann");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [now, setNow] = useState(Date.now());
  const [wann, setWann] = useState<{ live: number } | null>(null);
  const [filter, setFilter] = useState(loadFilter);
  const pick = (v: string) => { setFilter(v); saveFilter(v); };
  // shown on this visit only: marked seen as soon as it appears, so it is gone the next time
  const [renameNote, setRenameNote] = useState(false);
  useEffect(() => { if (renameNoteDue(channels, localStorage)) { setRenameNote(true); markRenameNoteSeen(localStorage); } }, [channels]);
  useEffect(() => { void (async () => { if (!hasWann) { setWann(null); return; } const { count } = await supabase.from("wann_calls").select("id", { count: "exact", head: true }).eq("status", "live").gte("kickoff_utc", new Date().toISOString()); setWann({ live: count ?? 0 }); })(); }, [profile.id, hasWann]);
  const load = useCallback(async () => {
    if (preview) { setRows(preview); return; }
    const { data } = await supabase.from("receipts").select("*, signal:signals(*)").eq("user_id", profile.id).eq("kind", "ea").order("created_at", { ascending: false }).limit(200);
    setRows(((data ?? []) as Row[]).filter((r) => r.signal));
  }, [profile.id, preview]);
  useEffect(() => { void load(); }, [load]);
  useRealtime([{ table: "receipts", filter: `user_id=eq.${profile.id}` }, { table: "signals" }], () => { void load(); }, [profile.id]);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);

  if (!rows) return <div className="mx-auto w-full max-w-md lg:max-w-3xl"><PageTitle>Signals</PageTitle><div className="flex justify-center py-16"><Spinner /></div></div>;
  // one filter button per strategy (or symbol) this member has signals from; shown once there is more than one
  const groups = [...new Map(rows.filter((r) => !r.signal.is_test).map((r) => { const g = groupOf(r.signal); return [g.key, g] as const; })).values()];
  const active = groups.some((g) => g.key === filter) ? filter : "all";
  const listed = active === "all" ? rows : rows.filter((r) => groupOf(r.signal).key === active);
  const live = listed.filter((r) => r.signal.status === "live" || r.signal.status === "triggered");
  const history = listed.filter((r) => !live.includes(r));
  const results = resultsByStrategy(listed.map((r) => r.signal));
  return (
    <div className="mx-auto w-full max-w-md lg:max-w-3xl pb-4">
      <PageTitle>Signals</PageTitle>
      {wann && <Link to="/wann" className="focus-ring mx-4 mb-3 flex items-center gap-3 rounded-[16px] border border-border bg-surface px-4 py-3"><WannBadge /><span className="flex-1 text-[15px]">{wann.live} live {wann.live === 1 ? "call" : "calls"} this week</span><span className="text-muted">›</span></Link>}
      {renameNote && (
        <div role="status" className="mx-4 mb-3 flex items-start gap-3 rounded-[16px] border border-border bg-surface px-4 py-3">
          <p className="min-w-0 flex-1 text-[14px] leading-snug text-muted"><span className="text-text">Gold is now called Gold Retrace.</span> Same signals, same switch. Gold Breakout is a separate strategy, off unless an admin turns it on for you.</p>
          <button type="button" onClick={() => setRenameNote(false)} aria-label="Dismiss" className="focus-ring -mr-2 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center text-muted"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        </div>
      )}
      {rows.length === 0 && <Empty title="No signals yet" body="When a trade is called, it rings here with everything to copy." />}
      {groups.length > 1 && (
        <div className="-mt-1 mb-3 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Show signals from">
          {[{ key: "all", name: "All" }, ...groups].map((g) => (
            <button key={g.key} type="button" aria-pressed={active === g.key} onClick={() => pick(g.key)}
              className={`focus-ring h-9 shrink-0 rounded-full border px-3.5 text-[14px] ${active === g.key ? "border-text bg-text text-black" : "border-border text-muted"}`}>{g.name}</button>
          ))}
        </div>
      )}
      {results.length > 0 && (
        <p className="mb-3 px-5 text-[13px] text-muted">
          {results.map((x, i) => <span key={x.key}>{i > 0 && <span aria-hidden> · </span>}{x.name} <span className={`font-mono tabular ${x.pips > 0 ? "text-buy" : x.pips < 0 ? "text-sell" : ""}`}>{pips(x.pips)}</span> pips</span>)}
        </p>
      )}
      {live.length > 0 && (
        <section className="px-4 space-y-2 lg:grid lg:grid-cols-2 lg:gap-3 lg:space-y-0">
          {live.map((r) => {
            const s = r.signal; const left = s.expires_at ? new Date(s.expires_at).getTime() - now : null;
            return (
              <Link key={r.id} to={`/signal/${s.id}`} className="focus-ring flex items-center gap-3 rounded-[16px] border border-chrome-3/50 bg-surface-2 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[17px] font-semibold"><span>{s.base_symbol}</span> <span className={s.direction === "buy" ? "text-buy" : "text-sell"}>{headline("", s.direction, s.order_type).trim()}</span></p>
                  {strategyOf(s) && <div className="mt-1"><StrategyTag strategy={strategyOf(s)!} /></div>}
                  <p className="text-[13px] text-muted">{s.status === "triggered" ? "Triggered" : s.order_type === "market" ? "Expires soon" : "Pending"} · {timeShort(s.sent_at ?? s.created_at)}{s.is_test ? " · TEST" : ""}</p>
                </div>
                <span className="font-mono tabular text-[20px]">{s.status === "triggered" ? "·" : left == null ? "LIVE" : countdown(Math.max(0, left))}</span>
              </Link>
            );
          })}
        </section>
      )}
      {history.length > 0 && (
        <section className={`px-4 ${live.length ? "mt-5" : ""}`}>
          <ul className="divide-y divide-border rounded-[16px] border border-border bg-surface">
            {history.map((r) => { const s = r.signal; return (
              <li key={r.id}>
                <Link to={`/signal/${s.id}`} className="focus-ring flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px]"><span>{s.base_symbol}</span> <span className={s.direction === "buy" ? "text-buy" : "text-sell"}>{headline("", s.direction, s.order_type).trim()}</span>{s.is_test && <span className="text-muted"> · TEST</span>}</p>
                    {strategyOf(s) && <div className="mt-0.5"><StrategyTag strategy={strategyOf(s)!} /></div>}
                    <p className="text-[13px] text-muted">{timeShort(s.sent_at ?? s.created_at)} · {s.status === "closed" ? (s.close_reason ? s.close_reason.toUpperCase() : "closed") : s.status}</p>
                  </div>
                  <span className={`font-mono tabular text-[15px] ${s.result_pips == null ? "text-muted" : s.result_pips > 0 ? "text-buy" : s.result_pips < 0 ? "text-sell" : ""}`}>{s.result_pips == null ? "–" : pips(s.result_pips)}</span>
                  <StatusChip status={r.status} />
                </Link>
              </li>); })}
          </ul>
        </section>
      )}
    </div>
  );
}
