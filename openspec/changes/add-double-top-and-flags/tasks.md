## 1. Shapes

- [ ] 1.1 Kinds, names (scanner, alerts) and rules for double top/bottom and bull/bear flag. Verify: typecheck.
- [ ] 1.2 Double top/bottom detector and its life (confirm, void, age). Verify: tests on built price paths (listed, confirmed, dropped, too shallow, tops too far apart).
- [ ] 1.3 Flag detector and its life (confirm, failed, expired). Verify: tests on built price paths (listed, confirmed, failed, pole too weak, retrace too deep, channel too long).
- [ ] 1.4 Fuzz guarantees extended to the new kinds (no look-ahead, sides stored, no redraw over a breakout). Verify: fuzz tests.

## 2. Chart and check on real candles

- [ ] 2.1 Chart names ("Top", "Bottom") and drawing of both shapes, on their timeframe and smaller. Verify: unit tests for placement.
- [ ] 2.2 Replay a year of gold, EURUSD, USDJPY and Nasdaq: counts per kind and timeframe, no repainting, screenshots of each new shape. Verify: report and images.

## 3. Release

- [ ] 3.1 `docs/terminal.md` scanner section.
- [ ] 3.2 Gates: `npm test`, `npm run lint`, `npx tsc -b`, `npm run build`, `openspec validate add-double-top-and-flags --strict`.
- [ ] 3.3 Publish the web app and redeploy `terminal-alerts` only on the owner's word.
