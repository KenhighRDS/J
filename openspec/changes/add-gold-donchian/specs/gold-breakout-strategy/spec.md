# Spec Delta

## Purpose

Define the Gold Breakout strategy as the EA trades it, so the signals members get and the trades auto trading opens
follow the same rules that were backtested in `tjr/jstack` (the `donchian` strategy at the video's settings).

## ADDED Requirements

### Requirement: Entry levels

On XAUUSD H1, the channel SHALL be the highest high and the lowest low (bid prices) of the 175 closed bars before the current bar.
- **Buy:** when the ask reaches the channel high.
- **Sell:** when the bid reaches the channel low.
- **Gaps:** if a bar opens already beyond a level, that level SHALL NOT be traded in that bar.

All levels SHALL be recalculated when each new H1 bar opens.

#### Scenario: Break up
- **WHEN** no trade is open and the ask rises to the highest high of the previous 175 closed H1 bars
- **THEN** the EA buys at that level, or at the next price it can get

#### Scenario: Gap through a level
- **WHEN** a bar opens above the channel high, for example after the weekend
- **THEN** no buy is taken in that bar

### Requirement: One trade at a time

At most one Gold Breakout trade SHALL be open. While one is open, no new entry SHALL be taken. After it closes, the next entry SHALL be possible from the next H1 bar. When one side fills, the opposite entry SHALL be removed.

#### Scenario: Opposite side
- **WHEN** a buy has filled
- **THEN** no sell can open until the buy is closed and a new H1 bar has started

### Requirement: Stop and target

Every trade SHALL get a stop 0.5% of the entry price against it and a target 1% of the entry price in its favour, both set as soon as it fills.

#### Scenario: Levels from the fill
- **WHEN** a buy fills at 3600.00
- **THEN** its stop is 3582.00 and its target 3636.00

### Requirement: Trailing stop

**When it starts:** once the best price since entry (bid for a buy, ask for a sell) is 0.5% of the entry price in the trade's favour.

**How it follows:** from then, the stop SHALL follow 0.1% of the entry price behind that best price. It SHALL only ever tighten, never widen. It SHALL be updated at least once a minute.

It SHALL run inside MT5, so it does not depend on J being reachable.

#### Scenario: Trailing starts
- **WHEN** a buy at 3600.00 reaches a best bid of 3618.00 (+0.5%)
- **THEN** the stop moves to 3614.40 (3618.00 − 3.60), and later moves only upward with the best bid

#### Scenario: Price comes back
- **WHEN** after trailing started the price falls back
- **THEN** the stop stays where it was and the trade closes there if reached

### Requirement: Size on the house account

The EA SHALL size each trade from an input risk per trade in % of equity and the stop distance, rounded down to the broker's lot step. It SHALL NOT trade when the smallest lot would risk more than twice the chosen %, and it SHALL say so in the Experts log.

#### Scenario: Account too small
- **WHEN** equity is 1,000, risk is 0.5% (5) and the smallest lot would lose 18 at the stop (more than twice 5)
- **THEN** no order is placed and the log says the account is too small for this risk

### Requirement: What J receives

The EA SHALL send each trade to J under its own EA source:
- one market signal at the fill, with stop and target;
- each stop move, at most once a minute;
- the close.

It SHALL NOT send its waiting entry orders as signals.

#### Scenario: Waiting orders stay private
- **WHEN** the EA has a buy stop and a sell stop waiting at the channel
- **THEN** members receive nothing until one of them fills

### Requirement: Members see the trailing rule

A Gold Breakout signal card SHALL state the trailing rule in pips for that trade: from how many pips in profit the stop starts to follow, and how many pips behind it follows. Each reported stop move SHALL reach members as a quiet (non-ringing) update naming the strategy and the new stop price. Displays SHALL use pips, never money.

#### Scenario: Card
- **WHEN** a Gold Breakout buy opens at 3600.00 (pip 0.1)
- **THEN** the card says the stop starts to follow at +180 pips and follows 36 pips behind the best price

### Requirement: Same rules as the backtest

Before members get the channel, the EA's trades in the MT5 Strategy Tester on the owner's broker data SHALL be compared with `tjr/jstack`'s `donchian` run on the same months. Differences beyond the stated tolerance SHALL be explained or fixed. The tolerance: trade count within 5%, at least 90% of entries matching in hour and direction, and profit factor within 0.05.

#### Scenario: Parity check
- **WHEN** the owner runs the tester on 2024-01 to 2024-12 and exports the trades
- **THEN** the comparison script reports count, entry match rate and profit factor for both, and the result is recorded in `docs/gold-breakout.md`
