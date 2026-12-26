# MT5 files

- `source/XAU_RetraceEA_v3.2_NEW.mq5` — gold, v3.2 (the profitable one: Asian-session entries, see `research/`). Single file, J built in.
- `source/USDJPY_JARVIS_v11.2_J.mq5` — USDJPY opening-range breakout. Single file, J built in. The two stop orders stay in MT5 and are **not** sent; when one side breaks, J gets one market signal at the fill.
- `source/J_GoldBreakout.mq5` — **Gold Breakout**, XAUUSD H1: the high and low of the last 175 closed hours, stop 0.5%, target 1%, trailing stop from +0.5% at 0.1%. Single file, J built in. Its stop orders are not sent; each fill reaches J as one market signal, and trailing moves at most once a minute. In J, tie its EA source to the **Gold Breakout** channel (Admin → EA sources → Sends to), so it never reaches Gold Retrace members. Rules, inputs, backtest and parity check: `docs/gold-breakout.md`. Not yet compiled or run on a real MetaTrader: tester and demo first.
- `J_Signal.mqh` — the J code itself (source of truth). It is **copied into** each EA between the `J BRIDGE BEGIN/END` markers by `python3 ea/embed_bridge.py`; the EAs never include it, so nothing extra is installed in MetaTrader. Edit the .mqh, then run the script.
- `J_Tracker.mq5` — read-only tracker EA for subscribers (works with the investor password).
- `J_Terminal.mq5` — the link between one MT5 and the web terminal (`/terminal`): sends account, trades, prices and candles, places the orders sent from J, runs the trailing stop. Needs the master password login (it trades). Setup and safety: `docs/terminal.md`. Not yet compiled or run on a real MetaTrader: demo account first.
- `research/` — the gold backtest replay and its findings.

## What J gets from an EA

- Open (market, or a breakout fill), SL/TP moves (merged to one update per position every 5 minutes; breakeven at once), partial close, close.
- SL/TP of 0 means "none" and is sent as null.
- **Chart images** (input `InpJShots`, live only): about a minute after the open, a clean chart zoomed to the entry with "Nou achte la" / "Nou vann la" and the SL; after the close, the trade from entry to exit with "Nou close la" and the result in pips. Drawn on a temporary chart (no dashboard, no balance), sent to J, stored privately with the signal, and offered on the admin share card as one card with both images.

## Install

1. J → Admin → EA sources: create one source per EA and copy its key (shown once).
2. Copy the `.mq5` into `MQL5/Experts`, compile in MetaEditor.
3. Tools → Options → Expert Advisors → Allow WebRequest for `https://ismyqqqfmvvlupufcqys.supabase.co`.
4. Attach the EA, paste the key into `InpJKey`, and the Telegram bot token into its Telegram input (tokens are never stored in the code).

## Test button (works with the market closed)

Both EAs show a **J: SEND TEST SIGNAL** button in the top-right corner of the chart (input `InpJTestButton`, on by default).
One click sends a whole test trade to J without placing any order:

1. A test signal goes out at once. Only admins get it, and J marks it TEST.
2. The open chart image follows within a few seconds.
3. About a minute later (on the EA's next timer tick) the close and the close image arrive, so there is time to open
   the signal in J and swipe "I took it" first.

The test replays the last 20 bars of the chart's symbol on M15, so it needs no ticks and works at the weekend. The trade
direction follows what price did over those bars, so the test closes green. The button text reports the outcome:
`TEST SENT`, `KEY REFUSED`, `ALLOW THE J URL`, `NO CONNECTION` or `NO CHART DATA YET`; details are in the Experts tab.
The button does nothing in the Strategy Tester.
