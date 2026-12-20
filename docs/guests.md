# Guests

Invited people who watch the videos and get result pushes in Kreyòl. They never see a signal, a level or a member's data.

## How it works
1. **Admin › Guests › New guest**: type a name, tap **Make link**, then **Send on WhatsApp** (or copy the link).
   The link (`/g/<code>`) works once, on one phone, for 7 days.
2. The guest opens it on their phone:
   - **iPhone**: Safari › Share › Add to Home Screen, then opens J from the home screen and pastes the code.
   - **Android**: downloads the app (APK) or adds the web app, then opens J and enters the code.
   - **Computer**: is told to open the link on a phone.
3. The code only works inside the installed app. Their **3 days** start then. Admin can add days, remove access, give it
   back, make a link for a new phone (signs the old one out) or delete the guest.
4. A video only plays while J is installed **and** notifications are on. The server checks it: no push address, no
   video link. A phone that turns notifications off loses its push address at the next push.
5. Videos stream from Bunny through a signed link that works for 6 hours. The guest's name drifts faintly over the
   picture. In the Android app, screenshots and recordings come out black, and an attempt removes the access
   (Android 14+ for screenshots, 15+ for recordings). iPhone cannot block or detect a recording; the name shows whose
   access it came from.

## Pushes (New York time)
- **Welcome** right after they open the link.
- **Results**: every closed trade (win or loss) with pips, 7 am–10 pm, at most 3 a day. Extra results go into the
  evening **day total** instead.
- **Morning** (7–9 am) and **evening** (7–9 pm) at a random minute per guest, some days skipped; no morning push for
  a guest who opened none of their last four.
- **Friday evening**: the weekly recap with a picture to share.
- **Stall**: a video paused for 12 hours. **Finished**: a video watched to the end.
- **Expired**: once, when the 3 days end. Results, day totals and the weekly recap keep coming until the guest is
  deleted.

Messages come from **Admin › Guests › Messages**, never the same one to a guest within 2 weeks. Placeholders: `{name}`,
`{pips}` (52.5), `{signed}` (+52.5 / -32), `{symbol}` (Gold), `{wins}`, `{losses}`, `{video}`.
**Send to my phone** sends one to your own phone so you can read it as a guest would.

## Owner steps
1. **Bunny token key** (so a copied video link stops working):
   Bunny › Stream › your library › Security › turn on **Token authentication** (the CDN / pull zone **URL Token
   Authentication Key**, not the API key). Copy the key, then in Supabase › Edge Functions › Secrets add
   `BUNNY_TOKEN_KEY` with it. Admin › Guests › Videos shows whether links are signed. Until then the plain HLS link is
   used. The function finds which token format the pull zone accepts by itself (it checks the playlist, sending the
   app's address as referrer, so "block direct file access" can stay on); `BUNNY_TOKEN_SCHEME` = `hs256` or `sha256`
   pins one. If no format is accepted the guest sees "The video host refused the link".
2. **Videos**: Admin › Guests › Videos › Add a video, paste the HLS playlist URL (`https://vz-….b-cdn.net/<id>/playlist.m3u8`). A link copied with a Bunny token in it
   (`/bcdn_token=…/`) is cleaned on save; the app always signs its own.
3. **Messages**: read the Kreyòl bank in Admin › Guests › Messages, edit or switch off anything. One "finished" message
   promises "1 mwa gratis": keep it only if that offer is real.
4. **APK**: the release keystore and GitHub secrets (`SETUP.md` §5) so the guest's APK updates in place.

## Code
- Database: `supabase/migrations/20261218000100_guests.sql` (tables, RPCs, guards), `…0200_guest_messages.sql`
  (message bank), `…0300_guest_cron.sql` (5-minute tick). Tests in `supabase/tests/assertions.sql`.
- Edge function: `supabase/functions/guest` (claim, video, shots, tick, remove, sample, status).
  Rules: `supabase/functions/_shared/guest/plan.ts`; Bunny signing: `…/guest/bunny.ts`. Tests: `tests/guest.test.ts`.
- App: `src/routes/guest/*`, `src/lib/guest.ts`, admin `src/routes/admin/Guests.tsx`.
  Android: `JSecurePlugin.kt`.
