## Context

J_Terminal (MQL5) runs inside the owner's MT5 on a home PC and calls `terminal_sync(key, snapshot)` twice a second. J
stores the snapshot and answers with commands. The page never talks to the broker. Bybit's perpetuals are reachable only
through Bybit's V5 API, signed with an API key (HMAC-SHA256 over timestamp + key + recv window + query or body, lowercase
hex, headers `X-BAPI-API-KEY`, `X-BAPI-TIMESTAMP`, `X-BAPI-SIGN`, `X-BAPI-RECV-WINDOW`). Bybit refuses requests from US and
Mainland China IP addresses.

## Goals / Non-Goals

Goals: trade Bybit USDT perpetuals (category `linear`) from the terminal with the safety of the MT5 path; Bybit key
never leaves the owner's PC; reuse the terminal's storage, page and checks.

Non-goals (first version): spot, options, inverse contracts, hedge mode (one-way mode only), Bybit's own trailing stop,
copy trading, members trading Bybit through the owner's account (the house feed shows Bybit charts to members with the
Terminal switch, never the account or its trades, as with MT5).

## Decisions

1. **The bridge is an MT5 EA (`J_Bybit.mq5`), not a separate program.** The PC and MT5 already run for J_Terminal; the
   owner already knows compile, attach, WebRequest list. MQL5 has `WebRequest` and `CryptEncode(CRYPT_HASH_SHA256)`;
   HMAC is built on it (inner/outer pad). Requests leave from the home IP, so the key can be IP-locked. Alternative
   considered: a Python or Node program (needs an install and a service); J's server holding the key (no fixed IP, key
   on a server, region blocks).
2. **Same report format as J_Terminal.** The EA translates Bybit into J's snapshot: `acct` (wallet balance in USDT,
   one-way), `pos` (from `/v5/position/list`, ticket = a stable number derived from symbol and side), `ord` (open
   limit/conditional orders, `/v5/order/realtime`), `q` and `sym` (tickers and `/v5/market/instruments-info`: tick size,
   qty step, min/max qty; contract size 1; tick value = tick size, in USDT), `bars` (`/v5/market/kline`, newest first in
   Bybit, reversed), `hist` (`/v5/position/closed-pnl`, 7-day windows back 12 months; deal = number from the order id).
   `mw` lists every `linear` perpetual with status Trading, folder "Crypto/Perpetuals". The database and page need only
   small changes.
3. **Commands map to Bybit calls.** Open: `/v5/order/create` with `qty`, `takeProfit`/`stopLoss`, `orderLinkId` = J's
   command id (36 characters max, which a UUID fits; the EA also keeps its run-once list). Change stop/target:
   `/v5/position/trading-stop` (`tpslMode` Full, `0` removes a level). Close or part-close: opposite market order with
   `reduceOnly`. Cancel: `/v5/order/cancel`. Leverage: `/v5/position/set-leverage` (new command kind `leverage`, buy =
   sell in one-way mode).
4. **One link per member and venue.** `terminal_links.venue` (`mt5` | `bybit`), unique `(user_id, venue)`. Each link has
   its own key, settings, watchlist, trades and history. The page picks the account; the choice is stored per member
   (`terminal_prefs.venue`) and every page function acts on it, so the existing function signatures stay.
5. **Limits in coins become limits in USDT value.** "Largest order" for Bybit is a value in USDT (size x price), because a
   lot limit means nothing across BTC and DOGE. "Most open trades" and "Daily loss limit" work as before.
6. **Distance, not money.** On MT5 the result stays in pips. On Bybit a pip has no meaning across coins, so results,
   stop and target distances are shown as a percentage move from the entry (e.g. +1.84%), never in USDT. Risk % sizing
   works as on MT5 (balance and stop distance; tick value is known).
7. **Liquidation line.** Each Bybit position adds a dashed "Liquidation" line from `liqPrice`; empty when Bybit reports
   none.
8. **Polling budget.** The EA polls positions and orders every second while the page is open and every 5 s otherwise,
   tickers for the watchlist in one `/v5/market/tickers?category=linear` call, candles only for charts being watched.
   Well under the per-UID limits (position list 50/s, order create 10/s) and the IP limit (600 per 5 s).

## Risks / Trade-offs

- **Key on the PC**: stored in MT5's EA inputs on the owner's PC, like the MT5 login itself. Mitigation: key with Read +
  Contract trade permission only, no withdrawal or transfer, locked to the home IP.
- **Changing home IP**: an IP-locked key stops working when the ISP changes the address; the EA says so in the page
  ("Bybit refused the key: check its IP list"). Unlocked keys are reported to expire after about three months
  (not confirmed in Bybit's docs).
- **Blocked regions**: if the PC is in a region Bybit blocks, nothing works; the EA reports Bybit's answer.
- **Not compiled here**: the EA is written without MetaTrader; it must be compiled and tested on a Bybit demo or with
  the smallest size first, as J_Terminal was.
- **Speed**: REST polling from MQL5 is about a second slower than a socket; fine for manual trading, not for scalping
  bots.

## Open Questions

- Results on Bybit as percent from entry (proposed) or in points of the price? Owner to confirm.
- Should members with the Terminal switch see Bybit charts from the owner's link (house feed), as with MT5? Proposed yes,
  charts only.
