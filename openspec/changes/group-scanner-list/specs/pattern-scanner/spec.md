## ADDED Requirements

### Requirement: Results grouped by symbol

The scanner list SHALL show each symbol once with its shapes under it, symbols ordered by their most recent event
(a breakout or a shape becoming known), newest first, and shapes within a symbol likewise.

#### Scenario: Three shapes on one market
- **WHEN** a scan finds three shapes on USDJPY
- **THEN** "USDJPY" appears once, with three shapes under it

### Requirement: One row for one breakout

Shapes of one symbol that broke out on the same candle in the same direction SHALL share one row naming each shape,
and each name SHALL open its own shape on the chart.

#### Scenario: Same move seen two ways
- **WHEN** an inverse head and shoulders and an ascending triangle on USDJPY both broke up on the same candle
- **THEN** one row reads "Inverse head and shoulders + Ascending triangle", "Broke up"

### Requirement: Filter by state

The list SHALL offer All, Forming and Broke out, each with the number of shapes it holds, and SHALL show only the
shapes of the chosen state.

#### Scenario: Only what is still setting up
- **WHEN** the member picks Forming
- **THEN** only forming shapes are listed, still grouped by symbol
