# Proposal

## Why

The owner found the scanner list overwhelming: a market with three shapes took three rows, and two shapes that are
the same move (an inverse head and shoulders and an ascending triangle breaking out on the same candle) read as two
separate findings. Opening a shape on another symbol after zooming the price axis also showed a blank chart.

## What Changes

- The list is grouped by symbol: the symbol's name once, its shapes under it, the market with the most recent event first.
- Shapes of one symbol that broke out on the same candle in the same direction share one row that names each; each
  name opens its own shape.
- A filter above the list: All, Forming, Broke out, each with its count.
- The "nothing found" line names every kind the scanner looks for.
- The chart's price axis fits again when the candles change or a shape is opened (the blank-chart fix).

## Capabilities

### New Capabilities
- `pattern-scanner`: how scanner results are listed.

### Modified Capabilities

## Impact

`src/lib/terminal/scanlist.ts` (new, pure grouping), `src/routes/terminal/Scanner.tsx`, `src/routes/terminal/Chart.tsx`, tests.
