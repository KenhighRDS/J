# Tasks

## 1. Strategy channels in the database

- [x] 1.1 New migration:
  - add `ea_sources.channel_key` (nullable, references `signal_channels`) and `signals.channel_key`;
  - backfill `signals.channel_key` from `channel_for_symbol(base_symbol)`;
  - add a `tag` column to `signal_channels`;
  - insert `gold_breakout` ("Gold Breakout", kind forex, empty symbols, off by default) and relabel `gold` to "Gold Retrace".
  
  Verify: the DB test (`bash supabase/tests/run.sh` through `su postgres`) passes, and the new assertions check that the `gold` key, switches and signals are unchanged.
- [x] 1.2 Change `signal_create_receipts` to use the source's channel when set, else the symbol's channel; store it on the signal.
  
  Verify with assertions:
  - a tied source reaches only Gold Breakout members;
  - an untied XAUUSD source reaches Gold Retrace members as before;
  - test signals still reach admins only.
- [x] 1.3 Add an admin function to tie or untie a source to a channel (refuses an unknown channel). Verify: assertions cover tie, untie, unknown channel and a non-admin refused.

## 2. Strategy names everywhere a member looks

- [x] 2.1 `_shared/signals.ts` / `_shared/dispatch.ts`: notification titles use the channel label for every gold signal (new, triggered, trail SL, partial, close, cancel, result). Verify: Deno unit test of the title builder for Gold Breakout and Gold Retrace.
- [x] 2.2 `SignalCard`: strategy name and colour tag (contrast checked on both themes), symbol still shown. Verify: component test, plus Playwright screenshots at 360/768/1440 in preview with one card of each.
- [x] 2.3 A channel filter on the signals list, remembered on the device, and results counted per channel in pips. Verify: unit tests for the grouping, plus a preview screenshot of results showing two gold lines.
- [x] 2.4 Admin EA sources screen: choose a source's channel. Verify: preview screenshot, and a test that the call is made with the chosen key.
- [x] 2.5 One-time note on the Gold Retrace channel explaining the new name. Verify: shown once per device in preview, then gone.

## 3. Gold Breakout EA

- [x] 3.1 Write `ea/source/J_GoldBreakout.mq5`:
  - the channel of 175 closed H1 bars;
  - buy and sell stops refreshed each H1 bar, removed before breaks and replaced only inside the channel;
  - opposite order removed on fill, one trade at a time;
  - stop 0.5% and target 1% from the fill;
  - trailing from +0.5% at 0.1%, every M1 bar, tighten-only;
  - risk % sizing with the too-small-account refusal;
  - J bridge embedded via `ea/embed_bridge.py` with `J_SetUpdatePolicy(60)` and pending-as-market.
  
  Verify: `python3 ea/embed_bridge.py` leaves the bridge block identical to `J_Signal.mqh`, and an owner compile is listed in 6.1.
- [x] 3.2 Tester-mode CSV of closed trades, plus `tjr/jstack/parity.py` comparing it with the jstack `donchian` run on the same months (count, entry match by hour and side, profit factor). Verify: pytest for parity.py on a hand-made CSV with a known result.
- [x] 3.3 Card trailing note in pips (start and distance from the entry and pip size) for Gold Breakout signals. Verify: unit test (3600.00, pip 0.1 → +180 / 36 pips), plus a preview screenshot.
- [x] 3.4 Write `docs/gold-breakout.md` (rules, backtest summary labelled backtest, flat 2019–2024, minimum account for each risk %, parity result placeholder) and update the `ea/README.md` entry. Verify: the docs list every input and its default as in the EA.

## 4. Auto trading in the database

- [x] 4.1 Migration:
  - `autotrade` switch kind and row;
  - `strategy_autotrade` table (RLS closed) with member get/set functions, risk 0.25–2% (default 0.5%);
  - a global auto-trade pause setting, paused by default;
  - `autotrade` added to `NOT_FOREX` in the app.
  
  Verify: assertions for allowed / not allowed, the risk bounds, and a member who can't read another member's row.
- [x] 4.2 `autotrade_queue(signal_id)` (service role only): eligible members (pause off, allowance, channel, opt-in, mt5 link online, trading on, EA version, not already queued) each get one `auto` command with broker symbol, risk, entry, time, drift, stop/target fractions, trail rule and label. Unique per (signal, member).
  
  Verify with assertions:
  - each failing condition queues nothing;
  - a duplicate call queues nothing new;
  - the command line format.
- [x] 4.3 `_shared/signals.ts` calls `autotrade_queue` after a tied-source open is stored; the answer of `terminal_sync` carries `auto` commands only to new EA versions. Verify: Deno test with a stub client, plus a DB assertion on the version gate.
- [x] 4.4 Notice rows for filled or skipped auto commands (trigger on the order result), sent by `terminal-alerts` and listed in Activity. Verify: assertion that one notice is written per result, plus a Deno test of the push text.

## 5. Auto trading in J_Terminal and the Terminal page

- [x] 5.1 `ea/J_Terminal.mq5`, new version:
  - parse `auto`;
  - size from equity, tick value and lot step;
  - refuse on too small, drift, age or existing limits, with reasons;
  - market order with stop and target from the fill;
  - per-ticket trailing rule saved in a file and run each M1 bar and on start;
  - the general trailing skips such tickets.
  
  Verify: owner compile in 6.1; the logic is mirrored in `src/lib/terminal/autotrade.ts`, whose tests cover sizing, too small, drift and the trailing steps from the specs' examples.
- [x] 5.2 Terminal settings: "Auto-trade Gold Breakout" switch, risk % (0.25–2), unavailable state with reason, and the minimum account for the chosen risk at today's price. Verify: preview at 360/768/1440 for allowed, not allowed and on.
- [x] 5.3 Positions and History label auto trades "Gold Breakout, auto"; Activity lists opens and skips in pips. Verify: sim (`sim.ts`) gains an auto trade and a skip, with preview screenshots and unit tests for the labels.
- [x] 5.4 Update `docs/terminal.md` (Auto trading section, Not built yet list, developers notes). Verify: the section names every check and limit from the spec.

## 6. Integration and release checks

- [ ] 6.1 Owner: compile `J_GoldBreakout.mq5` and the new `J_Terminal.mq5`; run the tester on 2024 and run `parity.py`; record the result in `docs/gold-breakout.md`. Verify: within tolerance, or the differences explained.
- [ ] 6.2 All gates green: `npm test`, `npm run lint`, `npx tsc -b`, `npm run build`, DB tests, `pytest` in `tjr`, and `openspec validate add-gold-donchian --strict`.
- [ ] 6.3 Demo week:
  - EA on a demo house account, source tied to Gold Breakout, channel on for admins only;
  - one admin demo MT5 with auto trading on.
  
  Verify: every signal shows the right name and the trailing note, auto trades open sized right, trail in MT5 with the browser closed, and skips are reported.
- [ ] 6.4 Apply the migration to production (Supabase changes pre-approved). Publish the web app only on the owner's word. Verify: the live bundle contains the Gold Breakout strings, and the global auto-trade pause is still on until the owner lifts it.

## Workflow follow-up

- Switching Gold Breakout on for members, allowing auto trading for chosen members and lifting the global pause are the owner's decisions after the demo week.
- Archive the change with `/opsx:archive` once 6.x is done.
