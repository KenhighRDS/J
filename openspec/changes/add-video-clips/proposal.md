# Proposal

## Why

Kenny wants to post short cuts of the guest videos as Instagram/TikTok reels and stories to bring people into the
funnel. Today that means downloading a long video and editing it in another app. The videos already live on Bunny,
so J can make the cut itself, in the right shape and with the J logo, from a page in Admin.

## What Changes

- New admin-only page **Admin → Clips**, made for a computer (works on a phone, but is not tuned for it):
  - Pick one of the guest videos, play it, and mark a start and an end (buttons and keyboard keys, with fine nudges).
  - Choose a shape: **Vertical 9:16 "Fit"** (default: the whole frame centred, a blurred copy filling the top and
    bottom), **Square 1:1** (same Fit treatment), or **Wide 16:9** (original frame).
  - Optionally crop to part of the picture (a box drawn on the player), with "Fill the screen" to fill the shape.
  - Preview the selection on loop, then press **Make clip**.
  - A list of made clips with their state (waiting, making, ready, failed), a **Download** button, delete, and the
    date each one is removed.
- Every clip is an MP4 (H.264 + AAC) of 1 to 90 seconds, with a small J logo in the top-left corner. No captions or
  other text.
- Clips are cut on a server (ffmpeg in a GitHub Actions job started by Supabase), not in the browser.
- Clips are kept for 7 days and then deleted automatically, so storage stays small.
- Guests and members never see clips; nothing changes in the guest or member apps.

Owner setup (one time): create a GitHub token that can only start workflows in this repository and save it as a
Supabase secret in the dashboard (never in chat).

## Capabilities

### New Capabilities
- `video-clips`: making short, shaped, branded MP4 cuts from the guest videos for the admin to download and post.

### Modified Capabilities
- None. The guest video funnel's behaviour does not change.

## Impact

- Database: new table for clip jobs, a private storage bucket for the MP4s, and a cron entry that removes expired
  clips (new migration).
- Supabase: new admin-only edge function `clips` (list, source link, create, job callback, delete, purge); new
  secret for the GitHub token.
- GitHub: new workflow `.github/workflows/clip.yml` (manual dispatch only) and a logo image used by it. Each clip
  uses about 1–3 Actions minutes of the repository's monthly allowance.
- App: new route and nav tab under `/admin/clips`; reuses the existing HLS player code.
- Considered alternative: cutting in the admin's browser (no GitHub token, no Actions minutes) — see design.md for
  why it is not the first choice.
