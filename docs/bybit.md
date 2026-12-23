# Bybit futures in the J terminal

The J terminal can work on two accounts: your MT5 (through the J_Terminal EA) and your Bybit account, for Bybit's
USDT perpetual and dated futures (through the J_Bybit EA). The switch is in the terminal's header. Each account has its
own link, limits, charts and history; the page shows one at a time.

Bybit's MT5 accounts only offer CFDs, so J_Bybit does not trade through MT5. It runs inside the MT5 on your PC only
because MT5 is open there all day, and calls Bybit's own API from your PC.

## What J sees, and what it never sees

- **The Bybit API key and secret stay in J_Bybit's inputs on your PC.** J never receives them, and nothing in J can
  read them. Every call to Bybit goes from your PC, from your own internet line.
- J receives what it shows: your open positions (size, entry, stop, target, mark price, liquidation price), waiting
  orders, prices of the contracts you watch, candles, and closed trades (prices and times).
- The page shows results as a **percent move from the entry**, never as money. The balance is used only to size an
  order by risk percent, as on MT5.

## Making the key: trade only, bound to your IP

On Bybit: Account, API, Create New Key, **System-generated API Keys**.

1. **API Key Permissions:** Read-Write.
2. **Contract:** tick Orders and Positions. Leave everything else off, above all **Wallet** (transfers) and
   **Withdrawal**. J_Bybit warns on its chart if the key can move money.
3. **IP restriction:** bind it to your home IP address (Bybit shows it; "Only IPs with permissions granted are allowed
   to access the OpenAPI"). A stolen key is then useless anywhere else. J_Bybit warns if the key is open to every IP.
4. Save the key and the secret somewhere safe. Never paste them into J, a chat or an email.

Bybit refuses its API from some countries (for example the US and mainland China). J_Bybit then says "Bybit refused
this connection (403)".

## Installing J_Bybit

1. In J: Terminal, switch to **Bybit**. The link steps open. Download `J_Bybit.mq5`.
2. In MT5: File, Open Data Folder, MQL5, Experts. Put the file there, open it in MetaEditor, press Compile.
3. Tools, Options, Expert Advisors: tick "Allow WebRequest for listed URL" and add **both** addresses shown in the
   link steps: the J address and `https://api.bybit.com` (`https://api-demo.bybit.com` for Bybit's demo trading,
   `https://api-testnet.bybit.com` for testnet).
4. In J, press "Make connection code".
5. Drag J_Bybit onto one chart, **not the chart J_Terminal is on**. Paste the connection code, the API key and the
   secret. Pick live, demo or testnet. Keep Algo Trading on.

On its chart J_Bybit shows the link, the key check and whether new trades from J are on. It checks its own signing
(HMAC-SHA256) when it starts and refuses to run if MT5 gets it wrong.

## Trading

- **Size is in coins** (0.001 BTC, 0.1 SOL, ...), in Bybit's steps for each contract. "Risk %" works as on MT5: the
  size that loses that share of the balance if the stop is hit.
- **Leverage** is set per contract in the ticket (1x up to the contract's maximum). It sets both sides. Bybit decides
  the margin from it; J does not show margin.
- **Limits** (Settings, per Bybit link): trades from J on or off, the largest order in USDT (size times price),
  the most open trades, and a daily loss limit in USDT (UTC day). The page checks them and J_Bybit checks them again
  before it sends anything.
- Market, limit and stop orders, with a stop and target. A stop order is a Bybit conditional order that fills at
  market. Stops and targets are full-position ("Full" mode); dragging them on the chart moves them at Bybit.
- **Close** sends a reduce-only market order. **Part** closes part of the size.
- The orange dashed line is the **liquidation price**, with its distance from the entry.
- J_Bybit runs every order once, and never one that waited more than its time limit.

There is no trailing stop on Bybit yet.

## Limits worth knowing

- J_Bybit uses one-way mode (position index 0). Hedge mode positions are not handled.
- Only USDT-settled contracts are listed. USDC and inverse contracts are not.
- Times on Bybit charts and in the history are UTC.
- Closed trades come from Bybit's closed P&L, which does not say when the trade was opened, so the history shows no
  open time and the chart marks only the close.
- Bybit's API keys that are not bound to an IP may expire after a few months; a bound key does not.

## For developers

- `ea/J_Bybit.mq5` speaks the same sync format as J_Terminal (`terminal_sync`), plus `;v|<max order value>` in J's
  answer and the `leverage` command kind. A position's ticket is a stable number from its symbol; an order's from its
  Bybit order id.
- Database: `supabase/migrations/20261223000100_terminal_bybit.sql`. A member has at most one link per venue
  (`terminal_links.venue`); `terminal_prefs.venue` is the account the page is on, and every page function follows it.
- Preview: `/__preview/terminal?state=live&venue=bybit` runs on a pretend Bybit account (drawn prices).
