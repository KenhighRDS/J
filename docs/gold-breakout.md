# Gold Breakout

The second gold strategy in J. Members see it as **Gold Breakout** (teal tag), separate from **Gold Retrace** (amber tag, the XAU Retrace EA, formerly called "Gold"). It runs as `ea/source/J_GoldBreakout.mq5` on the house MT5 account and is off for every member until an admin switches it on.

## Rules

On XAUUSD H1 (MT5 bars, bid prices):

- **Channel:** the highest high and the lowest low of the 175 closed H1 bars before the current one, worked out again when each H1 bar opens.
- **Entries:** a buy stop at the channel high (it fills when the ask reaches it) and a sell stop at the channel low (when the bid reaches it), both replaced on each new H1 bar.
- **No gap fills:** a bar that opens already beyond a level does not trade that level. Both orders are removed shortly before each daily and weekend break, and after the break they are placed again only on the side the price is still inside of.
- **One trade at a time:** when one side fills, the other order goes. After a trade closes, the next entry is possible from the next H1 bar.
- **Stop and target:** 0.5% of the fill against the trade and 1% in its favour, set as soon as it fills (example: a buy filled at 3600.00 gets a stop at 3582.00 and a target at 3636.00).
- **Trailing stop:** once the best price since entry is 0.5% of the entry ahead, the stop follows 0.1% of the entry behind that best price, checked every minute and only ever tightened (3600.00 → best 3618.00 → stop 3614.40). It runs inside MT5, so it doesn't depend on J being reachable.
- **Size:** risk per trade in % of equity, divided by the stop distance, rounded down to the lot step. If the smallest lot would risk more than twice the chosen %, the EA places no order and says so in the Experts log.

When the EA starts, or its inputs change in the middle of an hour, it places the two orders for that hour straight away if the price is inside the channel.

## Inputs

| Input | Default | What it does |
|---|---|---|
| `InpBars` | 175 | Closed H1 bars in the channel |
| `InpStopPct` | 0.5 | Stop, % of the entry |
| `InpTargetPct` | 1.0 | Target, % of the entry |
| `InpTrailStartPct` | 0.5 | Profit, % of the entry, from which the stop trails |
| `InpTrailDistPct` | 0.1 | Distance behind the best price, % of the entry |
| `InpRiskPct` | 0.5 | Risk per trade, % of equity |
| `InpBreakLeadSec` | 120 | Seconds before a daily or weekend break at which the entry orders are removed |
| `InpMagic` | 26122601 | Magic number (one per EA on the account) |
| `InpEAName` | Gold Breakout | Name in J and in order comments |
| `InpJKey` | (empty) | The key of its EA source in J (empty = J off) |
| `InpJShots` | true | Chart images to J at open and close |
| `InpJTestButton` | true | The J test button on the chart |
| `InpTesterCsv` | true | In the Strategy Tester, write closed trades to `J_GoldBreakout_trades.csv` (common files folder) |

## What J receives

Each fill arrives as one market signal of its EA source, with the stop and target. Stop moves (the trailing stop) arrive at most once a minute and reach members as a quiet "Gold Breakout BUY: trail SL to …" update. The close arrives with the result in pips. The waiting stop orders are never sent. The signal card states the trailing rule for that trade in pips (at 3600.00 with a pip of 0.1: from +180 pips, 36 pips behind).

## Backtest (not a live result)

Dukascopy minute bid and ask prices, January 2016 to September 2026, every trade settled minute by minute, with spread, commission and slippage on stop fills. Results are in R (one R is the risk of one trade).

| | Trades | Win rate | Profit factor | Total R | Worst drawdown |
|---|---|---|---|---|---|
| 2016 to 2021 | 774 | 53.6% | 1.15 | +55.6 R | 29.8 R |
| 2022 on | 792 | 54.4% | 1.18 | +66.6 R | 27.9 R |
| All | 1,566 | 54.0% | 1.17 | +122.2 R | 45.7 R |

R per year: 2016 +21.7, 2017 +22.3, 2018 +14.3, 2019 +6.3, 2020 −5.8, 2021 −3.2, 2022 −7.0, 2023 +6.0, 2024 +0.3, 2025 +35.5, 2026 (to September) +31.9.

What to expect from that history:

- **Long flat stretches.** 2019 to 2024 was roughly flat (−3.4 R over six years). Most of the gain came in the trending years. Members should be told this before they switch it on.
- **About 2.8 trades a week** (median 2). 14% of weeks have no trade and 17% have five or more. The median trade lasts about 3.5 hours.
- **Drawdowns.** At 0.5% risk per trade, the worst drawdown was about 21% of the account. At 1%, about 38%. $1,000 from 2016 became about $1,870 at 0.5% and about $3,360 at 1% (compounded, before any withdrawal).

## Smallest account for each risk %

With 0.01 lot as the smallest size on a 100-ounce contract, one 0.01 lot loses about 0.5% of the gold price at the stop: about $18 at a price of 3600. The account needed for that to match the chosen risk, and the smallest account the EA still trades (where 0.01 lot risks up to twice the chosen %):

| Risk per trade | Matches exactly from | EA still trades from |
|---|---|---|
| 0.25% | $7,200 | $3,600 |
| 0.5% | $3,600 | $1,800 |
| 1% | $1,800 | $900 |
| 2% | $900 | $450 |

These scale with the price: at 4000 every figure is about 11% higher.

## Parity with the backtest

Before members get the channel, the EA's trades in the MT5 Strategy Tester on the house broker's data are compared with `tjr/jstack`'s `donchian` on the same months:

1. Run the EA in the Strategy Tester on XAUUSD, "Every tick based on real ticks", 2024-01-01 to 2024-12-31, `InpTesterCsv` on.
2. Copy `J_GoldBreakout_trades.csv` from the common files folder (`%APPDATA%\MetaQuotes\Terminal\Common\Files`).
3. From `tjr/`: `python -m jstack.parity path/to/J_GoldBreakout_trades.csv`

Tolerance: trade count within 5%, at least 90% of entries matching in hour and side, profit factor within 0.05. The script reads the broker's clock as UTC+2 (UTC+3 while New York is on summer time).

**Result:** not run yet. The owner compiles the EA, runs the tester and records the result here.

## Rollout

1. Owner: compile `J_GoldBreakout.mq5`, run the tester and the parity check above.
2. J → Admin → EA sources: add "Gold Breakout EA", copy its key, set **Sends to: Gold Breakout**.
3. Attach the EA to an XAUUSD H1 chart on the demo account with the key; one demo week with admins only.
4. Then switch Gold Breakout on for members, one by one, in Admin → Users.
