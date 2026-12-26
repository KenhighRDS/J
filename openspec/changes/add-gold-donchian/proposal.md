# Proposal

## Why

The backtest in `tjr/jstack` found one strategy from the reviewed video worth adding: a gold Donchian channel breakout.
- **Results:** profit factor 1.17 on Dukascopy minute bid/ask prices from 2016 to Nov 2026, costs included. It was steady in both halves of the test (1.15 / 1.19), and 42 of 45 nearby settings were profitable.
- **What it adds:** it is unrelated to what J already sends. JARVIS is a USDJPY range breakout, and the XAU Retrace EA makes Asian-session pullback entries.

Members should be able to receive it as signals and, if they choose, have it traded for them. It must never be mistaken for the gold signals J already sends.

## What Changes

- **New strategy EA `J_GoldBreakout.mq5`.** It runs on the house MT5 and keeps a buy stop at the highest high and a sell stop at the lowest low of the last 175 closed H1 bars.
  - Stop 0.5%, target 1%, one trade at a time.
  - **Trailing stop:** once a trade is ahead by 0.5%, the stop follows 0.1% behind the best price and only ever tightens.
  - It sends its trades to J through the existing J bridge, under its own EA source.
- **Signals belong to a strategy, not only to a symbol.**
  - An EA source can be tied to a channel. Its signals then go to that channel instead of the symbol's channel.
  - A new channel, **Gold Breakout**, receives this EA's signals.
  - The existing **Gold** channel is relabelled **Gold Retrace**. Its key, members' switches and history do not change.
- **The two gold streams can't be confused.** Each signal card, notification title, trailing-stop note and results line names its strategy ("Gold Breakout" / "Gold Retrace"), and the two get distinct colour tags. The XAUUSD symbol alone never identifies a signal.
- **Members are told about the trailing stop.**
  - A Gold Breakout card shows the trailing rule in pips (when it starts, how far behind).
  - Every stop move the EA reports arrives as the quiet "Trail SL" update that already exists, sent at most once a minute for this source.
- **Auto trading of a strategy (new, opt-in per member, off by default).**
  - A member with the Terminal switch and a linked MT5 can turn on "Auto-trade Gold Breakout" and choose a risk per trade in %.
  - When a Gold Breakout signal opens, J queues one market order for that member's J_Terminal, sized from their risk and the stop distance. The order passes every existing terminal check (trading from J on, largest order, most open trades, daily loss limit) plus a freshness and price-drift check.
  - The trade carries its own stop, target and trailing rule. J_Terminal runs the trailing inside MT5, so it keeps working with the browser closed.
  - The terminal's general ATR trailing never touches these trades.
- **Rollout:** demo first. The owner confirms the EA in the MT5 Strategy Tester on their broker's gold prices against the jstack results before any member is switched on. Results stay labelled as a backtest until live results exist.

## Capabilities

### New Capabilities
- `strategy-channels`: which channel a signal belongs to when a strategy (EA source) is tied to one, and how strategies that share a symbol are named and told apart everywhere a member sees them (cards, notifications, results).
- `gold-breakout-strategy`: the Gold Breakout rules as the EA trades them (channel, entries, stop, target, trailing stop, one trade at a time), what it reports to J, and how its trailing stop is shown to members.
- `strategy-auto-trading`: a member's opt-in to have a strategy's signals traded on their own MT5 through J_Terminal. It covers sizing by risk, the checks before an order, the trade's own trailing stop, and what the member sees.

### Modified Capabilities
(none: `openspec/specs/` holds no capability yet; the existing channel and terminal behaviour these touch is described in the new specs where it changes)

## Impact

- **EA:**
  - new `ea/source/J_GoldBreakout.mq5` (J bridge embedded by `ea/embed_bridge.py`);
  - `ea/J_Terminal.mq5` (a new command field for a per-trade trailing rule; the general trailing skips such trades);
  - version bumps and `ea/README.md`.
- **Database (new migration):**
  - `ea_sources.channel_key`;
  - the receipt routing in `signal_create_receipts` (channel from the source first, then from the symbol);
  - the `gold_breakout` channel row and the `gold` label change;
  - auto-trade preferences per member and strategy;
  - an auto-trade order path that reuses the terminal's order queue and checks;
  - tests in `supabase/tests/assertions.sql`.
- **Edge functions:** `_shared/signals.ts` and `_shared/dispatch.ts` (strategy name in titles; queue auto-trade orders when a signal opens); `admin` EA-sources screen (pick the channel of a source).
- **App:**
  - `SignalCard` (strategy name and tag, trailing note in pips);
  - results by strategy;
  - Terminal settings (auto-trade switch, risk %, status);
  - admin channel and source screens;
  - tests.
- **Docs:** `docs/terminal.md`, `ea/README.md`, a new `docs/gold-breakout.md` (rules, backtest summary labelled as backtest, risks such as 2019–2024 being flat and the minimum-lot risk on small accounts).
- **Research:** `tjr/jstack` stays the reference for the rules, and a parity check compares the EA's Strategy Tester trades with it.
- **Not in scope:** ETH or other markets (ETH failed on perpetual prices), Bybit, changes to JARVIS or the XAU Retrace EA, and copying any other strategy's trades automatically.
