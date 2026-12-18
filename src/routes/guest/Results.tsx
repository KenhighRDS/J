// Results a guest may see: only trades that already closed, in pips, never the entry, stop or target. Each one and each
// week can be shared as a picture.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, Empty, Spinner } from "../../components/ui";
import { ShareCard, chromeText, type ShareFormat } from "../../components/ShareCard";
import { PromoSignalShots, type SignalShots } from "../../components/PromoCard";
import { renderPng, sharePng } from "../../lib/share";
import { guestResult, guestResults, guestWeek, guestWeeks, mondayOf, resultShots, signedPips, symbolName, type GuestResult, type GuestWeek, type GuestWeekRow } from "../../lib/guest";
import type { Signal } from "../../lib/types";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const weekLabel = (start: string) => { const d = new Date(`${start}T12:00:00`); const e = new Date(d.getTime() + 4 * 86400e3); return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })} – ${e.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`; };
const tone = (n: number) => (n >= 0 ? "text-buy" : "text-sell");

function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | null; error: boolean } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => { let alive = true; setData(null); setError(false); fn().then((d) => { if (alive) setData(d); }, () => { if (alive) setError(true); }); return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error };
}

function ResultRow({ r }: { r: GuestResult }) {
  return (
    <li className="border-b border-border last:border-b-0">
      <Link to={`/r/${r.id}`} className="focus-ring flex items-center gap-3 py-3.5">
        <span className={`h-2 w-2 shrink-0 rounded-full ${r.outcome === "win" ? "bg-buy" : "bg-sell"}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px]">{symbolName(r.symbol)} <span className="text-muted">{r.direction === "buy" ? "buy" : "sell"}</span></span>
          <span className="block text-[13px] text-muted">{day(r.closed_at)} · {time(r.closed_at)}</span>
        </span>
        <span className={`font-mono text-[17px] tabular ${tone(r.pips)}`}>{signedPips(r.pips)}<span className="ml-1 text-[12px] text-muted">pips</span></span>
      </Link>
    </li>
  );
}

export function Results() {
  const { data: rows, error } = useLoad(() => guestResults(30), []);
  const { data: weeks } = useLoad(() => guestWeeks(), []);
  const thisWeek = mondayOf(new Date());
  const current = weeks?.find((w) => w.start === thisWeek) ?? null;
  return (
    <div className="mx-auto w-full max-w-2xl px-5 pt-5 pb-10">
      <h1 className="text-[28px] font-semibold tracking-tight">Results</h1>
      <p className="mt-1 text-[14px] text-muted">Every trade we closed, in pips.</p>
      {current && <WeekTile w={current} current />}
      {error ? <Empty title="Results couldn't load" body="Check your connection and open this page again." />
        : !rows ? <div className="grid place-items-center py-16"><Spinner /></div>
        : rows.length === 0 ? <Empty title="No closed trades yet" body="You'll get a notification when the next one closes." />
        : <ul className="mt-6">{rows.map((r) => <ResultRow key={r.id} r={r} />)}</ul>}
      {weeks && weeks.filter((w) => w.start !== thisWeek).length > 0 && (
        <section className="mt-9">
          <h2 className="mb-2 text-[13px] text-muted">Past weeks</h2>
          <div className="flex flex-col gap-2">{weeks.filter((w) => w.start !== thisWeek).map((w) => <WeekTile key={w.start} w={w} />)}</div>
        </section>
      )}
    </div>
  );
}

function WeekTile({ w, current }: { w: GuestWeekRow; current?: boolean }) {
  return (
    <Link to={`/week/${w.start}`} className={`focus-ring flex items-center gap-4 rounded-[16px] border border-border bg-surface px-4 py-3.5 ${current ? "mt-5" : ""}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px]">{current ? "This week" : weekLabel(w.start)}</span>
        <span className="block text-[13px] text-muted">{w.wins} won · {w.losses} lost</span>
      </span>
      <span className={`font-mono text-[20px] tabular ${tone(w.pips)}`}>{signedPips(w.pips)}</span>
    </Link>
  );
}

function Back({ to = "/r" }: { to?: string }) {
  const nav = useNavigate();
  return (
    <button type="button" onClick={() => (window.history.length > 1 ? nav(-1) : nav(to))} aria-label="Back" className="focus-ring -ml-2 grid h-11 w-11 place-items-center rounded-full">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 5l-7 7 7 7" /></svg>
    </button>
  );
}

/** Signed image link → data URL, so the share picture never touches a cross-origin image. */
async function asDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(typeof r.result === "string" ? r.result : null); r.onerror = () => resolve(null); r.readAsDataURL(blob); });
  } catch { return null; }
}

/** The fields the shared before/after card reads, from a guest result (no levels). */
const asSignal = (r: GuestResult) => ({ id: r.id, base_symbol: symbolName(r.symbol), direction: r.direction, order_type: "market", status: "closed", result_pips: r.pips, close_reason: r.reason, closed_at: r.closed_at, created_at: r.closed_at, sent_at: null, triggered_at: null }) as unknown as Signal;

function ShareButtons({ cardRef, name, title }: { cardRef: React.RefObject<HTMLDivElement | null>; name: string; title: string }) {
  const [busy, setBusy] = useState(false);
  const share = async () => {
    if (!cardRef.current) return;
    setBusy(true);
    try { await sharePng(await renderPng(cardRef.current), `${name}.png`, title); } catch { /* cancelled */ } finally { setBusy(false); }
  };
  return <Button full busy={busy} onClick={() => void share()}>Share picture</Button>;
}

export function ResultPage() {
  const { id = "" } = useParams();
  const { data: r, error } = useLoad(() => guestResult(id), [id]);
  const [shots, setShots] = useState<SignalShots | null>(null);
  const [format, setFormat] = useState<ShareFormat>("post");
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!r?.shots) { setShots({}); return; }
    let alive = true;
    void resultShots(r.id).then(async (s) => { const [open, close] = await Promise.all([asDataUrl(s.open), asDataUrl(s.close)]); if (alive) setShots({ open, close }); }).catch(() => { if (alive) setShots({}); });
    return () => { alive = false; };
  }, [r]);
  if (error) return <div className="px-5 pt-3"><Back /><Empty title="This result isn't available" body="It may be older than 30 days." /></div>;
  if (!r) return <div className="grid h-full place-items-center"><Spinner /></div>;
  const hasShots = Boolean(shots?.open || shots?.close);
  return (
    <div className="mx-auto w-full max-w-2xl px-5 pt-3 pb-10">
      <Back />
      <p className="mt-2 text-[14px] text-muted">{day(r.closed_at)} · {time(r.closed_at)}</p>
      <h1 className="mt-1 text-[30px] font-semibold tracking-tight">{symbolName(r.symbol)} <span className="text-muted">{r.direction}</span></h1>
      <p className={`mt-4 font-mono text-[56px] font-semibold leading-none tracking-tight tabular ${tone(r.pips)}`}>{signedPips(r.pips)}<span className="ml-2 font-sans text-[17px] font-normal text-muted">pips</span></p>
      <p className="mt-2 text-[15px] text-muted">{r.outcome === "win" ? (r.reason === "tp" ? "Target hit." : "Closed in profit.") : (r.reason === "sl" ? "Stop hit." : "Closed at a loss.")}</p>

      {shots === null ? <div className="grid place-items-center py-12"><Spinner /></div> : hasShots && (
        <section className="mt-8 grid gap-4 sm:grid-cols-2">
          {shots.open && <figure><img src={shots.open} alt="Chart when the trade opened" className="w-full rounded-[14px] border border-border" /><figcaption className="mt-1.5 text-[13px] text-muted">Before: where we entered</figcaption></figure>}
          {shots.close && <figure><img src={shots.close} alt="Chart when the trade closed" className="w-full rounded-[14px] border border-border" /><figcaption className="mt-1.5 text-[13px] text-muted">After: where we closed</figcaption></figure>}
        </section>
      )}

      {shots !== null && (
        <section className="mt-8">
          <Formats format={format} setFormat={setFormat} />
          <div className="mt-3"><ShareButtons cardRef={card} name={`J-${symbolName(r.symbol).replace("/", "")}-${r.closed_at.slice(0, 10)}`} title="J result" /></div>
          {hasShots ? <PromoSignalShots cardRef={card} signal={asSignal(r)} shots={shots} format={format} /> : <ResultCard cardRef={card} r={r} format={format} />}
        </section>
      )}
    </div>
  );
}

function Formats({ format, setFormat }: { format: ShareFormat; setFormat: (f: ShareFormat) => void }) {
  return (
    <div role="radiogroup" aria-label="Picture size" className="inline-flex rounded-[12px] border border-border p-1 text-[13px]">
      {(["post", "story"] as const).map((f) => (
        <button key={f} type="button" role="radio" aria-checked={format === f} onClick={() => setFormat(f)} className={`focus-ring rounded-[9px] px-3 py-1.5 ${format === f ? "bg-surface-2 text-text" : "text-muted"}`}>{f === "post" ? "Post" : "Story"}</button>
      ))}
    </div>
  );
}

const mono = "'JetBrains Mono Variable', ui-monospace, monospace";
function ResultCard({ cardRef, r, format }: { cardRef: React.RefObject<HTMLDivElement | null>; r: GuestResult; format: ShareFormat }) {
  return (
    <ShareCard ref={cardRef} format={format} footer="J signals">
      <div style={{ fontSize: 34, color: "#8E8E93" }}>{day(r.closed_at)}</div>
      <div style={{ marginTop: format === "story" ? 260 : 150, fontSize: 120, fontWeight: 700, letterSpacing: -3, lineHeight: 1, ...chromeText }}>{symbolName(r.symbol)}</div>
      <div style={{ marginTop: 18, fontSize: 56, fontWeight: 600, color: r.direction === "buy" ? "#2FBF71" : "#E5484D" }}>{r.direction.toUpperCase()}</div>
      <div style={{ marginTop: 90, fontFamily: mono, fontSize: 170, fontWeight: 600, lineHeight: 1, ...chromeText }}>{signedPips(r.pips)}</div>
      <div style={{ marginTop: 12, fontSize: 44, color: "#BFC3C9" }}>pips</div>
    </ShareCard>
  );
}

export function WeekPage() {
  const { start = "" } = useParams();
  const { data: w, error } = useLoad(() => guestWeek(start), [start]);
  const [format, setFormat] = useState<ShareFormat>("post");
  const card = useRef<HTMLDivElement>(null);
  if (error) return <div className="px-5 pt-3"><Back /><Empty title="This week isn't available" /></div>;
  if (!w) return <div className="grid h-full place-items-center"><Spinner /></div>;
  return (
    <div className="mx-auto w-full max-w-2xl px-5 pt-3 pb-10">
      <Back />
      <p className="mt-2 text-[14px] text-muted">Week of {weekLabel(w.start)}</p>
      <p className={`mt-2 font-mono text-[56px] font-semibold leading-none tracking-tight tabular ${tone(w.pips)}`}>{signedPips(w.pips)}<span className="ml-2 font-sans text-[17px] font-normal text-muted">pips</span></p>
      <p className="mt-2 text-[15px] text-muted">{w.wins} won · {w.losses} lost</p>
      {w.results.length > 0 && <ul className="mt-6">{w.results.slice().reverse().map((r) => <ResultRow key={r.id} r={r} />)}</ul>}
      {w.results.length > 0 && (
        <section className="mt-8">
          <Formats format={format} setFormat={setFormat} />
          <div className="mt-3"><ShareButtons cardRef={card} name={`J-week-${w.start}`} title="J week" /></div>
          <WeekCard cardRef={card} w={w} format={format} />
        </section>
      )}
    </div>
  );
}

export function WeekCard({ cardRef, w, format, inline }: { cardRef?: React.RefObject<HTMLDivElement | null>; w: GuestWeek; format: ShareFormat; inline?: boolean }) {
  const story = format === "story";
  const rows = w.results.slice(-(story ? 9 : 6));
  return (
    <ShareCard ref={cardRef} format={format} footer="J signals" inline={inline}>
      <div style={{ fontSize: 34, color: "#8E8E93" }}>Week of {weekLabel(w.start)}</div>
      <div style={{ marginTop: story ? 120 : 40, fontFamily: mono, fontSize: 168, fontWeight: 600, lineHeight: 1, letterSpacing: -4, ...chromeText }}>{signedPips(w.pips)}</div>
      <div style={{ marginTop: 14, fontSize: 44, color: "#BFC3C9" }}>pips · {w.wins} won · {w.losses} lost</div>
      <div style={{ marginTop: story ? 90 : 56, display: "flex", flexDirection: "column", gap: 16 }}>
        {rows.map((r) => (
          <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 22, background: "rgba(20,20,22,0.85)", border: "1px solid #232326", borderRadius: 22, padding: "20px 28px", fontSize: 38 }}>
            <span style={{ width: 16, height: 16, borderRadius: 8, background: r.outcome === "win" ? "#2FBF71" : "#E5484D" }} />
            <span style={{ flex: 1 }}>{symbolName(r.symbol)} <span style={{ color: "#8E8E93" }}>{new Date(r.closed_at).toLocaleDateString(undefined, { weekday: "short" })}</span></span>
            <span style={{ fontFamily: mono, color: r.pips >= 0 ? "#2FBF71" : "#E5484D" }}>{signedPips(r.pips)}</span>
          </div>
        ))}
      </div>
    </ShareCard>
  );
}
