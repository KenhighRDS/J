# Design

## Context

- **Channels are per symbol.** A signal's channel is worked out from its base symbol (`channel_for_symbol`) when receipts are created (`signal_create_receipts`). XAUUSD and GOLD map to the `gold` channel. So today any second gold EA would land in the same channel as the XAU Retrace EA.
- **EA sources** (`ea_sources`) authenticate `ingest-signal`. `_shared/signals.ts` turns bridge events into signals and follow-ups, and `_shared/dispatch.ts` sends the pushes. Notification titles are built from `base_symbol`. Trailing moves already go out as a quiet "Trail SL" follow-up.
- **The J bridge** (`ea/J_Signal.mqh`, embedded by `ea/embed_bridge.py`) merges SL/TP moves to one every `J_updateEverySec`, which defaults to 300 s. An EA can change that with `J_SetUpdatePolicy`. With `J_pendingAsMarket`, waiting stop orders are not sent, and their fill becomes one market signal.
- **J_Terminal** collects commands in its `terminal_sync` answer (`c|id|kind|symbol|side|order_type|volume|price|sl|tp|ticket|ttl`).
  - It runs the checks on largest order, open trades and daily loss itself, and tags its trades `J:<id>` with magic 770077.
  - Its general ATR trailing (`trail_scope` manual/all) covers trades opened from J.
  - Nothing in J today places trades for a member automatically; "KNTrade" is listed as not built.
- **Member switches** (`signal_channels` / `user_channels`, with access that runs out) already gate the Terminal and every channel.
- **The rules** to reproduce are `tjr/jstack/sim.py::donchian` with n=175, sl=0.5%, tp=1%, trail 0.5%/0.1%, run as one trade at a time on hour bars and settled on minutes.

## Goals / Non-Goals

**Goals:**
- The EA trades exactly the backtested rules, and a parity check proves it.
- A strategy, not a symbol, decides who gets a signal when the strategy has its own channel.
- Auto trades are sized and checked with the member's live MT5 data, and keep trailing with J or the browser gone.
- Nothing changes for JARVIS, the XAU Retrace EA or members who never opt in.

**Non-Goals:**
- A general "copy any EA" feature.
- Auto trading for Bybit.
- Mirroring the house trade's later moves or closes onto members' trades.
- Server-side strategy computation.

## Decisions

1. **Strategy as an MT5 EA on the house account (not computed in J).**
   - **Why:** it matches how JARVIS and the XAU EA work, uses the broker's own gold prices and spreads, runs in the MT5 Strategy Tester for the parity check, and keeps the trailing stop inside MT5.
   - **Alternative rejected:** computing the channel in a Supabase worker from a price feed. That needs a reliable live gold feed J doesn't have, and it couldn't be checked in the tester.

2. **The EA uses stop orders.** `J_GoldBreakout.mq5` keeps a buy stop and a sell stop at the channel and refreshes them on each new H1 bar.
   - It removes both before the daily and weekend breaks. At the first tick after a break, it places them again only if the price is inside the channel. That reproduces the backtest's "no entry on a gap through the level".
   - It removes the opposite order on a fill, and it trails on every new M1 bar. The backtest settles the trail minute by minute, so the minute step matches it.
   - It calls `J_SetUpdatePolicy(60)` and keeps `J_pendingAsMarket`.
   - **In tester mode** it writes its closed trades to a CSV in the common files folder for the parity script (`tjr/jstack/parity.py`), which runs jstack on the same months and prints the comparison from the spec.

3. **Routing: `ea_sources.channel_key` (nullable) plus `signals.channel_key` (set when the signal is created).**
   - The receipt function uses the source's channel when it is set, and otherwise the symbol's channel (today's behaviour).
   - Storing the channel on the signal lets cards, results and filters group by strategy without working it out again.
   - Existing signals are backfilled from their symbol, so all past gold signals become Gold Retrace.
   - **Alternative rejected:** a new symbol alias such as "XAUUSD_BO". It would break lot math and broker symbols, and leak into what members type into MT5.

4. **Naming.** The `gold` channel label becomes "Gold Retrace". The new channel is `gold_breakout`, labelled "Gold Breakout", off by default.
   - Each channel gets a `tag` colour column. Gold Retrace stays amber, and Gold Breakout uses a distinct teal from the existing palette, checked for contrast on both themes.
   - Notification titles use the channel label whenever the channel's symbols are shared with another channel, or the source is tied. In practice, both gold streams always carry their name.

5. **Admin allowance is a switch.** Auto trading is allowed per member with a new switch `autotrade` in `signal_channels`, so it gets the existing admin UI, expiry options and RLS for free.
   - It has its own kind `autotrade`, added to `signal_channels_kind_check` the same way `terminal`, `copy` and `alerts` were added.
   - It goes in the app's `NOT_FOREX` list, so it never counts as a signal channel.
   - The `gold_breakout` channel is kind `forex` with an empty `symbols` list, so `channel_for_symbol` can never pick it. Only a tied source sends to it.
   - Member choices live in a new `strategy_autotrade (user_id, channel_key, enabled, risk_pct, updated_at)` table.
   - That table is closed to the app and reached only through `terminal_*`-style security-definer functions.

6. **Split checks: J checks what it knows, the EA checks the rest with live data.**
   - **J side:** when a tied-source open event is stored, `_shared/signals.ts` calls a service-only function, `autotrade_queue(signal_id)`. It selects eligible members (allowance, channel, opt-in, MT5 link on venue mt5 online, trading from J on, EA version new enough, no earlier order for this signal). For each, it inserts one command with kind `auto` into the existing terminal order queue, with the usual TTL.
   - **What the command carries:** the member's broker symbol (resolved as the terminal already maps base symbols), side, risk %, the signal's entry and time, the maximum drift (0.1%), stop and target as fractions, the trailing rule (0.005 / 0.001) and the strategy label.
   - **EA side:** J_Terminal computes the lot from its own equity, tick value and lot step. It refuses when the smallest lot would risk more than twice the chosen %, when the price drifted, or when its existing limits say no. Otherwise it opens at market, sets the stop and target from its fill and registers the trailing rule for that ticket. It answers with a result that says filled or skipped, and why.
   - **Why:** the lot and drift checks need the account's live equity and the broker's live price, which only the EA has at that moment.

7. **Per-ticket trailing in J_Terminal.**
   - **Storage:** the rule is stored per ticket in a small file in the terminal's data folder, so it survives an MT5 restart, and the trade's comment carries `J:<id>`.
   - **Running it:** the EA applies the rule on each new M1 bar and on start-up.
   - **Keeping the general trailing off it:** the general ATR trailing skips any ticket that has its own rule.
   - **Compatibility:** the command field is appended at the end, so older EAs never receive `auto` commands. J only queues them for links reporting the new version.

8. **Notifications and Activity.** Results of `auto` commands are already stored by `terminal_sync`. A trigger writes a notice row for each filled or skipped auto trade, and the existing `terminal-alerts` function sends notices as pushes. Activity reads the same rows.

## Risks / Trade-offs

- **[Strategy goes flat for years (2019–2024 in the backtest)]** → `docs/gold-breakout.md` and the channel's info sheet say so plainly. Results stay labelled backtest until live trades exist.
- **[Members' fills differ from the house fill (broker, latency)]** → Stop, target and trailing are measured from each member's own fill. The drift limit caps how late an entry can be. Members' results are their own, not the house's.
- **[Small accounts can't size gold at the chosen risk (≈ $1,800 needed for 1% at 0.01 lot)]** → The trade is skipped with a clear reason instead of oversizing. The info sheet states the minimum.
- **[Signal arrives while the member's MT5 polls slowly (3 s when the page is closed)]** → TTL and the 60 s age limit allow for it. A late or missed order is reported, never retried at a worse price.
- **[EA and backtest differ (tick vs minute trailing, broker data)]** → The parity check is a release gate with the tolerances in the spec.
- **[Renaming "Gold" confuses current members]** → A one-time in-app note on the Gold Retrace channel explains that it is the same signals under a clearer name.
- **[An auto-trading bug opens unwanted trades]** →
  - every member must opt in after an admin allows it;
  - the existing limits still apply on both sides;
  - one order per signal per member (unique key);
  - a demo-account week before any live member;
  - an admin "pause all auto trading" switch (setting) checked by `autotrade_queue`.

## Migration Plan

1. **Ship the database migration.** It adds the columns, the `gold_breakout` and `autotrade` channels, the relabel, the backfill of `signals.channel_key`, the `strategy_autotrade` table, the functions and the global pause setting (default paused). It changes nothing for current members.
2. **Ship the edge function and app changes.** These are names, tags, filter, results by strategy, admin source-channel picker and Terminal auto-trade settings.
3. **Release J_Terminal** with `auto` commands and per-ticket trailing. Members update at their own pace; old versions are never sent `auto`.
4. **The owner sets up the EA.** They compile `J_GoldBreakout.mq5`, run the tester parity check and record the result. Then they run it on a demo house account with its EA source tied to Gold Breakout, and switch the channel on for admins only for a week.
5. **Switch on members.** Signals go to chosen members first; auto trading follows after the admin lifts the global pause and allows chosen members.

**Rollback:**
- Pause the EA source (signals stop) and set the global auto-trade pause (orders stop).
- Untie the source to send its signals nowhere new.
- The columns can stay, because they are nullable or have defaults.
