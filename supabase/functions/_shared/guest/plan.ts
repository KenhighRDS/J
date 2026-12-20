// What a guest should be sent right now. Pure (no I/O), so the cron tick and the Node tests run the same rules.
// Times are New York time (the owner's and the guests' clock). The tick runs every 5 minutes.

export type Kind = "welcome" | "morning" | "evening" | "win" | "loss" | "day_up" | "day_down" | "weekly_up" | "weekly_down" | "stall" | "finished" | "expired";

export interface Guest { user_id: string; name: string; claimed_at: string; access_until: string; banned: boolean; devices: number }
export interface PastPush { slot: string; kind: string; status: string; message_id: string | null; opened_at: string | null; created_at: string }
export interface Result { id: string; symbol: string; outcome: "win" | "loss"; pips: number; closed_at: string }
export interface Progress { video_id: string; title: string; position_sec: number; updated_at: string; finished_at: string | null }
export interface Planned {
  slot: string; kind: Kind;
  /** send: push it; folded: a result over the daily cap, counted in the evening total; skipped: recorded so the slot is spent */
  status: "send" | "folded" | "skipped";
  route: string; vars: Record<string, string>; signal_id?: string; video_id?: string;
}

export const RESULT_CAP_PER_DAY = 3;
const MIN = 60_000, HOUR = 60 * MIN;

/** New York calendar date, hour, minute and weekday (0 = Sunday). */
export function nyParts(d: Date): { date: string; hour: number; minute: number; weekday: number } {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, weekday: "short" });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute), weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
}

/** Monday of the New York week that holds `d`, as YYYY-MM-DD. */
export function weekStart(d: Date): string {
  const ny = nyParts(d);
  const day = new Date(`${ny.date}T12:00:00Z`);
  return new Date(day.getTime() - ((ny.weekday + 6) % 7) * 86400e3).toISOString().slice(0, 10);
}

/** FNV-1a: a stable number from a string, so each guest gets their own random-looking times that stay put all day. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** Minute of the New York day for this guest's morning (7:00–8:59) or evening (19:00–20:59) push; null on a skipped day. */
export function slotMinute(userId: string, date: string, slot: "morning" | "evening"): number | null {
  const h = hash32(`${userId}|${date}|${slot}`);
  const skip = slot === "morning" ? 22 : 15;                 // percent of days without this push
  if (h % 100 < skip) return null;
  return (slot === "morning" ? 7 * 60 : 19 * 60) + (Math.floor(h / 100) % 120);
}

const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "-" : ""}${trim(Math.abs(n))}`;
const trim = (n: number) => String(Math.round(n * 10) / 10);
const NAMES: Record<string, string> = { XAUUSD: "Gold", XAGUSD: "Silver", BTCUSD: "Bitcoin", ETHUSD: "Ethereum", US30: "US30", NAS100: "NAS100", US100: "NAS100", SPX500: "S&P 500", US500: "S&P 500" };
/** XAUUSD → Gold, EURUSD → EUR/USD. */
export function symbolName(s: string): string {
  const k = s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return NAMES[k] ?? (/^[A-Z]{6}$/.test(k) ? `${k.slice(0, 3)}/${k.slice(3)}` : s);
}

/** {name}, {pips} (size), {signed} (+87.5 / -32), {symbol}, {wins}, {losses}, {video}; unknown placeholders are dropped. */
export function fill(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "").replace(/\s{2,}/g, " ").trim();
}

export interface Message { id: string; kind: string; title: string; body: string; active: boolean }
/** A message of this kind not sent to this guest in the last 14 days (the oldest one if all were). */
export function pickMessage(messages: Message[], kind: Kind, history: PastPush[], now: Date, seed: string): Message | null {
  const pool = messages.filter((m) => m.active && m.kind === kind);
  if (!pool.length) return null;
  const last = new Map<string, number>();
  for (const p of history) if (p.message_id) last.set(p.message_id, Math.max(last.get(p.message_id) ?? 0, Date.parse(p.created_at)));
  const fresh = pool.filter((m) => (last.get(m.id) ?? 0) < now.getTime() - 14 * 86400e3);
  if (fresh.length) return fresh[hash32(seed) % fresh.length];
  return pool.reduce((a, b) => ((last.get(a.id) ?? 0) <= (last.get(b.id) ?? 0) ? a : b));
}

const sum = (rs: Result[]) => rs.reduce((a, r) => a + r.pips, 0);
function totals(rs: Result[]) {
  const pips = sum(rs);
  return { up: pips >= 0, vars: { wins: String(rs.filter((r) => r.outcome === "win").length), losses: String(rs.filter((r) => r.outcome === "loss").length), pips: trim(Math.abs(pips)), signed: signed(pips) } };
}

/** The pushes due for one guest. `history`: their pushes of the last 15 days. `results`: closed results since the start of
 *  this New York week or the last 24 hours, whichever is earlier. */
export function plan(now: Date, g: Guest, history: PastPush[], results: Result[], progress: Progress[]): Planned[] {
  if (g.banned || g.devices < 1) return [];
  const t = now.getTime(), ny = nyParts(now), minute = ny.hour * 60 + ny.minute;
  const claimed = Date.parse(g.claimed_at), expired = Date.parse(g.access_until) <= t;
  const done = new Set(history.map((p) => p.slot));
  const out: Planned[] = [];
  const base = { name: g.name };
  const sentAt = history.filter((p) => p.status === "sent").map((p) => Date.parse(p.created_at));
  const quietFor = (ms: number) => !sentAt.some((x) => x > t - ms);
  const awake = (from: number, to: number) => ny.hour >= from && ny.hour < to;

  if (!done.has("welcome") && !expired) out.push({ slot: "welcome", kind: "welcome", status: "send", route: "/", vars: base });

  if (expired && !done.has(`expired:${g.access_until}`) && awake(8, 21)) {
    out.push({ slot: `expired:${g.access_until}`, kind: "expired", status: "send", route: "/", vars: base });
  }

  // results: each closed signal once, from claim on; at most 3 a day, the rest go into the evening total
  const today = (iso: string) => nyParts(new Date(iso)).date === ny.date;
  let resultsToday = history.filter((p) => (p.kind === "win" || p.kind === "loss") && p.status === "sent" && today(p.created_at)).length;
  const fresh = results.filter((r) => Date.parse(r.closed_at) > claimed && Date.parse(r.closed_at) > t - 24 * HOUR && !done.has(`sig:${r.id}`))
    .sort((a, b) => Date.parse(a.closed_at) - Date.parse(b.closed_at));
  if (awake(7, 22)) {
    for (const r of fresh) {
      const vars = { ...base, symbol: symbolName(r.symbol), pips: trim(Math.abs(r.pips)), signed: signed(r.pips) };
      const status = resultsToday < RESULT_CAP_PER_DAY ? "send" : "folded";
      if (status === "send") resultsToday++;
      out.push({ slot: `sig:${r.id}`, kind: r.outcome, status, route: `/r/${r.id}`, vars, signal_id: r.id });
    }
  }
  const resultNow = out.some((p) => p.signal_id && p.status === "send");

  // morning and evening, at this guest's own minute; some days have none, but Friday always has its weekly recap
  const week = results.filter((r) => weekStart(new Date(r.closed_at)) === weekStart(now));
  const weekly = ny.weekday === 5 && week.length > 0;
  for (const slot of ["morning", "evening"] as const) {
    const key = `day:${ny.date}:${slot}`;
    const at = slotMinute(g.user_id, ny.date, slot) ?? (slot === "evening" && weekly ? 19 * 60 + (hash32(`${g.user_id}|${ny.date}|weekly`) % 120) : null);
    if (at === null || done.has(key) || minute < at || minute >= at + 90) continue;
    const folded = history.filter((p) => p.status === "folded" && today(p.created_at));
    if (slot === "evening" && (weekly || folded.length)) {
      // a total is never dropped: it waits (within its 90 minutes) for a quiet moment after a result push
      if (resultNow || !quietFor(20 * MIN)) continue;
      if (weekly) {
        const w = totals(week);
        out.push({ slot: key, kind: w.up ? "weekly_up" : "weekly_down", status: "send", route: `/week/${weekStart(now)}`, vars: { ...base, ...w.vars } });
      } else {
        const d = totals(results.filter((r) => today(r.closed_at)));
        out.push({ slot: key, kind: d.up ? "day_up" : "day_down", status: "send", route: `/week/${weekStart(now)}`, vars: { ...base, ...d.vars } });
      }
      continue;
    }
    if (resultNow || !quietFor(90 * MIN)) { out.push({ slot: key, kind: slot, status: "skipped", route: "/", vars: base }); continue; }
    // fewer nudges for a guest who opened none of their last four
    const nudges = [...history].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).filter((p) => p.status === "sent" && ["morning", "evening", "stall"].includes(p.kind)).slice(0, 4);
    const ignoring = slot === "morning" && nudges.length === 4 && nudges.every((p) => !p.opened_at);
    out.push({ slot: key, kind: slot, status: expired || ignoring ? "skipped" : "send", route: "/", vars: base });
  }

  // a video paused for 12 hours, once per pause; a video finished, once
  if (!expired && awake(9, 21) && !resultNow && quietFor(3 * HOUR)) {
    const stalled = progress.find((p) => !p.finished_at && p.position_sec >= 60 && Date.parse(p.updated_at) <= t - 12 * HOUR && !done.has(`stall:${p.video_id}:${p.updated_at}`));
    if (stalled) out.push({ slot: `stall:${stalled.video_id}:${stalled.updated_at}`, kind: "stall", status: "send", route: `/v/${stalled.video_id}`, vars: { ...base, video: stalled.title }, video_id: stalled.video_id });
  }
  if (awake(8, 22)) {
    for (const p of progress) {
      if (p.finished_at && !done.has(`finished:${p.video_id}`) && Date.parse(p.finished_at) > t - 48 * HOUR) {
        out.push({ slot: `finished:${p.video_id}`, kind: "finished", status: "send", route: "/", vars: { ...base, video: p.title }, video_id: p.video_id });
      }
    }
  }
  return out;
}
