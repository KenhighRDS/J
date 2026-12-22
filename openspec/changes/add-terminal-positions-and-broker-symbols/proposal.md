## Why

The owner wants to trade what the linked MT5 actually offers, crypto futures included (for example through a Bybit MT5
account), and to see every open trade as a long or short position box on the chart, the way charting apps draw their
position tools, whether J, a person in MT5 or another EA opened it.

The symbol list stopped at 2000 names, in the EA and in the database. A broker that lists thousands of stocks pushed
crypto past the cut, so it could not be found or charted. The list had no grouping either.

## What Changes

- EA 1.13 sends the broker's whole symbol list (up to 20,000) and, beside it, each symbol's MT5 folder (`SYMBOL_PATH`
  without the name: "Forex/Majors", "Crypto"...).
- The database keeps the whole list and the folders (`terminal_links.market_paths`) and serves both through
  `terminal_market_list()`. An older EA still works: names only, no folders.
- The symbol picker groups the list by MT5's top folders (chips with counts), searches names and folders, shows each
  symbol's folder, and lists up to 200 matches at a time.
- The chart draws a long or short position box for every open trade: green entry-to-target zone, red entry-to-stop zone,
  the run so far shaded darker, and tags with target, stop and result in pips and the reward-to-risk ratio. It follows
  a level while it is dragged, and young trades get room to the right of the newest candle.

## Capabilities

### New Capabilities
- `terminal`: broker symbol list with folders; position boxes for open trades.

## Impact

- `ea/J_Terminal.mq5` (1.13; the owner recompiles it and puts it back on the chart).
- `supabase/migrations/20261222000100_terminal_symbol_folders.sql`, `supabase/tests/assertions.sql`.
- `src/lib/terminal/{api,math}.ts`, `src/routes/terminal/{Terminal,Cell,Chart,sim}.tsx`, `tests/terminal-math.test.ts`.
- `docs/terminal.md`.
