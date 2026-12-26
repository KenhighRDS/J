# J Terminal

Charts, a pattern scanner and trading through your own MT5, on the web app only (`/terminal`). The Android app does
not have it.

The terminal also trades **Bybit USDT futures** through a second EA, J_Bybit: switch between MT5 and Bybit in the
terminal's header. See [bybit.md](bybit.md). Everything below is about the MT5 account unless it says otherwise.

## Who sees it

Admins, and members whose **Terminal** switch is on (Admin, Users, open the member). Like every other switch it lasts
one month and can be set to 1 month, 6 months or 1 year from today. Admins do not run out.

A member with the switch but no MT5 link of their own sees charts, prices and the scanner from the first admin's MT5
(the "house" link). They can never see that account, its trades or its settings, and they cannot send orders.

## How it works

```
browser (/terminal)  --->  J database  <---  J_Terminal EA inside your MT5
```

The EA calls J twice a second while the page is open (every 3 seconds when nobody is looking). Each call sends what MT5
knows (account, open trades, pending orders, prices, candles) and collects what you asked for (orders, changes, closes).
J never has your MT5 password and never talks to the broker. If MT5 is closed, nothing can be traded from J.

Times on the charts are your broker's server time, the same as in MT5.

## Linking an MT5

On `/terminal`, first visit:

1. Download `J_Terminal.mq5`, put it in MT5 under File, Open Data Folder, `MQL5/Experts`, open it in MetaEditor and press Compile.
2. In MT5: Tools, Options, Expert Advisors. Tick "Allow WebRequest for listed URL" and add the address the page shows.
3. Press "Make connection code", copy it, drag J_Terminal onto any one chart and paste the code into "Connection code from J". Keep Algo Trading on.
4. The page changes to "MT5 online" within a few seconds.

The code is about 140 characters. MetaTrader keeps only the first 247 characters of an EA input, so J builds the code with its short public key (`VITE_SUPABASE_PUBLISHABLE_KEY`); built with the long one it is 301 characters, MT5 cuts the end off and the EA stops with "initializing failed with code 32767 (incorrect parameters)". From 1.11 the EA says so in the Experts tab.

The connection code works like a key. It is shown once; J keeps only a fingerprint of it. "New code" in Settings replaces
it and the old one stops working. "Unlink" removes the link and everything J stored from that MT5.

One MT5 per member. The EA goes on one chart only; it works on every symbol from there.

## What every order goes through

1. You press Buy or Sell, then press again within 5 seconds to confirm. Changing anything about the order resets the confirm step.
2. J checks: MT5 is online (heard from in the last 10 seconds), trading from J is switched on, the lot size fits the broker and your limit, you are under your open-trade limit, the price, stop and target are on the right side, and the same order was not sent in the last 2 seconds.
3. The order waits for MT5. Status: **Waiting for MT5**.
4. The EA takes it, once. Status: **Sent to MT5**. The EA checks the limits again itself, including the daily loss limit.
5. MT5 answers. Status: **Filled** with ticket and price, or **Rejected** with the broker's reason.

An order MT5 does not pick up within 8 seconds (15 for a change, close or cancel) is cancelled and says so: nothing
reached the broker. An order that was picked up but never answered shows **No result** after 30 seconds and tells you to
check your positions; if the answer arrives late it replaces that message.

The EA remembers the orders it ran and refuses to run one twice. Every trade it opens carries the comment `J:<id>` and
magic number 770077.

## Settings (per MT5 link)

| Setting | Default | Meaning |
|---|---|---|
| Trading from J | off | Until you switch it on, the page shows everything but sends nothing. After an MT5 restart the EA waits for J to confirm before it trades. |
| Largest order | 0.10 lots | Checked by J and by the EA. |
| Most open trades | 5 | Counts every open trade and pending order on the account. |
| Daily loss limit | 0 (none) | In account currency, closed results of the broker day. Past it, no new trades until the next day. Closing and changing stops still work. |
| Trailing stop | off | See below. |

## Trailing stop

The rule is the one in the gold EA: ATR(14) on H1, last closed bar. Once a trade is ahead by 1 x ATR the stop follows at
2 x ATR behind the price, moves in steps of 0.25 x ATR and only ever tightens. It runs inside MT5, so it keeps working
when the browser is closed, as long as MT5 is running.

By default it handles only trades you opened by hand or from J. Trades opened by your other EAs (gold, JARVIS) are left
to their own EA. "Also trail trades of other EAs" switches that off; two things moving the same stop is rarely what you
want, so leave it unless that EA has no trailing of its own.

## Auto trading

A strategy's signals can open trades in a member's own MT5 by themselves. Only Gold Breakout can, for now
(`docs/gold-breakout.md`). It is under Settings, "Auto trading", with a switch and a risk per trade.

**Who can turn it on.** All of these must hold, and losing any of them stops new auto trades at once:
- an admin allowed auto trading for the member (the "Auto trading" switch in Members, off for everyone by default);
- the member gets the strategy's signals (its channel, off by default for Gold Breakout);
- the member has the Terminal, an MT5 linked with J_Terminal (not the house account) and J_Terminal 1.14 or later;
- the member switched it on. Settings says which of these is missing.

The whole feature is also paused for everyone (setting `autotrade_paused`, on until the owner lifts it). While paused,
members can still set their choice; nothing is queued.

**Risk and size.** The member picks 0.25, 0.5 (default), 0.75, 1, 1.5 or 2% of equity. J_Terminal sizes each trade from
the account's equity, that % and the stop distance, using MT5's own tick value, rounded down to the lot step and never
above "Largest order". When even the smallest lot would risk more than twice the chosen %, the trade is skipped ("Account
too small for 0.5% risk on this trade."). Below that, it opens at the smallest lot. Settings shows, at today's gold
price, from which account size the smallest lot fits the chosen % and from which it still opens at up to twice it.

**When it opens.** J queues an auto order for each eligible member when the strategy's signal arrives (`ingest-signal`
calls `autotrade_queue`), only if the signal is at most 60 seconds old, the member's MT5 called in within the last
10 seconds with trading on and MT5 allowing the EA to trade. One per member per signal, never retried. The order lives
20 seconds. J_Terminal then checks, like a manual order: trading from J on, Algo Trading on, most open trades, the daily
loss limit, a netting account not holding the other side, the lot limits, and that the price is within 0.1% of the
signal's entry. Any failed check skips the trade and says why.

**What it does in MT5.** It buys or sells at market with the stop 0.5% and the target 1% from its own fill price. Its
stop then trails by the strategy's rule, not by the general trailing stop: from +0.5% in profit, 0.1% of the entry
behind the best price, checked every minute, only tightened. The rule is kept per ticket in a file in MT5's files
folder (`J_Terminal_auto_<login>.txt`), so it survives a restart of MT5 or the EA, and the best price is rebuilt from
M1 bars. It runs whether "Allow new trades from J" is on or off. After opening, an auto trade does not copy later moves
or the close of the house trade. The member can change or close it by hand like any other.

**What the member sees.** Activity lists each auto order: "Waiting for MT5", "Sent to MT5", then "Opened" with the stop
and the trailing start in pips, or "Skipped" with the reason. Trades and History tag the trade "Gold Breakout, auto".
One notification when it opens and one when it is skipped, both opening the Terminal. Pips only, never money.

**An older J_Terminal** never receives an auto order: J refuses it before anything is sent ("Update J_Terminal to 1.14
or later for auto trading. Nothing was sent to the broker."), and Settings asks for the update.

## Scanner

Pick one timeframe, press Scan. J reads the closed candles of every symbol in your watchlist on that timeframe and lists
head and shoulders (and inverse), double tops and bottoms, ascending and descending triangles, rectangles, and bull and
bear flags, grouped by symbol (the market with the most recent breakout or new shape first). Shapes of one symbol
that broke out on the same candle the same way share a row, each name opening its own shape; All, Forming and Broke
out above the list show one state at a time. Click a row and the chart takes
that symbol and timeframe, moves to the candles of the shape, and comes into view if the page had scrolled away from it.
The shape is drawn as a white outline with a dot on each swing point, with its neckline or sides as dashed amber lines;
a head and shoulders has its shoulders and head named, a double top its two tops ("Top", or "Bottom" for a double
bottom). A flag is drawn as its pole and the two sides of its pause. A triangle's sides stop where they meet. Once a shape has broken
out, an arrow marks the candle that closed through its line (green up, red down). The label in the corner of the chart says which shape it is, and
its cross takes the shape off again.

The shape stays on that symbol's charts when you go down a timeframe (found on H4, it shows on H1, M15 and M1 too, with
"on H4" in its label), until you take it off. On the smaller candles each mark sits on the candle that made that high or
low, and the dashed lines keep the slope they had per H4 candle, counted in smaller candles so a weekend does not bend
them; they run on to the newest candle. The chart asks MT5 for enough candles to reach the shape's start, up to 1,500;
when even that does not reach (an old D1 shape on M1), the part inside those candles is drawn. On a larger timeframe
than the one it was found on it is not shown, and it comes back when you go back down.

Rules, all measured in ATR so they mean the same on gold and on EURUSD, are in `src/lib/terminal/patterns.ts`
(`PATTERN_RULES`). A flat side (a rectangle's two, a triangle's one) must stay within the tolerance from its first touch
to its last, so a gentle channel or a symmetrical triangle is not listed as one. A shape that has broken out is never
listed again redrawn over its own breakout.

- **Double top**: two highs within 0.75 ATR of each other, 20 to 200 candles apart (at the default swing size), with a
  dip of at least 2 ATR between them and nothing above the higher top in between, after a rise into the first top. It
  breaks down on a close below the dip and is dropped on a close above the tops. A double bottom is the same upside down.
- **Bull flag**: a pole of at least 4 ATR in at most 20 candles, then a pause of two or more swings on each side whose
  sides are flat or slope down, that gives back at most half the pole and keeps every close inside. It breaks up on a
  close above the pause, and is dropped on a close below it or when the pause has lasted more than 30 candles. A bear
  flag is the same upside down. Flags are rare (on a year of real candles, about one a week per market on M15 and one
  or two a year on H1), because the pause needs two clear swings on each side.

Shapes are built from swing points that are only known a few bars after they happen, and the scan
never uses the candle that is still forming, so a listed shape does not redraw itself later.

It is a screen, not a signal. Published studies find these shapes predict weakly, and a random price series prints them
too. J has no measured hit rate for them yet.

## Charts, screens and windows

- One, two or four charts at once (the three layout buttons in the header; a phone shows one). Click a chart to work on it: the header, the ticket and the drawing tools follow it. Each chart keeps its own symbol and timeframe.
- Full screen: the button at the end of the header shows the charts alone on the whole screen, as many as are open. In a grid, the corner button of one chart shows only that chart.
- New window: opens the current chart in a browser window of its own (`/terminal/window`). Drag it to another screen and use its own layout and full screen buttons. The button at the end of the tab row does the same for the panels (trades, orders, ticket, alerts, scanner), so the charts can fill one screen and the panels another. Windows share the account, not the layout: each window keeps its own charts. If nothing opens, allow pop-ups for J.
- Panels in their own window: while that window is open, the main page leaves the panels out and the charts take the room; a slim row says where they are and has "Show them here too". Picks made in the panels window (a symbol in Trades or Orders, a closed trade in History, a shape in the Scanner) move the chart on the main page, and the Alert button on the main page opens Alerts in the panels window. Closing the window brings the panels back. This works between windows of the same browser.
- Watchlist and ticket: the two buttons at the end of the chart buttons put the watchlist (left) and the order ticket (right) away, so the charts get the width, and bring them back. Remembered on that browser. Full screen always shows the charts alone.
- Chart windows: a chart opened in a new window keeps the shape the scanner found (take it off with the x on its label, as on the main page). The same two buttons show the order ticket and the watchlist in that window; they start hidden there, and the choice is remembered for chart windows separately from the main page.
- Minimise: the arrow at the end of the tab row folds the panels down to the row of tabs, so the charts get the height. Any tab, the Alert button or the arrow opens them again. The choice is remembered on that browser.

## Symbols

The symbol list is everything the broker offers, not only what MT5's Market Watch shows: forex, metals, indices, stocks, and crypto (spot or futures) if the broker has them, under the broker's own names. Adding a symbol to the watchlist switches it on in MT5. With EA 1.13 or newer the list has no limit (it stopped at 2000 before, which cut off crypto on brokers that list thousands of stocks) and is sorted into MT5's own folders: Forex, Crypto, Indices and so on, as chips above the list. Searching for a folder name ("crypto") finds its symbols too. J can only show what the MT5 it is linked to offers: to trade Bybit's crypto, link the MT5 of a Bybit account. "Add all FX pairs, gold and oil" adds the 28 pairs of the eight major currencies, gold, silver and both oils in one go, under the names this broker uses (suffixes such as `.s` or `m` are recognised; what the broker does not have is skipped). The watchlist holds up to 80 symbols.

"Use the focus list" replaces the watchlist with six markets: gold, EURUSD, USDJPY, Nasdaq 100, Dow 30 and DAX 40, under
the broker's own names (GOLD, XAUUSDm, USTEC, US100.cash, DE40 and so on). They were picked on Dukascopy minute data,
December 2025 to November 2026 (`tjr/jstack/watch_rank.py`, `watch_corr.py`):

| Market | Normal day's range | Spreads it moves | Biggest 1-minute bar, share of the day |
|---|---|---|---|
| Nasdaq 100 | 1.68% | 380 | 16% |
| Dow 30 | 1.14% | 286 | 19% |
| DAX 40 | 1.30% | 222 | 18% |
| USDJPY | 0.52% | 205 | 24% |
| EURUSD | 0.48% | 188 | 17% |
| Gold | 2.12% | 156 | 16% |

Left out: US500 (moves with Nasdaq 100 at 0.93 hourly correlation, 154 spreads), GBPUSD (with EURUSD at 0.84, 117
spreads), and silver, oil, GBPJPY, AUDUSD, USDCAD, BTC and ETH (20 to 80 spreads a day: the spread takes a larger bite
of each move). USDJPY has the sharpest one-minute bars of the six, from Japan's interventions; it stays for its depth.
Spreads are Dukascopy's; a broker's differ, the ranking mostly holds.

## Drawing on the chart

"Draw" opens the tools: pen, straight line, level, box, text, long position, short position and an eraser, in twelve colours, with undo and clear. Drawings are tied to time and price, so they stay on their candles when the chart moves or the timeframe changes. They are saved per symbol for your account and show in every window and layout of that symbol. Up to 400 per symbol.

With no tool in hand a drawing can be changed:

- Click it to select it. A line shows a grip at each end, a box at each corner, a level in its middle.
- Drag the drawing to move it; drag a grip to reshape it (the other end of a line, or the opposite corner of a box, stays put).
- The small bar at the bottom of the chart changes its colour or deletes it. Delete or Backspace deletes it too; Escape lets it go.
  The first swatch of a row opens the system colour picker, for any colour.
- A box has two rows there: Line, its outline, and Fill, its inside, with how strongly it is filled (none, faint 10%,
  medium 25%, strong 45%). A box drawn before fills had a choice keeps its old look (its line colour at 8%) until its
  fill is changed; picking a fill colour for it starts at medium.
- Click a text twice (or press Edit) to change its words.
- Undo takes back the last change of any kind (a new drawing, a move, a delete, Clear all), up to 60 steps per symbol while the page is open.

A click on empty chart still scrolls the chart as before. The stop, target and order handles keep their own drag.

**Long and short position.** Pick the tool and click the entry price: a box appears with a target on the winning side
and a stop on the other, the stop 1.5 times the average range of the last 14 candles away, the target twice that, 20
candles wide. It shows the target and stop in pips (percent on Bybit) and the reward to risk, like the box of an open
trade. Select it and drag the grips on its left edge (target, entry, stop) or the one on its right end; drag the box to
move it. The stop cannot cross to the winning side of the entry, nor the target to the losing side. It is a drawing: it
never sends an order, is saved with the symbol's other drawings and shows on every timeframe.

## Trades on the chart

Every open trade and pending order of the chart's symbol is drawn without opening MT5:

- the open price of a trade, with its side, lots and its result so far in pips;
- its stop and its target, each with its distance in pips, draggable;
- a pending limit or stop order with its own stop and target, draggable;
- an arrow on the candle where each open trade started;
- closed trades (see below): an arrow at the open, a square at the close with the result in pips, and a dashed line between.

Labels of lines that sit close together stand side by side.

Every open trade, whether opened from J, by hand in MT5 or by another EA, is also drawn as a long or short position box,
as the position tools of a charting app draw it: green from the entry to the target, red from the entry to the stop, with
a solid edge at each level, from the candle the trade opened on to 12 bars past the newest candle (the chart keeps that
room free on the right while a trade is open, at most a third of its width, and only while it shows the newest candles).
The stretch the price has run so far is shaded deeper, green while the trade is ahead and red while it is behind. Tags in
the box give the target and the stop in pips, and on the entry the side, the result so far in pips and the reward-to-risk
ratio. Drag the stop or the target and the box follows. A trade with no stop or no target has only the half it has.
Closed trades shown on the chart (the History switch, or one picked in History) get the same box, ending on the candle
they closed on, without tags: their close mark already gives the result. The boxes are not in shared pictures. Closed trades can be taken off the charts with the switch in the History tab.

## Trade history

The History tab lists the closed trades of the linked MT5 account, newest first: when it closed, symbol, side, lots, when it opened, open and close price, the result in pips, and how it closed (stop hit, target hit, closed from J, closed in MT5, closed by another EA, stop out). The line above the table counts the trades, the wins and the losses and adds the pips up; it can be narrowed to the symbol on the chart. Press a symbol in the list and the chart goes to that trade.

How it gets there: the EA (version 1.12 or newer) sends the trades closed in the last 12 months, 40 per call and oldest first, then each new one a moment after it closes. Only prices and times are sent, no money. J keeps the newest 5000 per link. A position closed in parts shows one row per part. A trade whose opening is older than the history MT5 holds is left out, because its open price is not known. If MT5 is moved to another account, the list shows that account's trades only.

With an older EA the tab says so: download the EA again under Settings, compile it and put it back on the chart. The connection code stays the same.

## Pips, not money

The page never shows an amount of money. An open trade's result is the distance in pips from its open price to the price now; the total under the table is the plain sum of those pips, whatever the lot sizes. Stop and target lines, and the ticket's stop and target boxes, show their distance from the entry in pips. Risk is shown as a share of the balance. The equity figure is gone from the top bar. Swap and commission are money and are not shown; MT5 has them.

A pip is the one J's signals use: 0.0001 on most pairs, 0.01 on yen pairs, 0.10 on gold, 0.01 on silver, one point on indices and crypto.

Two things still involve money. "Risk %" needs the balance to work out the lots, but only the percentage is shown. The daily loss limit in Settings is typed in the account currency, because the EA enforces it against the broker's closed results.

## Risk in percent

In the ticket, "Risk %" replaces the lot size: enter the share of the balance the trade may lose, set the stop, and J works out the lots from the distance to the stop and the broker's tick value. The result is rounded down to the broker's lot step, so the real risk is never above what was asked; the ticket shows the lots and the share of the balance at risk before anything is sent, and the confirm step holds the lots it showed. It needs a stop, refuses more than 10% per trade and respects the largest-lot limit. The basis is the account balance MT5 reports. Slippage and gaps can make the real loss larger than the number shown.

## Alerts

- Price alert: "Alert" in the header (or the Alerts tab) sets a price on the current symbol; the yellow line can be dragged. It fires once, when the price reaches it from the side it was on when set. Up to 50 waiting per account.
- Pattern alerts: pick up to four timeframes from M15 to W1. Every five minutes J scans the watchlist on those timeframes and tells you when a new shape appears or breaks out. The first scan after switching on only takes stock, so old shapes are not sent.
- Who is told: you, as a notification on every device signed in to J, and as a toast with a short sound in an open terminal. An admin can tick "Also notify members with Alerts on": then every member with the **Alerts** switch (Admin, Users) gets it too. The switch follows the same one-month expiry as the others.
- The Alerts page (`/alerts`, also in the phone app) lists what was sent.
- How it works: while an alert is waiting the EA keeps sending prices even with no page open, and the database compares each report with the waiting alerts. Reports come every half second with a page open and about every three seconds otherwise, so a spike shorter than that can be missed, and nothing fires while MT5 is off. Pattern alerts can be up to about ten minutes behind the candle close.

## Sharing a chart

The share button makes a picture of the current chart as it is on screen: candles, indicators, levels, a shown pattern and your drawings, with the symbol, timeframe, last price and time above it. "Post" is 1080 x 1350, "Story" is 1080 x 1920 with the top and bottom kept clear for Instagram's own controls. Balance, lot sizes and profit are left out. On a phone it opens the system share sheet; on a computer it downloads the PNG.

## Limits worth knowing

- A chart can be opened for any symbol the broker offers. J keeps up to 300 charts (symbol and timeframe) per link and drops the oldest beyond that.
- Live candles for up to eight charts at a time across all open windows.
- On a netting account the total position per symbol is capped at largest lot times most positions.
- J keeps up to 1500 candles per chart and timeframe, and drops charts nobody opened for three days.
- Watchlist: up to 80 symbols.
- Speed: the page asks every second (three times a second while an order is in progress), the EA twice a second. Expect about a second from click to fill on top of the broker's own time. This was measured against a simulated MT5 only.
- The home PC must stay on with MT5 open. If it sleeps, the page says "MT5 offline", prices freeze and orders are refused. Stops and targets already at the broker stay there; the trailing stop pauses until MT5 is back.

## Not verified yet

`ea/J_Terminal.mq5` has not been compiled or run in a real MetaTrader. The database side and the page were tested
against a simulated EA. Before any live account:

1. Compile it. Send any compile error back.
2. Link a **demo** account. Place, change, part-close and close trades from J, and compare each with MT5's own history.
3. Switch trailing on with one demo trade open and watch the stop move in the Experts log.
4. Close MT5 mid-order and confirm the page says so and nothing is left half done.
5. Set a price alert close to the market, close the page, and check the notification arrives. The alert sender (`terminal-alerts`) has not run against the live project yet.
6. Version 1.12 (trade history) has not been compiled either. After compiling it, close a demo trade and compare its row in the History tab with MT5's own History tab: times, prices and how it closed.
7. Version 1.14 (auto trading) has not been compiled either. On a demo, with the pause lifted for a test, check: the lot against the risk, the stop and target from the fill, the stop trailing each minute once +0.5% is reached, the rule surviving an EA restart (the file), the general trailing leaving the trade alone, and each skip reason in Activity.

## Not built yet

KNTrade (your trades sent as signals to chosen members), alerts on a drawn trend line (only price levels and patterns
for now), measured pattern hit rates, your own custom indicators beyond EMA, Bollinger, RSI, MACD and ATR.

## For developers

- Auto trading: `20261226000200_strategy_autotrade.sql` (allowance, choices, `autotrade_queue`, the `a|` record handed to 1.14+ by `terminal_sync`, notices, `terminal_auto_tickets`). The `a|` record: `a|id|symbol|side|risk_pct|entry|signal_epoch|drift|sl|tp|trail_start|trail_dist|label|ttl_ms`, levels as shares of the price. The EA side is `RunAuto` and `AutoTrail` in `J_Terminal.mq5`; `src/lib/terminal/autotrade.ts` repeats its sizing, drift and trailing rules with tests, so keep the two in step. Preview: `/__preview/terminal?auto=on|blocked`.
- Trade history: `20261216000100_terminal_history.sql`. `terminal_sync` is now a thin layer over the earlier function (renamed `terminal_sync_core`, not callable from outside): it stores `hist` and ends its answer with `h|<close time in ms of the newest trade held>`, which is what tells the EA to send more.
- Database: `supabase/migrations/20261214000100_access_expiry.sql`, `20261214000200_terminal.sql`. Every table is closed to the app; all access is through `terminal_*` functions. The EA authenticates with its link key in `terminal_sync(key, snapshot)`.
- Tests: `supabase/tests/assertions.sql` (blocks "access that runs out" and "terminal"), `tests/terminal-*.test.ts`.
- Page: `src/routes/terminal/`, logic in `src/lib/terminal/`. `/__preview/terminal?state=live|fresh|viewer|offline|empty` runs it on a pretend MT5 in development builds only.
- Charts: TradingView Lightweight Charts (Apache-2.0); the attribution logo stays on the chart.
