// clips: short MP4 cuts of the guest videos for reels and stories (admin only). The cutting runs in the GitHub Actions
// workflow clip.yml, which gets only this clip's short-lived links and a one-time token to report back.
//   { action: "list" }                                     admin: clips, newest first, with a download link when ready
//   { action: "source", video_id }                         admin: a signed link to play any guest video, and its length
//   { action: "create", video_id, start, end, shape, crop } admin: store the clip and start the job (crop: part of the picture)
//   { action: "delete", clip_id }                          admin: remove the clip and its file
//   { action: "job", clip_id, token, state, error, size }  the job: making | ready | failed
//   { action: "purge" }                                    pg_cron hourly: remove clips past their 7 days
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { handler, json, readJson, fail, isCronCall } from "../_shared/http.ts";
import { requireAdmin } from "../_shared/auth.ts";
import { serviceClient } from "../_shared/supabase.ts";
import { env, SITE_URL } from "../_shared/env.ts";
import { signedVideoUrl, signBunnyUrl, cleanHlsUrl, videoFolder, type BunnyScheme } from "../_shared/guest/bunny.ts";
import { bunnyScheme, bunnyStatus } from "../_shared/guest/bunnyCheck.ts";
import { rangeProblem, cropProblem, cropArg, clipFileName, playlistDuration, lowestVariant, mp4Beside, originalBeside, SHAPES, MAX_UNFINISHED, STALE_MIN, type Crop, type Shape } from "../_shared/clips/clips.ts";

type SB = ReturnType<typeof serviceClient>;
interface Body { action?: string; video_id?: string; clip_id?: string; start?: number; end?: number; shape?: string; crop?: Crop | null; token?: string; state?: string; error?: string; size?: number }
interface Clip { id: string; video_id: string; start_s: number; end_s: number; shape: Shape; status: string; error: string | null; path: string | null; size_bytes: number | null; created_at: string; finished_at: string | null; expires_at: string; crop_x: number | null; crop_y: number | null; crop_w: number | null; crop_h: number | null; guest_videos: { title: string } | null }

const BUCKET = "clips";
const SOURCE_TTL_SEC = 2 * 3600;
const PLAY_TTL_SEC = 6 * 3600;
const DOWNLOAD_TTL_SEC = 3600;
const UNFINISHED = ["waiting", "making"];

async function sha256(s: string): Promise<string> {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
}
const nowSec = () => Math.floor(Date.now() / 1000);

/** The video's signing setup: its clean playlist, the token key and the scheme Bunny takes (key null when links are unsigned). */
async function bunnyFor(hls: string): Promise<{ clean: string; key: string | null; scheme: BunnyScheme | null }> {
  const clean = cleanHlsUrl(hls);
  const key = Deno.env.get("BUNNY_TOKEN_KEY") ?? null;
  if (!key) return { clean, key: null, scheme: null };
  const scheme = await bunnyScheme(clean, key);
  if (!scheme) fail(502, "The video host refused the link. Check the Bunny token settings.");
  return { clean, key, scheme };
}
/** A link to one file in the video's folder (any file, since the token covers the folder). */
function signFile(url: string, b: { clean: string; key: string | null; scheme: BunnyScheme | null }, ttl: number): Promise<string> {
  if (!b.key) return Promise.resolve(url);
  return signBunnyUrl(url, b.key, nowSec() + ttl, { directory: true, pathAllowed: videoFolder(b.clean), scheme: b.scheme ?? "hs256" });
}

/** Length of the video in seconds, from its smallest rendition's playlist; null when Bunny does not answer. */
async function videoLength(playUrl: string): Promise<number | null> {
  try {
    const get = (u: string) => fetch(u, { headers: { Referer: `${SITE_URL}/` }, signal: AbortSignal.timeout(8000) });
    const master = await get(playUrl);
    if (!master.ok) return null;
    const variant = lowestVariant(await master.text(), playUrl);
    if (!variant) return null;
    const media = await get(variant);
    if (!media.ok) return null;
    return playlistDuration(await media.text()) || null;
  } catch { return null; }
}

/** Clips waiting or making for too long never reported back: mark them failed so they can be retried. */
async function sweepStale(sb: SB): Promise<void> {
  await sb.from("guest_clips").update({ status: "failed", error: "The job did not finish. Try again.", finished_at: new Date().toISOString(), token_hash: null })
    .in("status", UNFINISHED).lt("created_at", new Date(Date.now() - STALE_MIN * 60e3).toISOString());
}

async function list(req: Request): Promise<Response> {
  await requireAdmin(req);
  const sb = serviceClient();
  await sweepStale(sb);
  const { data, error } = await sb.from("guest_clips")
    .select("id,video_id,start_s,end_s,shape,status,error,path,size_bytes,created_at,finished_at,expires_at,crop_x,crop_y,crop_w,crop_h,guest_videos(title)")
    .order("created_at", { ascending: false }).limit(60).returns<Clip[]>();
  if (error) throw new Error(error.message);
  const clips = await Promise.all((data ?? []).map(async (c) => {
    const title = c.guest_videos?.title ?? "clip";
    const name = clipFileName(title, Number(c.start_s), c.shape);
    let download: string | null = null;
    if (c.status === "ready" && c.path) {
      const { data: s } = await sb.storage.from(BUCKET).createSignedUrl(c.path, DOWNLOAD_TTL_SEC, { download: name });
      download = s?.signedUrl ?? null;
    }
    return { id: c.id, video_id: c.video_id, title, start: Number(c.start_s), end: Number(c.end_s), shape: c.shape, status: c.status, error: c.error,
      size: c.size_bytes, created_at: c.created_at, finished_at: c.finished_at, expires_at: c.expires_at, file_name: name, download,
      crop: c.crop_w != null ? { x: Number(c.crop_x), y: Number(c.crop_y), w: Number(c.crop_w), h: Number(c.crop_h) } : null };
  }));
  return json({ clips, can_make: !!Deno.env.get("GITHUB_DISPATCH_TOKEN") });
}

async function source(req: Request, b: Body): Promise<Response> {
  await requireAdmin(req);
  const { data: v } = await serviceClient().from("guest_videos").select("id,title,hls_url").eq("id", b.video_id ?? "").maybeSingle();
  if (!v) fail(404, "Video not found");
  const bn = await bunnyFor(v.hls_url);
  const url = bn.key ? await signedVideoUrl(bn.clean, bn.key, nowSec(), PLAY_TTL_SEC, bn.scheme ?? "hs256") : bn.clean;
  return json({ url, title: v.title, duration: await videoLength(url), expires_in: PLAY_TTL_SEC });
}

/** The best file ffmpeg can read: the uploaded original (full quality), else the 1080p MP4, else 720p, else the HLS
 *  playlist itself. */
async function cutSource(bn: { clean: string; key: string | null; scheme: BunnyScheme | null }): Promise<{ url: string; kind: string }> {
  const original = await signFile(originalBeside(bn.clean), bn, SOURCE_TTL_SEC);
  if ([200, 206].includes(await bunnyStatus(original))) return { url: original, kind: "original" };
  for (const h of [1080, 720] as const) {
    const url = await signFile(mp4Beside(bn.clean, h), bn, SOURCE_TTL_SEC);
    if ([200, 206].includes(await bunnyStatus(url))) return { url, kind: `mp4 ${h}p` };
  }
  return { url: await signFile(bn.clean, bn, SOURCE_TTL_SEC), kind: "hls" };
}

async function create(req: Request, b: Body): Promise<Response> {
  const me = await requireAdmin(req);
  const ghToken = Deno.env.get("GITHUB_DISPATCH_TOKEN");
  if (!ghToken) fail(412, "Clips are not set up yet: save a GitHub token as the Supabase secret GITHUB_DISPATCH_TOKEN.");
  const shape = (b.shape ?? "vertical") as Shape;
  if (!SHAPES.includes(shape)) fail(400, "Pick a shape: vertical, square or wide.");
  const start = Math.round(Number(b.start) * 100) / 100, end = Math.round(Number(b.end) * 100) / 100;
  const early = rangeProblem(start, end);
  if (early) fail(400, early);
  const crop = b.crop ?? null;
  const badCrop = cropProblem(crop);
  if (badCrop) fail(400, badCrop);

  const sb = serviceClient();
  const { data: v } = await sb.from("guest_videos").select("id,title,hls_url").eq("id", b.video_id ?? "").maybeSingle();
  if (!v) fail(404, "Video not found");
  await sweepStale(sb);
  const { count } = await sb.from("guest_clips").select("id", { count: "exact", head: true }).in("status", UNFINISHED);
  if ((count ?? 0) >= MAX_UNFINISHED) fail(429, `${MAX_UNFINISHED} clips are already being made. Wait for one to finish.`);

  const bn = await bunnyFor(v.hls_url);
  const play = bn.key ? await signedVideoUrl(bn.clean, bn.key, nowSec(), 300, bn.scheme ?? "hs256") : bn.clean;
  const late = rangeProblem(start, end, await videoLength(play));
  if (late) fail(400, late);

  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, "0")).join("");
  const { data: clip, error } = await sb.from("guest_clips")
    .insert({ video_id: v.id, start_s: start, end_s: end, shape, created_by: me.id, token_hash: await sha256(token),
      ...(crop ? { crop_x: crop.x, crop_y: crop.y, crop_w: crop.w, crop_h: crop.h } : {}) }).select("id").single();
  if (error || !clip) throw new Error(error?.message ?? "could not save the clip");
  const path = `${clip.id}.mp4`;
  const failed = async (why: string) => {
    await sb.from("guest_clips").update({ status: "failed", error: why, finished_at: new Date().toISOString(), token_hash: null }).eq("id", clip.id);
    fail(502, why);
  };

  const { data: up, error: upErr } = await sb.storage.from(BUCKET).createSignedUploadUrl(path);
  if (upErr || !up) return await failed(`Could not prepare the upload: ${upErr?.message ?? "no link"}`);
  const src = await cutSource(bn);
  const repo = Deno.env.get("GITHUB_REPO") ?? "KenhighRDS/J";
  const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/clip.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ghToken}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "j-clips", "Content-Type": "application/json" },
    body: JSON.stringify({ ref: Deno.env.get("GITHUB_REF") ?? "main", inputs: {
      clip_id: clip.id, source: src.url, upload: up.signedUrl, callback: `${env("SUPABASE_URL")}/functions/v1/clips`, token,
      start: String(start), length: String(Math.round((end - start) * 100) / 100), shape, referer: `${SITE_URL}/`,
      apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "", crop: cropArg(crop),
    } }),
  });
  if (res.status !== 204) {
    const why = res.status === 401 || res.status === 403 ? "GitHub refused the token. Check GITHUB_DISPATCH_TOKEN (Actions: read and write on this repository)."
      : res.status === 404 ? "GitHub could not find the clip workflow or the token cannot see this repository."
      : `GitHub answered ${res.status}.`;
    console.error("clips dispatch", res.status, await res.text().catch(() => ""));
    return await failed(why);
  }
  return json({ id: clip.id, source: src.kind });
}

async function remove(req: Request, b: Body): Promise<Response> {
  await requireAdmin(req);
  const sb = serviceClient();
  const { data: c } = await sb.from("guest_clips").select("id,path").eq("id", b.clip_id ?? "").maybeSingle();
  if (!c) fail(404, "Clip not found");
  await sb.storage.from(BUCKET).remove([c.path ?? `${c.id}.mp4`]);
  await sb.from("guest_clips").delete().eq("id", c.id);
  return json({ ok: true });
}

async function job(b: Body): Promise<Response> {
  const sb = serviceClient();
  const id = String(b.clip_id ?? "");
  const { data: c } = await sb.from("guest_clips").select("id,status,token_hash").eq("id", id).maybeSingle();
  if (!c) {
    if (b.state === "ready" && /^[0-9a-f-]{36}$/.test(id)) await sb.storage.from(BUCKET).remove([`${id}.mp4`]);   // deleted while it was being made
    fail(404, "Clip not found");
  }
  if (!c.token_hash || !b.token || (await sha256(b.token)) !== c.token_hash) fail(403, "Bad or used token");
  const at = new Date().toISOString();
  if (b.state === "making") {
    if (c.status !== "waiting") fail(409, "Already started");
    await sb.from("guest_clips").update({ status: "making", started_at: at }).eq("id", id);
  } else if (b.state === "ready") {
    const size = Number(b.size);
    await sb.from("guest_clips").update({ status: "ready", path: `${id}.mp4`, size_bytes: Number.isFinite(size) && size > 0 ? Math.round(size) : null, finished_at: at, token_hash: null, error: null }).eq("id", id);
  } else if (b.state === "failed") {
    await sb.from("guest_clips").update({ status: "failed", error: String(b.error ?? "The cut failed.").slice(0, 600), finished_at: at, token_hash: null }).eq("id", id);
  } else fail(400, "Unknown state");
  return json({ ok: true });
}

async function purge(): Promise<Response> {
  const sb = serviceClient();
  await sweepStale(sb);
  const { data } = await sb.from("guest_clips").select("id,path").lt("expires_at", new Date().toISOString()).limit(200);
  const old = data ?? [];
  if (old.length) {
    const { error } = await sb.storage.from(BUCKET).remove(old.map((c) => c.path ?? `${c.id}.mp4`));
    if (error) throw new Error(`could not remove clip files: ${error.message}`);
    await sb.from("guest_clips").delete().in("id", old.map((c) => c.id));
  }
  return json({ removed: old.length });
}

Deno.serve(handler(async (req) => {
  const b = await readJson<Body>(req);
  switch (b.action) {
    case "list": return list(req);
    case "source": return source(req, b);
    case "create": return create(req, b);
    case "delete": return remove(req, b);
    case "job": return job(b);
    case "purge":
      if (!(await isCronCall(req))) fail(401, "Bad cron key");
      return purge();
    default: fail(400, "Unknown action");
  }
}));
