## Why

The owner wants to trade Bybit's crypto futures (USDT perpetuals, such as BTCUSDT) from J's terminal, with the funds
already in the Bybit account. Bybit's MT5 account cannot do it: it is a separate CFD account with its own balance and
instrument list, and the perpetuals trade only from Bybit's Unified Trading Account, through Bybit's own API.

## What Changes

- **J_Bybit EA**: a second EA for the MT5 that already runs on the owner's PC. It holds the Bybit API key there (J never
  sees it), calls Bybit's V5 API from the home IP address, and talks to J exactly as J_Terminal does: it sends account,
  positions, orders, prices, candles and closed trades in the same report format, and runs the orders J hands it. No
  new program to install, and the key can be locked to the home IP.
- **A second account in the terminal**: next to "MT5", a "Bybit" account. The terminal page switches between them; the
  watchlist, charts, ticket, trades, orders, history, alerts, drawings and position boxes all work on Bybit symbols.
- **Futures controls in the ticket**: size in coins (the contract's step and minimum), leverage per symbol, stop and
  target on the order, and a liquidation line on the chart for each Bybit position.
- **Same safety rules**: Bybit trading from J starts switched off; double-press to confirm; order size and open-trade
  limits checked by J and again by the EA; daily loss limit enforced by the EA; every order carries a J id so it runs
  once.
- **No money on screen**: results stay in distance, not in money (see design for how a "pip" is defined on coins).

## Capabilities

### New Capabilities
- `bybit-futures`: linking a Bybit account through the J_Bybit EA, and trading USDT perpetuals from the terminal.

### Modified Capabilities
- (terminal) one MT5 link per member becomes one link per member and venue (MT5, Bybit).

## Impact

- New `ea/J_Bybit.mq5` (HMAC-SHA256 signing, Bybit V5 REST, J sync loop).
- Migration: `terminal_links.venue`, one link per member and venue; the page functions act on the account the member
  has chosen; new command kind for leverage; `liq` on positions.
- `src/routes/terminal/*`, `src/lib/terminal/*`: account switch, coin sizing, leverage, liquidation line, Bybit link steps.
- `docs/terminal.md`, new `docs/bybit.md` (key set-up).
- Owner: create the API key on Bybit, compile and attach the EA, allow `https://api.bybit.com` in MT5's WebRequest list.
