## ADDED Requirements

### Requirement: Link Bybit through the owner's PC
A member SHALL link a Bybit account by running the J_Bybit EA in MT5 on their own PC with a connection code from J and
their Bybit API key. J SHALL never receive or store the Bybit key, and SHALL link at most one Bybit account per member,
beside their MT5 link.

#### Scenario: Linking
- **WHEN** the owner makes a Bybit connection code, attaches J_Bybit with the code and a trade-only API key, and allows
  `https://api.bybit.com` for WebRequest
- **THEN** the terminal's account switch shows "Bybit online" with the USDT balance as a percentage-only display and
  lists Bybit's USDT perpetuals in the symbol picker

#### Scenario: Key refused
- **WHEN** Bybit refuses the key (wrong IP, expired, no trade permission)
- **THEN** the terminal shows Bybit's reason and sends no orders

### Requirement: Trade USDT perpetuals from the terminal
The terminal SHALL open, change, part-close and close Bybit USDT perpetual positions and pending orders, with size in
coins on the contract's step, leverage per symbol, stop and target, through the same confirm step, limits and statuses
as MT5 orders. Each order SHALL run at most once.

#### Scenario: Market buy with stop and target
- **WHEN** the owner buys 0.01 BTCUSDT at market with a stop and a target and confirms
- **THEN** the order shows Waiting, Sent and Filled, the position appears with a long position box and a liquidation
  line, and Bybit holds the stop and target on the position

#### Scenario: Above the limit
- **WHEN** an order's value in USDT is above the link's largest-order limit
- **THEN** J refuses it before it reaches the EA, and the EA would refuse it too

### Requirement: No money on screen for Bybit
The terminal SHALL show Bybit results and distances as a percentage move from the entry and SHALL NOT show amounts of
money, except the daily loss limit typed in Settings.

#### Scenario: Open trade result
- **WHEN** a long BTCUSDT position is 1.5% above its entry
- **THEN** its row, its entry tag and its position box read +1.50%, with no USDT amount
