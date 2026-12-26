# Proposal

## Why

Three gaps on the Terminal charts, raised by the owner after using them next to TradingView:

1. A rectangle's inside is always its line colour at 8%, so a zone cannot be told apart from another zone of the same
   line colour, nor made stronger or fainter.
2. The long and short box only exists around trades already open. There is no way to plan a trade on the chart:
   put an entry, stop and target, and read the pips and reward to risk before sending anything.
3. A pattern the scanner found shows only on the timeframe it was found on. Going down to a smaller timeframe to time
   an entry loses it.

## What Changes

- **Rectangle fill**: each rectangle gets its own fill colour and fill strength, set from the toolbar of a selected
  rectangle, apart from its line colour. "No fill" is one of the choices. Colours come from a larger palette plus a
  custom colour picker, for lines and fills alike. Rectangles drawn before keep their look.
- **Long and short position tools**: two new drawing tools. One click puts a box at that price with a stop and a target
  around it; dragging its edges moves the stop, the target and its right end, dragging its body moves it all. It shows
  the target and stop in pips (percent on Bybit), and reward to risk, like the box of an open trade. It is saved with
  the chart's other drawings, shows on every timeframe, and never sends an order.
- **Patterns on smaller timeframes**: a shown pattern stays on its symbol's charts when the timeframe goes down. Each
  swing point sits on the smaller-timeframe candle that made that high or low; the dashed lines keep their slope in
  time. The chart loads enough candles to reach the pattern's start when it can (up to the 1,500 the Terminal allows);
  past that, the part in range is drawn. On a larger timeframe than the one it was found on, it is not shown.

## Capabilities

### New Capabilities
- `chart-tools`: what members can draw on the Terminal charts, how drawings look and keep, and how a found pattern is
  shown across timeframes.

### Modified Capabilities

## Impact

- Page only: `src/lib/terminal/draw.ts` (drawing kinds, fill, painting, grips, checks on load), `src/routes/terminal/Draw.tsx`
  (tools, selected-drawing toolbar), `src/routes/terminal/Chart.tsx` and `Cell.tsx` (pattern across timeframes, candle
  count), `src/routes/terminal/Terminal.tsx` (which charts get the pattern), `docs/terminal.md`.
- No database change: drawings are stored as the page sends them (size limits unchanged) and checked when read back.
  Older drawings read as before; drawings with the new fields are ignored by nothing older than this page.
- No EA change.
