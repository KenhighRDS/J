# Spec Delta

## Purpose

Decide which channel a signal belongs to when several strategies trade the same symbol, and keep those strategies
apart everywhere a member sees a signal, so two gold strategies are never mistaken for one another.

## ADDED Requirements

### Requirement: A strategy can own a channel

An admin SHALL be able to tie an EA source to one channel. Signals from a tied source SHALL go to that channel only. Signals from an untied source SHALL keep going to the channel of their symbol, as today. A test signal SHALL keep reaching admins only, whatever the source's channel.

#### Scenario: Tied source
- **WHEN** an EA source tied to the Gold Breakout channel sends an XAUUSD signal
- **THEN** only members who have the Gold Breakout channel get it, and members who only have Gold Retrace do not

#### Scenario: Untied source
- **WHEN** the XAU Retrace EA source (not tied to a channel) sends an XAUUSD signal
- **THEN** it goes to the channel of XAUUSD (Gold Retrace), exactly as before this change

#### Scenario: Tying a source to an unknown channel
- **WHEN** an admin ties a source to a channel that does not exist
- **THEN** the change is refused with a message and the source keeps its previous channel

### Requirement: Gold Breakout and Gold Retrace channels

There SHALL be a Gold Breakout channel that is off by default. A member SHALL get it only when an admin switches it on for them, following the existing rules for switches and access that runs out. The existing gold channel SHALL be shown as "Gold Retrace". Its key, every member's switch on it, and its past signals and results SHALL stay unchanged.

#### Scenario: New channel is off
- **WHEN** the change is deployed
- **THEN** no member has Gold Breakout until an admin switches it on, and admins have it unless they switch it off for themselves

#### Scenario: Rename keeps everything
- **WHEN** a member had the gold channel on before the change
- **THEN** they have Gold Retrace on after it, with the same history and results

### Requirement: The strategy is named wherever a signal appears

Every place a member sees a signal SHALL name its strategy (channel label), not only its symbol. That covers the signal card, the notification titles (new signal, triggered, trail stop, partial, close, cancel, result), the results list and the per-strategy results line.

Two strategies on the same symbol SHALL also carry distinct colour tags. The tags SHALL meet contrast requirements and SHALL be readable without the colour, because the name is written out.

#### Scenario: Card
- **WHEN** a member has both gold channels and one signal of each is open
- **THEN** one card reads "Gold Breakout" and the other "Gold Retrace", each with its own tag, and both still show XAUUSD as the symbol to trade

#### Scenario: Notification
- **WHEN** a Gold Breakout trade's stop is trailed
- **THEN** the notification title names Gold Breakout (for example "Gold Breakout BUY: trail SL to 3612.40"), never only "XAUUSD"

#### Scenario: Results
- **WHEN** a member opens results
- **THEN** Gold Breakout and Gold Retrace are counted on separate lines in pips, never added together into one gold figure

### Requirement: Members can filter by strategy

A member who has more than one channel SHALL be able to show the signals of a single channel. The filter SHALL be kept between visits on the same device.

#### Scenario: Filter
- **WHEN** a member chooses Gold Breakout in the filter
- **THEN** only Gold Breakout signals are listed until they choose another filter or All
