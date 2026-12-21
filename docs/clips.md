# Clips (Admin › Clips)

Short MP4 cuts of the guest videos for reels and stories. Admin only.

## Using it

1. Admin › Clips, pick a video. It plays here even if it is hidden from guests.
2. Play to the moment you want and press **Start here** (or **I**). Fine-tune with the −1 / −0.1 / +0.1 / +1 buttons
   or type a time like `12:34.5`. The clip is always 1:30 from the start (shorter only if the video ends first).
3. Pick a shape. **Vertical 9:16** is for reels, stories and TikTok: the whole picture sits in the middle and a blurred
   copy fills the top and bottom. **Square 1:1** is the same look for feed posts. **Wide 16:9** is the original frame.
   **Part of it** crops to a box you draw on the video; **Fill the screen** makes the box the clip's shape.
4. **Preview clip** (or **P**) plays the clip over and over; the small frame on the right plays it as it will look.
   Then press **Make clip**.
5. The clip shows up on the right: Waiting, Making, then Ready, usually in 2 to 4 minutes. Press **Download**.

Each clip is 90 seconds (less only at the end of a video), H.264 + AAC MP4, with the small J logo top-left and no
text. Quality: the cut reads Bunny's best rendition (the 1080p MP4) and encodes with x264 slow at CRF 17. (Bunny's
"original" upload is not used: it cannot be read from the middle over the network, so a cut deep into a long lesson
ran past the job's 15-minute limit.) The download is
that file as made; nothing re-compresses it. A 90-second clip stays under the 50 MB file limit of the free Supabase
plan. A cropped clip is enlarged from part of the picture, so it is only as sharp as that part.

Clips are deleted automatically after 7 days; delete them sooner if you like. After a delete, a download link you
already copied can keep working for about a minute (Supabase's cache), then stops.

Keys: Space play/pause, I start, P preview clip, ←/→ one second (Shift: a tenth).

## One-time setup (owner)

The cut runs on GitHub Actions (`.github/workflows/clip.yml`). Supabase needs a GitHub token that can only start
workflows in this repository:

1. GitHub › Settings › Developer settings › Personal access tokens › **Fine-grained tokens** › Generate new token.
2. Name it "J clips". Expiration: up to a year (put a reminder to renew it).
3. Repository access: **Only select repositories** › `KenhighRDS/J`.
4. Permissions › Repository permissions › **Actions: Read and write**. Nothing else.
5. Generate, copy it, and save it in the Supabase dashboard: Project › Edge Functions › Secrets › Add new secret,
   name `GITHUB_DISPATCH_TOKEN`. Do not paste it anywhere else.

Until the secret is there, the Clips page says so and "Make clip" stays off.

## How it works

- The `clips` edge function checks the range (1–90 s, inside the video), stores the clip, and starts the workflow
  with only what this clip needs: a Bunny link to the video's MP4 (1080p, else 720p, else the HLS playlist) that
  expires in 2 hours, a one-time Supabase upload link for `clips/<id>.mp4`, and a one-time token to report back.
  GitHub never holds a Supabase or Bunny key.
- `scripts/clips/cut.sh` does the cut with ffmpeg (same script for local testing). Bitrate is capped so a 90-second
  clip stays under 50 MB, the storage limit per file.
- At most 3 clips are made at once. A clip that has not reported back after 20 minutes is marked failed; "Try again"
  starts a new one.
- Each clip uses about 1–3 minutes of the repository's GitHub Actions minutes.
- pg_cron (`j-clips-purge`, hourly) deletes clips older than 7 days: the file, then the row.
