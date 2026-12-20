# Tasks

## 1. Database

- [ ] 1.1 Migration: `guest_clips` table (range, shape and status checks, token hash, expiry), RLS admin-only select, private `clips` bucket (video/mp4, 200 MB) — verify with `bash supabase/tests/run.sh` plus assertions that a member reads no rows and a 95 s range is rejected
- [ ] 1.2 Cron migration: hourly `clips` purge via `private.call_function`, only while clips exist — verify the job is listed in `cron.job` after deploy

## 2. Edge function `clips`

- [ ] 2.1 Shared helpers in `_shared/clips/`: range validation, download file name, playlist duration from `#EXTINF`, filter-graph and size per shape — verify with unit tests in `tests/clips.test.ts`
- [ ] 2.2 Actions `list`, `source`, `create` (3-unfinished limit, signed 2 h source and upload links, one-time token, GitHub dispatch), `job`, `delete`, `purge`, and the 20-minute stale rule — verify `deno check` and the unit tests; a non-admin call returns 403
- [ ] 2.3 Clear message when `GITHUB_DISPATCH_TOKEN` is missing — verify a create without the secret returns that message and leaves no waiting row

## 3. GitHub workflow

- [ ] 3.1 `scripts/clips/logo.png` (white J on transparent) and `.github/workflows/clip.yml` (workflow_dispatch only, pinned actions, 15 min timeout): report making, run ffmpeg with Referer, upload to the signed URL, report ready with size or failed with the last ffmpeg lines; inputs masked in the log — verify by running the same ffmpeg command locally on a test MP4 for all three shapes and checking size, length (±0.5 s), audio and logo position with ffprobe and a frame grab

## 4. Admin → Clips page

- [ ] 4.1 Route `/admin/clips` and nav tab; video picker; player from a signed source — verify the page loads for an admin and the tab is absent for members
- [ ] 4.2 Marks: buttons, I/O/Space/arrow keys, editable `m:ss.s` fields, range bar, length readout (red and Make clip disabled over 1:30 or under 1 s), loop preview, shape picker with frame preview — verify with unit tests for time parsing and a Playwright run
- [ ] 4.3 Clip list: state, expiry, Download (named file), Delete, retry on failed; polls every 5 s while unfinished — verify in Playwright with mocked states
- [ ] 4.4 Render at 360, 768 and 1440 px with Playwright; keyboard focus visible; no console errors

## 5. Checks and release

- [ ] 5.1 Typecheck, lint, unit and DB tests, build, deno check — all pass
- [ ] 5.2 Owner: create a fine-grained GitHub token (this repository only, Actions read and write) and save it as the Supabase secret `GITHUB_DISPATCH_TOKEN` in the dashboard
- [ ] 5.3 Deploy migrations and the `clips` function; publish the web app on the owner's word
- [ ] 5.4 Live check: make one 15 s vertical clip from a real video, download it, confirm shape, logo, sound and length; delete it and confirm the link stops working

## Workflow follow-up

- Archive with `/opsx:archive` after the live check.
