## ADDED Requirements

### Requirement: The broker's whole symbol list, in MT5's folders
J SHALL list every symbol the linked MT5's broker offers, without the earlier 2000-name cap, each with its MT5 folder,
and the symbol picker SHALL let the member narrow the list by top folder and find symbols by name or folder.

#### Scenario: Crypto past the first 2000 symbols
- **WHEN** an EA 1.13 reports 2500 stock symbols followed by BTCUSD in the "Crypto" folder
- **THEN** J keeps all 2502 names with their folders, and the picker's "Crypto" chip lists BTCUSD

#### Scenario: Older EA
- **WHEN** an EA 1.12 reports names without folders
- **THEN** the picker lists the names ungrouped and says to download the EA again to sort them into MT5's folders

### Requirement: Position boxes for open trades
The chart SHALL draw every open trade of its symbol as a long or short position box: a green zone from the entry to the
target, a red zone from the entry to the stop, the run so far shaded darker, and tags with the target, the stop, the
result in pips and the reward-to-risk ratio. It SHALL show no money.

#### Scenario: A trade opens
- **WHEN** a buy opens on XAUUSD with a stop and a target, from J, by hand in MT5 or by another EA
- **THEN** the XAUUSD chart shows a long position box from the candle it opened on, without any action from the member

#### Scenario: Moving the stop
- **WHEN** the member drags the trade's stop line
- **THEN** the red zone and its tag follow the line while it moves
