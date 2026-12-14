# Terminal: edit drawings, trades on the chart, trade history, scanner that shows the shape

## Why
The owner asked for four things after using the terminal with his own MT5 (14 Dec):
1. a drawing could not be changed once made ("like TradingView: click, edit, delete");
2. stops, targets, entries and pending orders should be readable on the chart without opening MT5;
3. a trade history;
4. clicking a scanner result left him scrolling to find the chart and the shape, and the shape was hard to see.

## What changes
- **Drawings.** With no tool in hand: click selects, drag moves, grips reshape (line ends, box corners, a level's
  price), Delete removes, a small bar recolours or deletes, a second click on a text edits its words. Undo takes back
  any change, not only the last new drawing.
- **Trades on the chart.** The open price of a trade gets a label (side, lots, pips so far) like the stop and target
  already had; close labels stand side by side. An arrow marks where each open trade started. Closed trades show an
  arrow at the open, a square at the close with the pips, and a dashed line between.
- **History.** EA 1.12 uploads closed trades (prices and times, no money) in batches when the sync answer asks with
  `h|<cursor>`. New table `terminal_trades`, new RPC `terminal_history`. A History tab lists them in pips with totals;
  a click takes the chart to the trade.
- **Scanner.** A click on a result moves the chart to the candles of the shape, scrolls the page to the chart, and
  draws the shape as an outline with named points and a label that can dismiss it.

## Not in this change
Money figures (the owner asked for pips only), editing a pen stroke point by point, swap and commission.

## Risk
- EA 1.12 is not compiled here. The history code only reads MT5's deal history and sends it; it places no orders.
  An older EA keeps working: it ignores the new answer line.
- `terminal_sync` is wrapped, not rewritten: the earlier function is renamed and called first, so order handling is
  untouched. One more indexed lookup per sync.
- Needs a production migration and a web publish, both only on the owner's word.
