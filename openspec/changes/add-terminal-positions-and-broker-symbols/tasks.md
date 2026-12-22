## 1. Broker symbols

- [x] 1.1 EA 1.13: whole list (up to 20,000) and each symbol's folder (`mwp`)
- [x] 1.2 Migration: `market_paths`, `terminal_sync` keeps the whole list with folders, `terminal_market_list()`; DB assertion with 2502 symbols
- [x] 1.3 Picker: folder chips with counts, search by name or folder, folder under each name, 200 at a time, update hint for older EAs; unit tests
- [x] 1.4 Apply the migration to the live project and confirm the linked 1.12 EA still syncs

## 2. Position boxes

- [x] 2.1 `positionFigures` (target, stop, result in pips, ratio) with unit tests
- [x] 2.2 Chart: canvas layer with long and short boxes, run shading, tags; follows dragged levels; room on the right for young trades
- [x] 2.3 Terminal: every open trade of the chart's symbol becomes a box
- [x] 2.4 Render with Playwright at 360/768/1440 on the pretend MT5

## 3. Owner

- [ ] 3.1 Recompile `J_Terminal.mq5` (1.13) in MetaEditor and put it back on the chart; check the picker shows MT5's folders
- [ ] 3.2 Publish the web app on the owner's word
