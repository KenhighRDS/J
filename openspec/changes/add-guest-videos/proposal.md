# Guests: invite-only videos, Kreyòl pushes, results to share

## Why
The owner wants a funnel for prospects (17–18 Dec): invite someone by a WhatsApp link, they install J, switch
notifications on, and watch the RDS videos (about 2 h each, hosted on Bunny). They see the rest of J blurred and get
funny Haitian Kreyòl pushes that pull them toward trading with RDS: morning and evening nudges, every win and loss in
pips with the before/after chart, a weekly recap picture they can share.

## Decisions (owner, 18 Dec)
- **Invite:** a one-time link made in Admin and sent on WhatsApp. Opening it in the installed app asks for a name and
  ties the guest to that phone. No email, no code.
- **Access:** 3 days from the first open. Then the videos lock and a "time's up" push goes out. Admin can extend or
  revoke.
- **Install:** iPhone must use the home-screen app. Android: installed web app or the APK (both offered, APK
  suggested). A computer or a plain browser tab sees how to install, never a video.
- **Notifications:** must be on, checked on the server: a video link is only made for a phone with a working push
  subscription; when pushes start failing, the videos lock again.
- **Videos:** one or more, in the order the admin sets. Resume where they stopped. Admin sees how much each guest
  watched.
- **Copy protection:** short-lived signed links, no download button, a faint moving watermark with the guest's name.
  Android APK: the video screen blocks screenshots and recording (black), and an attempt we can detect bans the guest
  (detection exists from Android 14 for screenshots and Android 15 for recording; to be tested on a real phone). An
  iPhone home-screen app cannot block or detect either, so there the watermark is the protection.
- **Pushes (Kreyòl only, app screens in English):**
  - morning (about 7–8 am) and evening (about 7–8 pm) Eastern time, random minute, some days skipped;
  - fewer for a guest who ignores several in a row;
  - every closed signal as a result: win or loss, same push type, sarcastic Kreyòl with the pips, opening the
    before/after pictures with a share button (pips only, never money);
  - a weekly recap picture (pips, wins, losses) to share;
  - video stopped for 12 h: a push to come back and finish;
  - video finished: a personal push (for example "ou fini videyo a, vin trade avè n kounya…");
  - calls to action say to contact RDS or Kenny. No join button.
- **Guests get no signals:** no entries, levels or live trades, only results after the close.
- **Message bank:** a first set of Kreyòl messages written here, stored in the database; the owner edits, adds and
  switches them off in Admin. No repeat inside two weeks.

## What changes
- **Database:** role `guest`; tables for guest invites, videos, watch progress, the message bank, the push log and
  bans. Guests read only their own rows through RPCs.
- **Sign-in:** Supabase anonymous sign-in, turned into a guest by claiming an invite. Needs the project's anonymous
  sign-ins switched on (a production setting, done only on the owner's word).
- **Edge functions:** claim an invite; make a signed Bunny link for one video; a scheduler for nudges, stalls,
  finishes, results, the weekly recap and expiry.
- **App:** a guest home (install → notifications → videos), the player (HLS, watermark, resume), result and weekly
  pages with share, the rest of J as blurred placeholder screens filled with dummy content (no real data is sent to a
  guest's phone).
- **Admin:** Guests (make a link to copy for WhatsApp, status: installed, notifications, watched %, expiry; extend,
  revoke, unban), Videos, Messages.
- **Android:** a small native piece for the video screen (block capture, report an attempt).
- **APK signing:** the owner's permanent release key in GitHub so the APK updates in place (owner's step on a PC,
  `SETUP.md` section 5); the guest page links to the published APK.

## Needs from the owner
- Bunny: the video's HLS address, and token authentication switched on for the library with its **token key** (not
  the API key) saved as a Supabase secret in the dashboard. Without token authentication the HLS address is public:
  anyone who sees it can download the whole video with free tools and pass it on, invite or not.
- The release keystore and GitHub secrets (above).
- A read of the Kreyòl message bank before it goes live.

## Risk
- Anonymous sign-in creates `authenticated` users. Every existing policy and RPC must be checked so a guest reads
  nothing a member reads (for example `settings_read` is open to every signed-in user today). Database tests cover it.
- Pushes to guests must never reach members, and member pushes never guests.
- Screen recording on iPhone cannot be stopped; the watermark makes a leak traceable.
