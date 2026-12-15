# Terminal: minimise the panels, and one place for them

## Why
The owner asked (14 Dec) to be able to minimise the panels under the charts, and for the main page to stop showing
them while they are open in a window of their own, so they are not on two screens at once.

## What changes
- A minimise button at the end of the tab row folds the panels to that row; the charts take the height. Remembered
  per browser (`jt.dockMin`). A tab, the Alert button or "Open settings" opens them again.
- While the panels window is open, the main page shows a slim row instead of the panels, with "Show them here too".
  The windows find each other over a `BroadcastChannel` (`src/lib/terminal/panels.ts`): the panels window says it is
  there when it opens and when asked, and says so when it closes; the main page asks when it opens and when it comes
  back in front, and also watches the window it opened.
- Picks in the panels window (symbol, closed trade, found shape, marks on or off) are passed to the main page, which
  is where the charts are. The Alert button and "Open settings" on the main page open that panel in the window.

## Added on 15 Dec (same request, second part)
- Two buttons in the chart header put the watchlist and the order ticket away and bring them back (`jt.side`).
- Chart windows get the same two buttons, hidden by default and remembered separately (`jt.side.window`), so the
  ticket can be used beside a chart on another screen.
- A chart opened in a new window carries the scanner's shape in its address (`hit`), checked by `readHit`; taking the
  shape off removes it from the address so a reload does not bring it back.

## Not changed
No server change. Chart windows are untouched. Layouts are still per window.
