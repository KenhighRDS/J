# Design

## Shape
```
browser (/terminal) --RPC--> Postgres <--RPC (WebRequest, 0.5 s while watched, 3 s idle)-- J_Terminal EA in MT5
```
- The EA calls one Postgres function over PostgREST, `terminal_sync(key, snapshot)`. No edge function: no cold start
  and no invocation quota. The EA authenticates with a link key; J stores only its SHA-256.
- The browser polls `terminal_state()` once a second while the tab is visible (faster while an order is pending). The
  poll is also what tells the EA somebody is watching, so the EA slows down when nobody is.
- Times are broker server time, untouched, so the chart matches MT5 bar for bar.

## Tables (all RLS, no direct access; everything through security-definer functions)
`terminal_links` (one per member), `terminal_settings`, `terminal_symbols` (specs + quote), `terminal_positions`,
`terminal_orders`, `terminal_commands`, `terminal_bars`, `terminal_bar_requests`, `terminal_events`.

## Commands
`market`, `pending`, `modify`, `close`, `cancel`. Lifecycle: `queued` -> `sent` -> `done` | `rejected`, or `expired`.
- Handed to the EA exactly once (`queued` -> `sent` in the same statement that returns it).
- Entry commands expire after 8 s if the EA has not taken them; the EA also drops one whose request took longer than
  the time left. A `sent` command with no answer for 30 s becomes `expired` with "no answer from MT5: check positions".
- The EA remembers the ids it ran and refuses a repeat. Orders carry the comment `J:<id8>`.

## Safety
- Only the link's owner can send commands to it. A member without a link reads the shared feed (candles and quotes of
  the house link) and cannot trade.
- Trading from J is off until switched on per link; a kill switch turns it off again. Closing and tightening stay
  allowed with trading off.
- Limits checked in the database and again in the EA: max lot per order, max open trades, daily loss limit.
- No order is accepted while the link is offline (no sync for 10 s).
- The EA validates with `OrderCheck` before `OrderSend`, and reports the broker's return code and text.
- Trailing only ever tightens, respects the broker's minimum distance, and backs off 30 s after a refused change.

## Access expiry
`user_channels.expires_at`. `has_channel` is false after it. Switching on sets one month; `admin_extend_channel`
sets 1, 6 or 12 months from now. Members with no explicit row keep the channel default for one month from their
profile's creation; the migration writes explicit rows (one month from migration) for today's members.

## Analysis
Pure TypeScript in `src/lib/terminal`: indicators, swing points, patterns, trail rule. Patterns use closed bars only
and swing points that are only known `span` bars later; a replay test proves a scan never changes its past.
Charts: TradingView Lightweight Charts 5 (Apache-2.0, attribution shown).

## Not verified here
The EA cannot be compiled or run in this environment (no MetaTrader). It is exercised against the database through a
simulated EA in the SQL tests; the first real run must be on a demo account.
