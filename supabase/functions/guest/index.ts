// guest: the invite-only video funnel.
//   { action: "claim", code, platform, installed }  no sign-in: turns a one-time invite code into a signed-in guest on this phone
//   { action: "video", video_id }                   guest: a short-lived signed link to the video (needs a phone that gets pushes)
//   { action: "shots", signal_id }                  guest: before/after chart images of a closed result
//   { action: "thumbs" }                            guest: a signed picture link for each video
//   { action: "tick" }                              pg_cron every 5 minutes: welcome, results, morning/evening, weekly, stall, finished, expired pushes
//   { action: "remove", user_id }                   admin: delete a guest completely
//   { action: "sample", message_id }                admin: send one message to the admin's own phones, to proof-read it
//   { action: "status" }                            admin: whether video links are signed (BUNNY_TOKEN_KEY is set)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { handler, json, readJson, fail, isCronCall } from "../_shared/http.ts";
import { requireUser, requireAdmin } from "../_shared/auth.ts";
import { serviceClient } from "../_shared/supabase.ts";
import { SITE_URL } from "../_shared/env.ts";
import { sendPush, type Device } from "../_shared/fcm.ts";
import { signBunnyUrl, signedVideoUrl, cleanHlsUrl, videoFolder, type BunnyScheme } from "../_shared/guest/bunny.ts";
import { plan, pickMessage, fill, type Guest, type PastPush, type Result, type Progress, type Message } from "../_shared/guest/plan.ts";

type SB = ReturnType<typeof serviceClient>;
interface Body { action?: string; code?: string; platform?: string; installed?: boolean; video_id?: string; signal_id?: string; user_id?: string; message_id?: string }

const VIDEO_TTL_SEC = 6 * 3600;
const MAX_FAILED_CLAIMS_PER_HOUR = 20;

async function sha256(s: string): Promise<string> {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
}
function callerIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? req.headers.get("cf-connecting-ip") ?? "").split(",")[0].trim() || "unknown";
}

async function claim(req: Request, b: Body): Promise<Response> {
  const sb = serviceClient();
  const ipHash = await sha256(`j-guest|${callerIp(req)}`);
  const { count } = await sb.from("guest_claim_attempts").select("ip_hash", { count: "exact", head: true })
    .eq("ip_hash", ipHash).eq("ok", false).gt("at", new Date(Date.now() - 3600e3).toISOString());
  if ((count ?? 0) >= MAX_FAILED_CLAIMS_PER_HOUR) fail(429, "Too many tries. Wait an hour, then try again.");

  const { data: invite } = await sb.rpc("guest_take_invite", { p_code: String(b.code ?? "") }).maybeSingle<{ id: string | null; name: string; guest_id: string | null }>();
  if (!invite?.id) {
    await sb.from("guest_claim_attempts").insert({ ip_hash: ipHash, ok: false });
    fail(404, "This invite code is used, expired or wrong. Ask for a new link.");
  }
  let created: string | null = null;
  try {
    let userId = invite.guest_id, email: string;
    if (userId) {
      const { data, error } = await sb.auth.admin.getUserById(userId);
      if (error || !data.user?.email) throw new Error(error?.message ?? "guest not found");
      email = data.user.email;
    } else {
      email = `g-${crypto.randomUUID()}@guests.invalid`;
      const { data, error } = await sb.auth.admin.createUser({ email, email_confirm: true, user_metadata: { name: invite.name, guest: true } });
      if (error || !data.user) throw new Error(error?.message ?? "could not create the guest");
      userId = data.user.id; created = userId;
    }
    const { error: finishErr } = await sb.rpc("guest_finish_claim", { p_invite: invite.id, p_user: userId, p_platform: b.platform ?? null, p_installed: b.installed === true });
    if (finishErr) throw new Error(finishErr.message);
    const { data: link, error: linkErr } = await sb.auth.admin.generateLink({ type: "magiclink", email });
    if (linkErr || !link.properties?.hashed_token) throw new Error(linkErr?.message ?? "could not sign in");
    await sb.from("guest_claim_attempts").insert({ ip_hash: ipHash, ok: true });
    return json({ token_hash: link.properties.hashed_token, name: invite.name });
  } catch (e) {
    if (created) await sb.auth.admin.deleteUser(created);   // its guest row goes with it, so the code can be used again cleanly
    await sb.rpc("guest_unclaim", { p_invite: invite.id });
    console.error("guest claim", e);
    fail(500, "Could not open your access. Try again in a minute.");
  }
}

/** The calling guest, still allowed to watch. */
async function activeGuest(req: Request, sb: SB): Promise<{ user_id: string; name: string; access_until: string }> {
  const u = await requireUser(req);
  const { data: g } = await sb.from("guests").select("user_id,name,access_until,banned_at").eq("user_id", u.id).maybeSingle();
  if (!g) fail(403, "Guests only");
  if (g.banned_at) fail(403, "Your access was removed");
  return g;
}

async function video(req: Request, b: Body): Promise<Response> {
  const sb = serviceClient();
  const g = await activeGuest(req, sb);
  if (Date.parse(g.access_until) <= Date.now()) fail(403, "Your access has ended");
  const { count } = await sb.from("devices").select("id", { count: "exact", head: true }).eq("user_id", g.user_id);
  if (!count) fail(412, "Turn on notifications to watch");
  const { data: v } = await sb.from("guest_videos").select("id,title,hls_url").eq("id", b.video_id ?? "").eq("active", true).maybeSingle();
  if (!v) fail(404, "Video not found");
  const key = Deno.env.get("BUNNY_TOKEN_KEY");
  if (!key) return json({ url: cleanHlsUrl(v.hls_url), title: v.title, signed: false, expires_in: VIDEO_TTL_SEC });
  const scheme = await bunnyScheme(v.hls_url, key);
  if (!scheme) fail(502, "The video host refused the link. Ask Kenny to check the video settings.");
  const url = await signedVideoUrl(v.hls_url, key, Math.floor(Date.now() / 1000), VIDEO_TTL_SEC, scheme);
  return json({ url, title: v.title, signed: true, expires_in: VIDEO_TTL_SEC });
}

// Bunny pull zones accept one of two token kinds: BUNNY_TOKEN_SCHEME pins one, else the first one the zone takes is remembered
let workingScheme: BunnyScheme | null = null;
async function bunnyScheme(hls: string, key: string): Promise<BunnyScheme | null> {
  const set = Deno.env.get("BUNNY_TOKEN_SCHEME");
  if (set === "sha256" || set === "hs256") return set;
  if (workingScheme) return workingScheme;
  const now = Math.floor(Date.now() / 1000);
  for (const scheme of ["hs256", "sha256"] as const) {
    const status = await bunnyStatus(await signedVideoUrl(hls, key, now, 300, scheme));
    if (status === 200) return (workingScheme = scheme);
    console.warn("guest video: bunny answered", status, "for", scheme);
  }
  return null;
}

/** Status Bunny gives a link (0 when unreachable). Sends the app's address as referrer, as the player does: Bunny libraries
 *  that block direct file access refuse requests without one. */
async function bunnyStatus(url: string): Promise<number> {
  try {
    const r = await fetch(url, { headers: { Referer: `${SITE_URL}/` }, signal: AbortSignal.timeout(6000) });
    await r.body?.cancel();
    return r.status;
  } catch { return 0; }
}

// The picture for each video: Bunny's thumbnail.jpg, else its moving preview.webp (a custom thumbnail gets another name)
const THUMB_FILES = ["thumbnail.jpg", "preview.webp"];
const thumbFile = new Map<string, string>();
async function thumbs(req: Request): Promise<Response> {
  const sb = serviceClient();
  await activeGuest(req, sb);
  const { data: vids } = await sb.from("guest_videos").select("id,hls_url").eq("active", true);
  const key = Deno.env.get("BUNNY_TOKEN_KEY");
  const now = Math.floor(Date.now() / 1000);
  const out: Record<string, string> = {};
  await Promise.all((vids ?? []).map(async (v) => {
    const clean = cleanHlsUrl(v.hls_url), folder = videoFolder(clean), base = new URL(clean).origin + folder;
    const scheme = key ? await bunnyScheme(v.hls_url, key) : null;
    if (key && !scheme) return;
    const link = (file: string) => key && scheme ? signBunnyUrl(base + file, key, now + VIDEO_TTL_SEC, { directory: true, pathAllowed: folder, scheme }) : Promise.resolve(base + file);
    if (!thumbFile.has(clean)) {
      for (const f of THUMB_FILES) if (await bunnyStatus(await link(f)) === 200) { thumbFile.set(clean, f); break; }
    }
    const f = thumbFile.get(clean);
    if (f) out[v.id] = await link(f);
  }));
  return json({ thumbs: out, expires_in: VIDEO_TTL_SEC });
}

async function shots(req: Request, b: Body): Promise<Response> {
  const sb = serviceClient();
  await activeGuest(req, sb);
  const { data: s } = await sb.from("signals").select("id,status,is_test,outcome,shot_open,shot_close").eq("id", b.signal_id ?? "").maybeSingle();
  if (!s || s.status !== "closed" || s.is_test || !["win", "loss"].includes(s.outcome)) fail(404, "Result not found");
  const sign = async (p: string | null) => p ? (await sb.storage.from("trade-shots").createSignedUrl(p, 600)).data?.signedUrl ?? null : null;
  const [open, close] = await Promise.all([sign(s.shot_open), sign(s.shot_close)]);
  return json({ open, close });
}

/** Sends one planned push to every phone of the user; the row is written first so it can never go out twice. */
async function deliver(sb: SB, userId: string, p: { slot: string; kind: string; status: string; route: string; title: string; body: string; message_id: string | null; signal_id?: string; video_id?: string }, devices: Device[]): Promise<boolean> {
  const { data: row, error } = await sb.from("guest_pushes").insert({
    user_id: userId, slot: p.slot, kind: p.kind, status: p.status === "send" ? "sending" : p.status, message_id: p.message_id,
    signal_id: p.signal_id ?? null, video_id: p.video_id ?? null, title: p.title, body: p.body, route: p.route,
  }).select("id").single();
  if (error || !row) return false;                          // the slot was taken by another run
  if (p.status !== "send") return true;
  const route = `${p.route}${p.route.includes("?") ? "&" : "?"}p=${row.id}`;
  let ok = 0;
  for (const d of devices) {
    const r = await sendPush(sb, d, { title: p.title, body: p.body, route, ttlSec: 12 * 3600, data: { type: "guest", notification_id: `g${row.id}`, push_id: String(row.id) } }, { kind: `guest_${p.kind}`, signal_id: p.signal_id ?? null });
    if (r.ok) ok++;
  }
  await sb.from("guest_pushes").update({ status: ok ? "sent" : "failed", devices: ok }).eq("id", row.id);
  return ok > 0;
}

async function tick(): Promise<Response> {
  const sb = serviceClient();
  const now = new Date();
  const { data: guests } = await sb.from("guests").select("user_id,name,claimed_at,access_until,banned_at").is("banned_at", null);
  if (!guests?.length) return json({ guests: 0 });
  const ids = guests.map((g) => g.user_id);
  const since = new Date(now.getTime() - 15 * 86400e3).toISOString();
  const [{ data: devices }, { data: pushes }, { data: progress }, { data: messages }, { data: signals }] = await Promise.all([
    sb.from("devices").select("id,user_id,platform,fcm_token").in("user_id", ids),
    sb.from("guest_pushes").select("user_id,slot,kind,status,message_id,opened_at,created_at").in("user_id", ids).gt("created_at", since).order("created_at", { ascending: false }),
    sb.from("guest_progress").select("user_id,video_id,position_sec,updated_at,finished_at,guest_videos(title)").in("user_id", ids),
    sb.from("guest_messages").select("id,kind,title,body,active").eq("active", true),
    sb.from("signals").select("id,base_symbol,outcome,result_pips,closed_at").eq("status", "closed").eq("is_test", false).in("outcome", ["win", "loss"])
      .not("result_pips", "is", null).gt("closed_at", new Date(now.getTime() - 8 * 86400e3).toISOString()),
  ]);
  const results: Result[] = (signals ?? []).map((s) => ({ id: s.id, symbol: s.base_symbol, outcome: s.outcome, pips: Number(s.result_pips), closed_at: s.closed_at }));
  let sent = 0, recorded = 0;
  for (const g of guests) {
    const mine = (devices ?? []).filter((d) => d.user_id === g.user_id) as Device[];
    const history = (pushes ?? []).filter((p) => p.user_id === g.user_id) as PastPush[];
    const prog: Progress[] = (progress ?? []).filter((p) => p.user_id === g.user_id)
      .map((p) => ({ video_id: p.video_id, title: (p.guest_videos as unknown as { title: string } | null)?.title ?? "", position_sec: Number(p.position_sec), updated_at: p.updated_at, finished_at: p.finished_at }));
    const guest: Guest = { user_id: g.user_id, name: g.name, claimed_at: g.claimed_at, access_until: g.access_until, banned: false, devices: mine.length };
    for (const p of plan(now, guest, history, results, prog)) {
      const m = p.status === "send" ? pickMessage((messages ?? []) as Message[], p.kind, history, now, `${g.user_id}|${p.slot}`) : null;
      if (p.status === "send" && !m) continue;               // no message of this kind in the bank: try again later
      const ok = await deliver(sb, g.user_id, { ...p, title: m ? fill(m.title, p.vars) : "", body: m ? fill(m.body, p.vars) : "", message_id: m?.id ?? null }, mine);
      if (p.status === "send" && ok) sent++; else recorded++;
      if (m) history.unshift({ slot: p.slot, kind: p.kind, status: "sent", message_id: m.id, opened_at: null, created_at: now.toISOString() });
    }
  }
  return json({ guests: guests.length, sent, recorded });
}

async function remove(req: Request, b: Body): Promise<Response> {
  await requireAdmin(req);
  const sb = serviceClient();
  const { data: g } = await sb.from("guests").select("user_id").eq("user_id", b.user_id ?? "").maybeSingle();
  if (!g) fail(404, "Guest not found");
  const { error } = await sb.auth.admin.deleteUser(g.user_id);   // profile, guest row, progress, pushes and devices go with it
  if (error) fail(500, error.message);
  return json({ ok: true });
}

async function sample(req: Request, b: Body): Promise<Response> {
  const admin = await requireAdmin(req);
  const sb = serviceClient();
  const { data: m } = await sb.from("guest_messages").select("id,kind,title,body").eq("id", b.message_id ?? "").maybeSingle();
  if (!m) fail(404, "Message not found");
  const vars = { name: admin.name?.split(" ")[0] ?? "Kenny", pips: "52.5", signed: m.kind.endsWith("down") || m.kind === "loss" ? "-32" : "+52.5", symbol: "Gold", wins: "4", losses: "1", video: "Leson 1" };
  const { data: devices } = await sb.from("devices").select("id,user_id,platform,fcm_token").eq("user_id", admin.id);
  if (!devices?.length) fail(412, "This account has no phone with notifications on");
  let ok = 0;
  for (const d of devices as Device[]) {
    const r = await sendPush(sb, d, { title: fill(m.title, vars), body: fill(m.body, vars), route: "/admin/guests", ttlSec: 600, data: { type: "guest", notification_id: `gs${Date.now()}` } }, { kind: "guest_sample" });
    if (r.ok) ok++;
  }
  return json({ sent: ok });
}

Deno.serve(handler(async (req) => {
  const b = await readJson<Body>(req);
  switch (b.action) {
    case "claim": return claim(req, b);
    case "video": return video(req, b);
    case "shots": return shots(req, b);
    case "thumbs": return thumbs(req);
    case "tick":
      if (!(await isCronCall(req))) { await requireAdmin(req); }
      return tick();
    case "remove": return remove(req, b);
    case "sample": return sample(req, b);
    case "status": await requireAdmin(req); return json({ signed_links: Boolean(Deno.env.get("BUNNY_TOKEN_KEY")) });
    default: fail(400, "Unknown action");
  }
}));
