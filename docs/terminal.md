# J Terminal

Charts, a pattern scanner and trading through your own MT5, on the web app only (`/terminal`). The Android app does
not have it.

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

## Scanner

Pick one timeframe, press Scan. J reads the closed candles of every symbol in your watchlist on that timeframe and lists
head and shoulders (and inverse), ascending and descending triangles, and rectangles. Click a row to see it drawn on the
chart.

Rules, all measured in ATR so they mean the same on gold and on EURUSD, are in `src/lib/terminal/patterns.ts`
(`PATTERN_RULES`). Shapes are built from swing points that are only known a few bars after they happen, and the scan
never uses the candle that is still forming, so a listed shape does not redraw itself later.

It is a screen, not a signal. Published studies find these shapes predict weakly, and a random price series prints them
too. J has no measured hit rate for them yet.

## Limits worth knowing

- A chart can be opened only for symbols in the Market Watch of the linked MT5. Add a symbol there first.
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

## Not built yet

KNTrade (your trades sent as signals to chosen members), drawing tools, measured pattern hit rates, your own custom
indicators beyond EMA, Bollinger, RSI, MACD and ATR.

## For developers

- Database: `supabase/migrations/20261214000100_access_expiry.sql`, `20261214000200_terminal.sql`. Every table is closed to the app; all access is through `terminal_*` functions. The EA authenticates with its link key in `terminal_sync(key, snapshot)`.
- Tests: `supabase/tests/assertions.sql` (blocks "access that runs out" and "terminal"), `tests/terminal-*.test.ts`.
- Page: `src/routes/terminal/`, logic in `src/lib/terminal/`. `/__preview/terminal?state=live|fresh|viewer|offline|empty` runs it on a pretend MT5 in development builds only.
- Charts: TradingView Lightweight Charts (Apache-2.0); the attribution logo stays on the chart.
