# Add the J Terminal (charts + trading through the owner's own MT5)

## Why
The owner wants one place on the web to read charts, place and manage trades on the MT5 account they already have, keep
every open trade under the same trailing stop as the gold EA, scan a watchlist for chart patterns, and share their
trades with chosen members. They also want every signal switch to run out after a month unless extended.

## What changes
1. **Access that runs out.** Every per-member switch (USDJPY, Gold, Wann, Stocks, Crypto, Terminal, KNTrade) lasts one
   month from the day it is switched on. An admin can set it to 1 month, 6 months or 1 year from today. Admins never
   expire. Existing members get one month from the day this ships.
2. **Terminal, web only.** A `/terminal` page for admins and for members with the new `terminal` switch. It is not in
   the Android app.
3. **MT5 link.** A new EA, `J_Terminal`, runs in the member's own MT5. It sends J the account, positions, pending
   orders, live quotes and candles, and takes orders from J. J never holds an MT5 password.
4. **Orders with a visible status.** Every click becomes a command with a status the page shows: waiting, sent to MT5,
   filled (ticket, price), rejected (the broker's reason), or expired. A command runs at most once and never late.
5. **Trailing stops** inside the EA, with the gold EA's rule (ATR 14 on H1, start after 1 ATR, trail 2 ATR, 0.25 ATR
   steps), on every trade opened by hand or from the terminal. Trades of other EAs are left to those EAs unless the
   owner switches that on.
6. **Analysis.** Candles from the broker, indicators (moving averages, Bollinger, RSI, MACD, ATR), and a pattern scanner
   (head and shoulders, inverse, ascending and descending triangles, rectangles) on one timeframe the user picks.

## Not in this change
- KNTrade (owner's trades as signals), drawing tools, measured pattern hit rates: follow-up changes.
- Automatic copying into members' accounts: not planned.

## Risk
Real orders. Mitigations are in `design.md` under Safety. Nothing trades until the owner installs the EA, and the EA
ships with trading from J switched off until it is switched on in the terminal.
