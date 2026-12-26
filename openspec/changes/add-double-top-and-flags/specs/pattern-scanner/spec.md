## ADDED Requirements

### Requirement: Double top and double bottom

The scanner SHALL list a double top when two swing highs are within 0.75 ATR of each other, at least 4 swing spans
apart and at most 40, with the lowest swing low between them at least 2 ATR below the lower top, no high between them
above the higher top, and price having risen into the first top by at least the shape's height. A double bottom is
the same shape upside down.

#### Scenario: Listed when the second top is known
- **WHEN** gold makes a high at 2,450, falls 3 ATR, and makes a second high at 2,449 that is confirmed as a swing
- **THEN** the scanner lists a forming double top with points top, valley, top

### Requirement: Double top life

A double top SHALL confirm on the first close more than 0.1 ATR below its valley line, SHALL be dropped on a close above
its higher top by more than 0.1 ATR before confirming, and SHALL age out like the other shapes. A double bottom mirrors
this.

#### Scenario: Confirmed
- **WHEN** a candle closes below the valley line of a forming double top
- **THEN** the shape is "broke down" and the chart shows a breakout arrow on that candle

#### Scenario: Dropped
- **WHEN** price closes above the higher top before breaking the valley
- **THEN** the shape is no longer listed

### Requirement: Bull flag and bear flag

The scanner SHALL list a bull flag when a pole rises at least 4 ATR within at most 4 swing spans, and is followed by at
least two swing highs and two swing lows forming a channel whose sides both slope down or are flat, whose width at its
end is within half to twice its width at its start, which gives back at most half the pole, and which no close has left.
A bear flag is the same shape upside down.

#### Scenario: Listed
- **WHEN** EURUSD rises 5 ATR in 12 candles and then drifts down in a narrow channel touching each side twice
- **THEN** the scanner lists a forming bull flag with the pole and both channel sides drawn

### Requirement: Flag life

A flag SHALL confirm on the first close more than 0.1 ATR beyond the channel side in the pole's direction. It SHALL be
dropped on a close beyond the other side, or when its channel has lasted longer than 6 swing spans without confirming.

#### Scenario: Continuation
- **WHEN** a bull flag's candle closes above the upper side
- **THEN** it is "broke up" with an arrow on that candle

#### Scenario: Failed flag
- **WHEN** a candle closes below the lower side first
- **THEN** the flag is no longer listed

### Requirement: New shapes behave like the others

The new shapes SHALL use only closed candles and swings already known, SHALL not change once listed, SHALL never be
listed again rebuilt over their own breakout, SHALL store which side each point is on, SHALL show on smaller timeframes,
and SHALL appear in the scanner, in shared pictures and in pattern alerts under their names.

#### Scenario: No repainting
- **WHEN** the scan is repeated on more candles
- **THEN** a double top or flag listed earlier has the same points and lines, or is gone
