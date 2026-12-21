# Tasks

## 1. Database

- [x] 1.1 Migration: `guest_clips` table (range, shape and status checks, token hash, expiry), RLS with no direct access, private `clips` bucket (video/mp4, 50 MB) — verify with `bash supabase/tests/run.sh` plus assertions that a member reads no rows and a 95 s range is rejected
- [x] 1.2 Cron migration: hourly `clips` purge via `private.call_function`, only while clips exist — verify the job is listed in `cron.job` after deploy

## 2. Edge function `clips`

- [x] 2.1 Shared helpers in `_shared/clips/`: range validation, download file name, playlist duration from `#EXTINF`, filter-graph and size per shape — verify with unit tests in `tests/clips.test.ts`
- [x] 2.2 Actions `list`, `source`, `create` (3-unfinished limit, signed 2 h source and upload links, one-time token, GitHub dispatch), `job`, `delete`, `purge`, and the 20-minute stale rule — verify `deno check` and the unit tests; a non-admin call returns 403
- [x] 2.3 Clear message when `GITHUB_DISPATCH_TOKEN` is missing — verify a create without the secret returns that message and leaves no waiting row

## 3. GitHub workflow

- [x] 3.1 `public/icons/clip-logo.png` (J on transparent) and `scripts/clips/cut.sh`, and `.github/workflows/clip.yml` (workflow_dispatch only, pinned actions, 15 min timeout): report making, run ffmpeg with Referer, upload to the signed URL, report ready with size or failed with the last ffmpeg lines; inputs masked in the log — verify by running the same ffmpeg command locally on a test MP4 for all three shapes and checking size, length (±0.5 s), audio and logo position with ffprobe and a frame grab

## 4. Admin → Clips page

- [x] 4.1 Route `/admin/clips` and nav tab; video picker; player from a signed source — verify the page loads for an admin and the tab is absent for members
- [x] 4.2 Marks: buttons, I/O/Space/arrow keys, editable `m:ss.s` fields, range bar, length readout (red and Make clip disabled over 1:30 or under 1 s), loop preview, shape picker with frame preview — verify with unit tests for time parsing and a Playwright run
- [x] 4.3 Clip list: state, expiry, Download (named file), Delete, retry on failed; polls every 5 s while unfinished — verify in Playwright with mocked states
- [x] 4.4 Render at 360, 768 and 1440 px with Playwright; keyboard focus visible; no console errors

## 5. Checks and release

- [x] 5.1 Typecheck, lint, unit and DB tests, build, deno check — all pass
- [x] 5.2 Owner: create a fine-grained GitHub token (this repository only, Actions read and write) and save it as the Supabase secret `GITHUB_DISPATCH_TOKEN` in the dashboard
- [x] 5.3 Deploy migrations and the `clips` function; publish the web app on the owner's word
- [x] 5.4 Live check: make one 15 s vertical clip from a real video, download it, confirm shape, logo, sound and length; delete it and confirm the link stops working

## 6. Crop to part of the picture

- [x] 6.1 Migration: nullable crop columns (all four or none, each 0–1, w/h ≥ 0.1, inside the frame) — verify with DB assertions
- [x] 6.2 `clips` function: accept, validate and store the crop, pass it to the job, return it in `list` — verify unit tests for crop validation and a live create
- [x] 6.3 `cut.sh` + workflow: optional `CROP` — verify locally that a cropped vertical clip shows only the box at 1080×1920, and a "fill" crop has no blur
- [x] 6.4 Page: Whole picture / Part of the picture, crop box on the player (drag, resize), Fill the screen, preview uses the crop, retry keeps it — verify with Playwright at 360/768/1440
- [x] 6.5 Deploy, publish on the owner's word, live check one cropped clip

## 7. Start only, 90-second clips, quality

- [x] 7.1 Page: only a start (Start here, I, nudges); the clip is 90 s or to the video's end; live framing preview while playing — verify with Playwright at 360/768/1440
- [x] 7.2 `cut.sh`: x264 slow CRF 17, lanczos scaling, 4.2 Mb/s cap — verify a 90 s worst-case clip stays under 50 MB
- [x] 7.3 Tried cutting from Bunny's original upload: a live 90 s cut at 25:00 ran past the 15-minute job limit (no seeking in that file), so the cut stays on the 1080p MP4
- [ ] 7.4 Deploy the function (v6) and live check a 90 s clip (done: 1080×1920, 90.0 s, 6.7 MB, ready in about 2 min); publish on the owner's word

## Workflow follow-up

- Archive with `/opsx:archive` after the live check.
