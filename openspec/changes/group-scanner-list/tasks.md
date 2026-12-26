## 1. List

- [x] 1.1 Pure grouping: by symbol, newest event first, same-breakout shapes merged, counts per state. Verify: unit tests.
- [x] 1.2 Scanner list grouped, with the filter and the full "nothing found" line. Verify: rendered at 360, 768 and 1440 wide.

## 2. Chart

- [x] 2.1 Price axis fits again on new candles and on a shape opened. Verify: drag the axis on one symbol, open a shape on another, the shape is drawn.

## 3. Release

- [x] 3.1 Gates: tests, lint, typecheck, build, `openspec validate group-scanner-list --strict`.
- [x] 3.2 Publish the web app (approved by the owner).
