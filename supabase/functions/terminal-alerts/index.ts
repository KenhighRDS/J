// terminal-alerts: sends the terminal's notices and looks for new chart patterns.
//   { action: "notify" }  push every notice that is waiting. Called by the database the moment a price alert fires
//                         and by pg_cron every minute while something is unsent.
//   { action: "scan" }    pg_cron, every five minutes while a member has pattern alerts on: read closed candles of
//                         each watched symbol on the chosen timeframes, report new shapes, then send them.
// Only pg_cron and admins can call it. Prices and candles come from the members' own MT5 through J's database;
// nothing here talks to a broker.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { handler, json, readJson, fail, isCronCall } from "../_shared/http.ts";
import { serviceClient } from "../_shared/supabase.ts";
import { requireAdmin } from "../_shared/auth.ts";
import { sendPush, type Device } from "../_shared/fcm.ts";
import { scanPatterns } from "../_shared/terminal/patterns.ts";
import { newsFrom, noticeRoute, type Found } from "../_shared/terminal/alerts.ts";
import type { Bar } from "../_shared/terminal/types.ts";

const BUDGET_MS = 40_000;
interface Notice { id: number; user_id: string; audience: "me" | "members"; kind: "price" | "pattern" | "auto"; symbol: string | null; tf: string | null; title: string; body: string }
interface Job { user_id: string; link_id: string; tfs: string[]; primed: boolean; symbols: string[] }

/** Push every waiting notice to its recipients. A notice is claimed first, so two calls never send it twice. */
async function notify(sb: SupabaseClient): Promise<{ notices: number; devices: number }> {
  const { data, error } = await sb.rpc("terminal_notices_claim", { p_limit: 30 });
  if (error) fail(500, error.message);
  let devices = 0;
  for (const n of (data ?? []) as Notice[]) {
    const { data: who } = await sb.rpc("terminal_notice_recipients", { p_id: n.id });
    const ids = ((who ?? []) as (string | { terminal_notice_recipients: string })[]).map((u) => (typeof u === "string" ? u : u.terminal_notice_recipients));
    let sent = 0;
    if (ids.length) {
      const { data: devs } = await sb.from("devices").select("id,user_id,platform,fcm_token").in("user_id", ids);
      for (const d of (devs ?? []) as Device[]) {
        const r = await sendPush(sb, d, { title: n.title, body: n.body, route: noticeRoute(n.kind), ttlSec: 3600, data: { notification_id: crypto.randomUUID(), type: "alert", notice_id: String(n.id) } }, { kind: "alert" });
        if (r.ok) sent++;
      }
    }
    await sb.from("terminal_notices").update({ sent_count: sent }).eq("id", n.id);
    devices += sent;
  }
  return { notices: (data ?? []).length, devices };
}

/** One pass over every member's watched charts. Candles J does not have fresh are asked for and read on the next pass. */
async function scan(sb: SupabaseClient): Promise<{ members: number; charts: number; waiting: number; found: number }> {
  const started = Date.now();
  const { data, error } = await sb.rpc("terminal_scan_jobs");
  if (error) fail(500, error.message);
  const jobs = (data ?? []) as Job[];
  const cache = new Map<string, { fresh: boolean; found: Found[] }>();   // members who read the same MT5 share the work
  let charts = 0, waiting = 0, found = 0;
  for (const job of jobs) {
    const news: Found[] = [];
    let complete = true;
    for (const tf of job.tfs) for (const symbol of job.symbols) {
      if (Date.now() - started > BUDGET_MS) { complete = false; break; }
      const key = `${job.link_id}|${symbol}|${tf}`;
      let got = cache.get(key);
      if (!got) {
        const { data: res } = await sb.rpc("terminal_scan_bars", { p_link: job.link_id, p_symbol: symbol, p_tf: tf });
        const r = (res ?? { fresh: false, bars: [] }) as { fresh: boolean; bars: number[][] };
        const closed: Bar[] = r.bars.slice(0, -1).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));   // the last candle is still forming
        got = { fresh: r.fresh && closed.length >= 60, found: r.fresh && closed.length >= 60 ? newsFrom(symbol, tf, scanPatterns(closed), closed.length) : [] };
        cache.set(key, got); charts++;
      }
      if (!got.fresh) { waiting++; complete = false; continue; }
      news.push(...got.found);
    }
    // The first complete pass only remembers what is already on the charts; from then on new shapes are told.
    const { data: made } = await sb.rpc("terminal_scan_report", { p_user: job.user_id, p_found: news, p_prime: complete });
    found += Number(made ?? 0);
  }
  return { members: jobs.length, charts, waiting, found };
}

Deno.serve(handler(async (req) => {
  const cron = await isCronCall(req);
  if (!cron) await requireAdmin(req);
  const body = await readJson<{ action?: string }>(req);
  const sb = serviceClient();
  if (body.action === "notify") return json(await notify(sb));
  if (body.action === "scan") { const s = await scan(sb); return json({ ...s, ...(await notify(sb)) }); }
  fail(400, "Unknown action");
}));
