## ADDED Requirements

### Requirement: Rectangle fill apart from its line

A rectangle SHALL have a fill colour and a fill strength of its own, chosen from the toolbar of the selected rectangle:
no fill, faint, medium or strong (0%, 10%, 25%, 45%). Line and fill colours SHALL be picked from a palette of at least
ten colours that read on the dark chart, or from a custom colour. A rectangle drawn before this change SHALL look as it
did (its line colour at 8%) until its fill is changed.

#### Scenario: Change the inside only
- **WHEN** a member selects a white rectangle and picks a blue fill at medium strength
- **THEN** its inside turns blue at 25% while its outline stays white, and the chart shows it so after a reload

#### Scenario: No fill
- **WHEN** a member picks "No fill"
- **THEN** only the outline is drawn, and the candles inside show unshaded

#### Scenario: Custom colour
- **WHEN** a member picks a custom colour for a line or a fill
- **THEN** that exact colour is used and kept

### Requirement: Place a long or short position box

The drawing tools SHALL include a long position and a short position. One click or tap SHALL place a box whose entry is
the price clicked, with a target on the winning side and a stop on the other, the target twice as far as the stop,
reaching about 20 candles to the right.

#### Scenario: Plan a long
- **WHEN** a member picks the long tool and clicks at 2,400.00 on XAUUSD
- **THEN** a box appears with its entry at 2,400.00, a green target zone above and a red stop zone below

### Requirement: What a position box shows

A position box SHALL show its target and its stop as distances from the entry in pips (percent of the entry on Bybit),
and its reward to risk.

#### Scenario: Labels
- **WHEN** a long box has its stop 60 pips and its target 120 pips from the entry
- **THEN** it reads "Target +120.0 pips", "Stop −60.0 pips" and "R:R 2.00"

### Requirement: Shape a position box

Dragging the target edge, the stop edge or the right edge SHALL move that one; dragging the box SHALL move it whole. The
stop SHALL stay on the losing side of the entry and the target on the winning side.

#### Scenario: Move the stop
- **WHEN** the member drags the stop edge of a long box down
- **THEN** the stop distance grows, reward to risk falls, and the stop cannot be dragged above the entry

### Requirement: A position box is a drawing only

A position box SHALL be kept with the symbol's other drawings, show on every timeframe of that symbol, and SHALL NOT
send or change any order.

#### Scenario: Other timeframes
- **WHEN** the member switches the chart from H1 to M15 and back
- **THEN** the box is on both, at the same prices and times

#### Scenario: Nothing is sent
- **WHEN** a position box is placed, moved or deleted
- **THEN** no order or command goes to MT5 or Bybit

### Requirement: A found pattern stays on smaller timeframes

A pattern shown from the scanner SHALL stay on the charts of its symbol whose timeframe is the one it was found on or
smaller, until it is closed. On a larger timeframe it SHALL NOT be shown.

#### Scenario: From H4 to M15
- **WHEN** a member opens a head and shoulders found on H4 and switches that chart to M15
- **THEN** the outline, the neckline and the shoulder and head marks stay on the chart

#### Scenario: Larger timeframe
- **WHEN** the member switches the chart from H4 to D1
- **THEN** the pattern is not shown, and it shows again on H4 or below until it is closed

### Requirement: A pattern placed on smaller candles

On a smaller timeframe each swing point SHALL sit at the high (or low) of the candle that made it within the larger
candle, and the pattern's dashed lines SHALL keep the slope they have per candle of the timeframe it was found on
(counted in smaller candles, so closed markets do not bend them), running on to the newest candle.

#### Scenario: Marks on the right candle
- **WHEN** an H4 swing high is shown on M15
- **THEN** its mark sits on the M15 candle with the highest high inside that H4 candle

### Requirement: Enough candles for the pattern

A chart showing a pattern on a smaller timeframe SHALL load enough candles to reach the pattern's first point, up to
1,500 candles. When even that does not reach, the part within the loaded candles SHALL be drawn.

#### Scenario: Too old for the smaller timeframe
- **WHEN** the pattern starts further back than 1,500 candles of the smaller timeframe
- **THEN** the part inside the loaded candles is drawn and the neckline still runs to the newest candle
