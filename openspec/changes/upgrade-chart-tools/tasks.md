## 1. Rectangle fill and colours

- [x] 1.1 `draw.ts`: optional fill colour and strength on a drawing, painted for rectangles (absent: the old 8% of the line colour); `tidy` keeps valid ones. Verify: unit tests for painting choice and for `tidy` keeping, dropping and defaulting.
- [x] 1.2 Larger palette (at least ten colours, 3:1 on the chart) and a custom colour, for lines and fills. Verify: contrast test on the palette.
- [x] 1.3 Selected-rectangle toolbar: line colour, fill colour, fill strength (none, faint, medium, strong). Verify: preview at 360/768/1440, keyboard and touch sizes.

## 2. Long and short position tools

- [x] 2.1 `draw.ts`: kinds `long` and `short` (entry, target, stop), placing with the default size, grips for target, stop and right edge, moving, clamping each side of the entry, hit testing. Verify: unit tests for placing, each grip, clamping and moving.
- [x] 2.2 Painting like the open-trade box: zones, target and stop in pips (percent on Bybit), reward to risk. Verify: unit tests for the figures; preview screenshots.
- [x] 2.3 Tools in the drawing toolbar with icons and names; saved, shown on every timeframe, never sending anything. Verify: preview flow (place, drag stop, switch timeframe, reload).

## 3. Patterns on smaller timeframes

- [x] 3.1 Map a pattern's points and lines to a smaller timeframe's candles (extreme within the larger candle; lines by time). Verify: unit tests with H4 points on M15 candles.
- [x] 3.2 Pass the shown pattern to the symbol's charts on its timeframe or smaller; not on larger. Verify: preview flow H4 to M15 to D1 and back.
- [x] 3.3 Load more candles (up to 1,500) when the pattern starts before the first candle; draw the part in range otherwise. Verify: unit test of the count; preview.

## 4. Release

- [x] 4.1 `docs/terminal.md`: drawing section (fill, position tools), scanner section (smaller timeframes).
- [x] 4.2 Gates: `npm test`, `npm run lint`, `npx tsc -b`, `npm run build`, `openspec validate upgrade-chart-tools --strict`.
- [ ] 4.3 Publish the web app only on the owner's word.
