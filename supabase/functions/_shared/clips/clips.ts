// Pure helpers for the clips function (range rules, file names, Bunny playlist reading). No Deno APIs, so the Node tests
// run the same code.

export type Shape = "vertical" | "square" | "wide";
export const SHAPES: readonly Shape[] = ["vertical", "square", "wide"];
export const MIN_CLIP_SEC = 1;
export const MAX_CLIP_SEC = 90;
export const MAX_UNFINISHED = 3;
export const STALE_MIN = 20;

/** Why a range cannot be cut, or null when it can. `duration` is the video's length in seconds when known. */
export function rangeProblem(start: number, end: number, duration?: number | null): string | null {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "Mark a start and an end.";
  if (start < 0) return "The start is before the video begins.";
  if (end <= start) return "The end must come after the start.";
  const len = end - start;
  if (len < MIN_CLIP_SEC) return "A clip must last at least 1 second.";
  if (len > MAX_CLIP_SEC + 0.001) return `The clip is ${clock(len)}, over the ${clock(MAX_CLIP_SEC)} limit.`;
  if (duration != null && end > duration + 0.5) return "The end is past the end of the video.";
  return null;
}

/** 75.4 → "1:15" (whole seconds). */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** "he1kyo", 750, "vertical" → "he1kyo-12m30s-vertical.mp4". */
export function clipFileName(title: string, start: number, shape: Shape): string {
  const slug = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "clip";
  const s = Math.max(0, Math.floor(start));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${slug}-${h ? `${h}h` : ""}${m}m${String(sec).padStart(2, "0")}s-${shape}.mp4`;
}

/** Length of a media playlist: the sum of its #EXTINF durations. */
export function playlistDuration(m3u8: string): number {
  let total = 0;
  for (const m of m3u8.matchAll(/^#EXTINF:([\d.]+)/gm)) total += Number(m[1]);
  return Math.round(total * 100) / 100;
}

/** The lowest-bandwidth variant of a master playlist, as a URL resolved against `masterUrl` (null if it has none). */
export function lowestVariant(master: string, masterUrl: string): string | null {
  const lines = master.split(/\r?\n/);
  let best: { bw: number; uri: string } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^#EXT-X-STREAM-INF:.*?\bBANDWIDTH=(\d+)/);
    const uri = lines[i + 1]?.trim();
    if (m && uri && !uri.startsWith("#") && (!best || Number(m[1]) < best.bw)) best = { bw: Number(m[1]), uri };
  }
  return best ? new URL(best.uri, masterUrl).toString() : null;
}

/** The MP4 next to a Bunny Stream playlist: .../<id>/playlist.m3u8 → .../<id>/play_720p.mp4. */
export function mp4Beside(hlsUrl: string, height: 1080 | 720 | 480 | 360): string {
  const u = new URL(hlsUrl);
  u.pathname = u.pathname.replace(/[^/]*$/, `play_${height}p.mp4`);
  return u.toString();
}

/** The file as it was uploaded, next to the playlist: .../<id>/original (there when the library keeps original files). */
export function originalBeside(hlsUrl: string): string {
  const u = new URL(hlsUrl);
  u.pathname = u.pathname.replace(/[^/]*$/, "original");
  return u.toString();
}

/** Part of the picture, in fractions of the frame (0–1). */
export interface Crop { x: number; y: number; w: number; h: number }
export const MIN_CROP = 0.1;

/** Why a crop cannot be used, or null when it can (null crop = the whole frame). */
export function cropProblem(c: Crop | null | undefined): string | null {
  if (c == null) return null;
  const v = [c.x, c.y, c.w, c.h];
  if (!v.every((n) => typeof n === "number" && Number.isFinite(n))) return "The crop box is not valid.";
  if (c.x < 0 || c.y < 0 || c.x + c.w > 1.001 || c.y + c.h > 1.001) return "The crop box goes outside the picture.";
  if (c.w < MIN_CROP || c.h < MIN_CROP) return "The crop box is too small. Make it at least a tenth of the picture.";
  return null;
}

/** The crop as the job takes it: "x:y:w:h" with 4 decimals; "" for the whole frame. */
export function cropArg(c: Crop | null | undefined): string {
  return c ? [c.x, c.y, c.w, c.h].map((n) => Math.min(1, Math.max(0, n)).toFixed(4)).join(":") : "";
}

/** The largest box of the shape's ratio (w/h in pixels) centred inside `c`, for a frame of `frameW`×`frameH` pixels. */
export function fillBox(c: Crop, ratio: number, frameW: number, frameH: number): Crop {
  const pw = c.w * frameW, ph = c.h * frameH;
  const [w, h] = pw / ph > ratio ? [ph * ratio, ph] : [pw, pw / ratio];
  const nw = w / frameW, nh = h / frameH;
  return { x: c.x + (c.w - nw) / 2, y: c.y + (c.h - nh) / 2, w: nw, h: nh };
}
