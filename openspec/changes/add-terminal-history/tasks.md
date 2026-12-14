# Tasks

- [x] 1. Drawings: grips, reshape, move in `src/lib/terminal/draw.ts` with tests; selection, drag, keys, bar and text edit in `Draw.tsx`; real undo in `Terminal.tsx`
- [x] 2. Chart: `focus` (jump to a stretch), trade marks and connectors, labels for lines that cannot be dragged, labels side by side, clearer pattern drawing
- [x] 3. Scanner: click moves the chart to the shape and brings it into view; shape label with a way to take it off
- [x] 4. History: migration `20261216000100_terminal_history.sql` (table, wrapped sync, RPC) with DB assertions; EA 1.12 upload; `api.history`, simulator, History tab
- [x] 5. Checks: typecheck, lint, unit tests, DB tests, build, browser runs at 1440 / 768 / 360 (mouse and touch)
- [x] 6. Docs: `docs/terminal.md`
- [x] 7. Deployed on the owner's word (14 Dec): migration `terminal_history` applied to production (sync kept running, table closed to the app, inner sync not callable), web published and the live bundle checked for the new code and EA 1.12
- [ ] 8. Owner: download EA 1.12, compile, attach; compare one closed demo trade with MT5's own history
