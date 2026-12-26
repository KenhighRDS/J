# Spec Delta

## Purpose

Let a member have a strategy's signals traded on their own MT5 through J_Terminal, with their own risk and limits.
The first strategy offered is Gold Breakout, whose trades keep their own stop, target and trailing stop inside MT5.

## ADDED Requirements

### Requirement: Who can turn it on

Auto trading of a strategy SHALL be possible only when all of these hold:
- an admin has allowed auto trading for that member;
- the member has that strategy's channel;
- the member has the Terminal switch and an MT5 linked through J_Terminal;
- the member has turned on "Auto-trade <strategy>" themselves.

It SHALL be off by default. Losing any of these SHALL stop new auto trades at once.

#### Scenario: Not allowed
- **WHEN** a member has Gold Breakout signals but an admin has not allowed auto trading for them
- **THEN** the Terminal settings show the auto-trade switch as unavailable, with the reason, and no order is ever queued for them

#### Scenario: Channel removed
- **WHEN** an admin switches Gold Breakout off for a member who had auto trading on
- **THEN** no new Gold Breakout order is queued for that member, and their open trades keep their stop, target and trailing stop

### Requirement: Size from the member's risk

A member SHALL choose a risk per trade between 0.25% and 2% of equity; the default is 0.5%. The lot SHALL be computed as follows:
- from the equity the member's MT5 last reported, that risk and the stop distance;
- rounded down to the broker's lot step;
- never above the member's "Largest order".

When even the smallest lot would risk more than twice the chosen %, the trade SHALL be skipped and the member told why.

#### Scenario: Normal size
- **WHEN** equity is 5,000, risk is 1%, and the stop is 18.00 away on XAUUSD with 100 oz per lot
- **THEN** the order is 0.02 lots (50 ÷ 1,800 = 0.027, rounded down to the 0.01 step)

#### Scenario: Too small
- **WHEN** equity is 1,000 and risk is 0.5%, while the smallest lot would lose 18 at the stop
- **THEN** no order is sent and the member's Activity says "Skipped: account too small for 0.5% risk on this trade"

### Requirement: Same checks as a manual order

An auto trade SHALL pass every check a manual order from J passes:
- MT5 online;
- trading from J switched on;
- lot within the broker's limits and the member's largest order;
- under the most-open-trades limit;
- daily loss limit not reached.

A failed check SHALL skip the trade and name the reason.

#### Scenario: MT5 offline
- **WHEN** the member's MT5 does not pick up the order in time
- **THEN** the order is cancelled as any J order is, and Activity says nothing reached the broker

### Requirement: Fresh signals only, once each

An auto trade SHALL be queued only when the signal is at most 60 seconds old, and opened only when the member's current price is within 0.1% of the signal's entry. A member SHALL get at most one auto trade per signal. A skipped trade SHALL never be retried later at a worse price.

#### Scenario: Price moved
- **WHEN** a member's MT5 quotes XAUUSD 0.3% away from the signal's entry
- **THEN** no order is sent and Activity says "Skipped: price moved 0.3% since the signal"

#### Scenario: Duplicate delivery
- **WHEN** the same signal is received twice
- **THEN** only one order exists for each member

### Requirement: The trade manages itself in MT5

An auto trade SHALL be opened at market with the strategy's stop and target, measured from the member's own fill price (Gold Breakout: 0.5% and 1% of the fill). It SHALL carry the strategy's trailing rule (Gold Breakout: starts at +0.5%, follows 0.1% behind, only tightens). J_Terminal SHALL run that trailing inside MT5, so it keeps working when the browser is closed and while J cannot be reached.

#### Scenario: Trailing on the member's account
- **WHEN** a member's auto buy filled at 3601.20 and the bid reaches 3619.21
- **THEN** J_Terminal moves its stop to 3615.61 (best bid − 0.1% of 3601.20), whatever the house trade's stop is

### Requirement: Auto trades stay independent

The terminal's general trailing stop SHALL never move an auto trade. After opening, an auto trade SHALL follow its own rules and SHALL NOT copy later moves or the close of the house trade. The member SHALL still be able to change or close it by hand.

#### Scenario: General trailing switched on
- **WHEN** the member's general trailing stop covers all trades
- **THEN** it still leaves Gold Breakout auto trades alone

#### Scenario: Turning auto trading off
- **WHEN** a member turns auto trading off with a trade open
- **THEN** no new trades are opened, and the open trade keeps its stop, target and trailing stop

### Requirement: What the member sees

Each auto trade and each skip SHALL appear in the member's Terminal Activity, naming the strategy, together with:
- for an auto trade: the lot, the fill and the stop and target in pips;
- for a skip: the reason.

Open auto trades SHALL be labelled with the strategy name (for example "Gold Breakout, auto") in positions and history. The member SHALL get one notification when an auto trade opens and one when it is skipped. Every display SHALL use pips, never money.

#### Scenario: Opened
- **WHEN** an auto trade fills
- **THEN** a notification "Gold Breakout BUY auto-traded: 0.02 lots at 3601.20, stop −180 pips, target +360 pips" arrives, and the position shows "Gold Breakout, auto"
