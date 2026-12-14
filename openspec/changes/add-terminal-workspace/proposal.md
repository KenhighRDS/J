# Terminal workspace: more charts, drawing, alerts, sharing

## Why
The owner uses several screens and wants the terminal to behave like a desk: charts side by side and on other
screens, notes on the chart, alarms that reach him and chosen members, and a clean picture of an analysis to post.

## What changes
- **Layouts and windows.** One, two or four charts in a window; the whole grid goes full screen. Any chart or panel
  (trades, orders, scanner, alerts) opens in its own browser window that can sit on another screen and go full screen.
- **Symbols.** One button adds every FX pair of the eight majors, gold, silver and oil that the broker offers. The EA
  reports all broker symbols (Market Watch first) and shows a symbol in MT5 when J asks for it.
- **Drawing.** Pen, line, level, box and text on the chart, kept per symbol for the member, on every timeframe.
- **Price alerts.** A level on a symbol. When the price reaches it, J sends a push to the member who set it; an admin
  can send it to every member with the new **Alerts** switch as well. Checked by the database each time the EA
  reports a price, so it works with the browser closed (MT5 must be running).
- **Pattern alerts.** Pick timeframes (M15 and up). A scheduled function scans the watchlist on closed candles every
  five minutes and sends one push per new shape.
- **Share.** A button renders the chart with its drawings, levels and indicators as a post (1080x1350) or a story
  (1080x1920) and opens the share sheet.
- An **Alerts** page (web and app) lists what was sent, for members with the Alerts switch.

## Not in this change
KNTrade, alerts on a drawn trend line, measured pattern hit rates, custom indicators the owner still has to describe.

## Risk
- Alerts are sampled when the EA reports (every 0.5 s with a page open, every 3 s otherwise): a spike that comes and
  goes between two reports can be missed.
- More EA code that has not been compiled; same demo-first rule as before.
- Pushes cost nothing; candle storage stays bounded (300 charts per link).
