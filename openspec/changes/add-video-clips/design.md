# Design

## Context

- Guest videos live in a Bunny Stream library. Each has an HLS playlist (240p–1080p) and MP4 fallbacks
  (`play_1080p.mp4`, `play_720p.mp4`) that answer range requests. The library refuses requests with no `Referer`, and
  the pull zone needs a signed token (HS256 directory form; `_shared/guest/bunny.ts` already signs these, and the
  `guest` function already knows which scheme works).
- `guest_videos` stores only the cleaned `hls_url`; the MP4 path sits next to it in the same folder.
- Edge functions are Deno with a 150 s wall clock and limited CPU, so they cannot re-encode video. ffmpeg cannot run
  there.
- The repo already runs GitHub Actions (`apk.yml`) with a limited monthly minute budget. `ubuntu-latest` ships ffmpeg.
- Storage is Supabase Storage (one private bucket, `trade-shots`, exists). Cron runs through
  `private.call_function(name, body)`.
- Admin pages are tabs in `AdminLayout.tsx`; admin checks are `requireAdmin` in functions and `public.is_admin()` in SQL.
- The admin uses a computer: keyboard shortcuts are worth having, phone layout only needs to stay usable.

## Goals / Non-Goals

**Goals:**
- Mark, preview and make a 1–90 s clip in under a minute of the admin's time; a ready MP4 a few minutes later.
- Correct framing for reels/stories (9:16 Fit), plus 1:1 and 16:9, with the J logo, no text.
- No long-lived secret outside Supabase; the GitHub job gets only per-clip, short-lived links.
- Storage stays small (7-day expiry).

**Non-Goals:**
- Captions, subtitles, titles, music, transitions, stitching several ranges, or any editing beyond one cut.
- Posting directly to Instagram/TikTok (download only).
- A crop that moves during the clip (the crop box is fixed for the whole clip).
- Clips for members or guests, or clips from anything other than the guest videos.
- Suggested moments from a transcript (possible later change).

## Decisions

### 1. Cut on GitHub Actions with ffmpeg (chosen) vs in the browser (alternative)

**Chosen: server cut.** The `clips` function stores the job and calls GitHub's
`POST /repos/KenhighRDS/J/actions/workflows/clip.yml/dispatches` with the clip's inputs. The workflow runs ffmpeg,
uploads the MP4 and reports back. Same result on any computer or phone, real x264 quality, and the admin can close
the tab while it works.

**Alternative: cut in the admin's browser** (ffmpeg.wasm or WebCodecs + canvas). No token and no Actions minutes, but:
ffmpeg.wasm encodes a 1080×1920 blurred composite at a fraction of real time (several minutes for 90 s, tab must stay
open); WebCodecs is faster but needs the Bunny MP4 served with CORS headers (canvas reads are blocked otherwise) and
MP4 muxing and audio handling in the page, which is more code to get right. Kept as the fallback if the GitHub token
or minute budget becomes a problem.

### 2. Job gets per-clip links only

On create, the function builds and passes as workflow inputs:
- `source`: Bunny `play_1080p.mp4` (falls back to `play_720p.mp4` if 1080p is missing) signed for 2 h with the same
  scheme the `guest` function uses.
- `upload`: a Supabase Storage signed upload URL for `clips/<clip_id>.mp4` (single use, 2 h).
- `token`: 32 random bytes; only its SHA-256 is stored on the clip row.
- `start`, `length`, `shape`, `clip_id`, and the callback URL.

GitHub holds no Supabase or Bunny key. Workflow inputs are visible in the run log of this private repo only; every
value in them expires within 2 hours and the token is single use. ffmpeg sends `Referer: <SITE_URL>/` so Bunny
accepts the request.

### 3. ffmpeg recipe

Input-side seek on the HTTP MP4 (`-ss <start> -t <length> -i <source>`) so only the needed byte ranges download.
Implemented in `scripts/clips/cut.sh`. Filter graphs (logo is `public/icons/clip-logo.png`, the chrome J on transparent with a soft shadow, 64–80 px wide, inset 40–48 px):

- Vertical: `[0:v]split[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,gblur=sigma=40,eq=brightness=-0.12[bg];[b]scale=1080:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2[v];[1:v]scale=64:-1[l];[v][l]overlay=44:44`
- Square: same with 1080:1080, logo 64 px, inset 44.
- Wide: `[0:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2[v];[1:v]scale=96:-1[l];[v][l]overlay=64:64`

Output: `-c:v libx264 -preset medium -crf 20 -maxrate 4M -bufsize 8M -profile:v high -pix_fmt yuv420p -r 30 -c:a aac -b:a 160k -movflags +faststart`.
The bitrate cap keeps a 90 s clip under ~47 MB.

### 3b. Crop

The crop is a rectangle in fractions of the frame (`x, y, w, h`, each 0–1, `w, h ≥ 0.1`), stored on the clip and
passed to the job as `crop=x:y:w:h`. `cut.sh` (env `CROP`) puts
`crop=trunc(iw*w/2)*2:trunc(ih*h/2)*2:trunc(iw*x):trunc(ih*y)` in front of the filter graph, and with a crop the
wide shape uses the same Fit-with-blur graph as the others. The page draws the box over the player (drag to move,
corner handles to resize, the area outside dimmed); "Fill the screen" snaps it to the shape's ratio, centred inside the
current box. Automatic detection of the content was tried on real frames and left out: the lesson videos place text
and screenshots in different spots per scene, so a detected box would include the text.

### 4. Data model

New table `public.guest_clips`: `id uuid pk`, `video_id uuid → guest_videos on delete cascade`, `start_s numeric`,
`end_s numeric` (check `end_s - start_s between 1 and 90`), `shape text check in ('vertical','square','wide')`,
`status text check in ('waiting','making','ready','failed')`, `error text`, `path text`, `size_bytes bigint`,
`token_hash bytea`, `created_by uuid`, `created_at`, `started_at`, `finished_at`, `expires_at default now() + 7 days`.
RLS on with no policies and no grants to `anon`/`authenticated`: only the `clips` function (service role, admin-checked) reads or writes it, like the other guest tables.

Private bucket `clips`, `video/mp4` only, 50 MB file limit (the free plan's per-file cap), no read policy (downloads use signed URLs created by the
function for the admin).

### 5. `clips` edge function actions

- `list` (admin): clips with video title, state, expiry, and a 1 h signed download URL (with `download=<name>.mp4`)
  for ready ones. Marks clips unfinished for over 20 min as failed first.
- `source` (admin): a signed HLS link for any guest video (active or not) so the Clips page can play it.
- `create` (admin): validates the range against the video length (sum of `#EXTINF` in the smallest rendition
  playlist, fetched signed), enforces the 3-unfinished limit, inserts the row, dispatches the workflow. If dispatch
  fails the row is marked failed with GitHub's reason.
- `job` (token): `{clip_id, token, state: "making" | "ready" | "failed", error?, size?}`. Token compared by hash;
  refused once the clip is ready or failed.
- `delete` (admin): removes the file and row.
- `purge` (cron key): deletes clips past `expires_at`, files first. Scheduled hourly via `private.call_function`, only
  when clips exist.

Secrets: `GITHUB_DISPATCH_TOKEN` (fine-grained PAT, this repo only, "Actions: read and write"). The function answers
create with a plain message if it is missing.

### 6. Admin → Clips page

Two columns on wide screens (player and controls left, clip list right), stacked below 1024 px.
- Video picker (titles from `admin_guest_videos`).
- Player: the existing hls.js setup from `guest/Player.tsx` (factored into a small shared hook only if the reuse is
  clean; otherwise a minimal copy).
- Marks: "Set start" / "Set end" buttons and keys `I` / `O`; `Space` play/pause; `←/→` 1 s, `Shift+←/→` 0.1 s;
  editable `m:ss.s` fields; a slim range bar under the video showing the selection; length readout turning red over
  1:30.
- Shape picker with a small live frame showing how the clip will look (CSS composite of the current frame poster).
- Preview loop, Make clip. List polls every 5 s while anything is waiting or making.

## Risks / Trade-offs

- **GitHub minutes** → about 1–3 min per clip; at the free private-repo allowance that is hundreds of clips a month.
  The 3-unfinished limit stops accidental floods.
- **Storage quota** (1 GB on the free plan) → 7-day expiry and a 50 MB per-file cap; a dozen vertical clips at once
  is well under.
- **Bunny MP4 fallback disabled or missing** → fall back to 720p MP4; if neither exists, the job falls back to the HLS
  playlist (ffmpeg reads HLS too, slower seek). The create call reports which source was used.
- **Signed inputs visible in the run log** → private repo, values expire within 2 h, token single use.
- **Workflow dispatch is fire-and-forget** → the 20-minute stale rule turns lost jobs into failed clips the admin can
  retry.
- **Seek accuracy** → input-side seek on MP4 with re-encode is frame-accurate in current ffmpeg; length tolerance in the
  spec is ±0.5 s.
