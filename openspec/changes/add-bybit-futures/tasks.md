## 1. Database

- [ ] 1.1 Migration: `terminal_links.venue` (`mt5` default, `bybit`), unique (user_id, venue); `terminal_prefs.venue`; page functions act on the chosen venue; `terminal_new_key(venue)`; command kind `leverage`; `liq` on positions; Bybit largest-order value
- [ ] 1.2 DB assertions: two links per member, venue switch, a Bybit snapshot stored and read, leverage command, limits

## 2. J_Bybit EA

- [ ] 2.1 HMAC-SHA256 on `CryptEncode`, signed GET/POST with recv window; check against Bybit's documented example
- [ ] 2.2 Snapshot: wallet balance, positions, open orders, tickers, instruments (with "Crypto/Perpetuals" folder), candles, closed PnL history
- [ ] 2.3 Commands: create (qty, TP/SL, orderLinkId), trading-stop, reduce-only close and part-close, cancel, set-leverage; run-once list; EA-side limits and daily loss check
- [ ] 2.4 Clear messages for Bybit errors (key refused, IP, region, insufficient balance, qty step)

## 3. Page

- [ ] 3.1 Account switch (MT5 / Bybit) in the terminal header; Bybit link steps and EA download
- [ ] 3.2 Ticket: size in coins, leverage, value check; percent display for Bybit results and distances
- [ ] 3.3 Liquidation line; position boxes and history in percent for Bybit
- [ ] 3.4 Pretend Bybit in the preview (`?venue=bybit`); Playwright at 360/768/1440

## 4. Docs and owner

- [ ] 4.1 `docs/bybit.md`: making a trade-only, IP-locked key; WebRequest URL; what J sees and never sees
- [ ] 4.2 Owner: create the key, compile and attach J_Bybit, test with the smallest size; report any compile error
- [ ] 4.3 Publish the web app on the owner's word
