# Tasks

- [x] 1. Database: guest role, invites, videos, progress, message bank, push log, bans; RPCs; guard existing policies against guests; DB tests
- [x] 2. Edge function `guest`: claim (magic-link token hash, rate limited), signed video link (Bunny token auth), shots, cron tick (welcome, results with a 3-a-day cap, morning/evening, Friday weekly, stall, finished, expiry), admin remove/sample/status
- [x] 3. App: invite page per phone, guest home with the install and notification steps, player with watermark and resume, result and weekly share pages, blurred placeholder screens
- [x] 4. Admin: guests, videos, messages
- [x] 5. Android: FLAG_SECURE on the video screen, screenshot (14+) / recording (15+) callbacks report an attempt, which bans
- [x] 6. Kreyòl message bank (86 messages; owner reviews)
- [x] 7. Checks: typecheck, lint, unit and DB tests, build, browser runs at phone/tablet/desktop
- [ ] 8. Owner: Bunny token key as the Supabase secret BUNNY_TOKEN_KEY, release keystore in GitHub, message review
- [x] 9. Deploy to Supabase (migrations, function, cron); web publish and APK on the owner's word
- [ ] 10. Real-phone checks: iPhone home-screen install and push, Android capture detection
