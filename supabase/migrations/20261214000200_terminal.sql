-- J Terminal: charts and trading through a member's own MT5.
--
--   browser (/terminal) --functions below--> these tables <--terminal_sync(key, snapshot)-- J_Terminal EA inside MT5
--
-- The EA sends the account, positions, pending orders, quotes and candles, and takes commands. J never holds an MT5
-- password: the EA proves itself with a link key, of which only the SHA-256 is stored. Every table is closed to the
-- app; the functions are the only way in, and a command can only ever go to the MT5 of the member who sent it.
-- Times that come from MT5 (bars, quotes, open times) are broker server time in seconds, kept exactly as MT5 has them.

alter table public.signal_channels drop constraint signal_channels_kind_check;
alter table public.signal_channels add constraint signal_channels_kind_check check (kind in ('forex','wann','stocks','crypto','terminal','copy'));
insert into public.signal_channels (key, label, kind, symbols, default_enabled, sort) values ('terminal', 'Terminal', 'terminal', '{}', false, 60)
on conflict (key) do nothing;

create table public.terminal_links (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null unique references public.profiles(id) on delete cascade,
  key_hash      text not null unique,
  is_house      boolean not null default false,     -- its candles and quotes are what members without their own MT5 see
  account_login text,
  server        text,
  company       text,
  currency      text,
  balance       numeric,
  equity        numeric,
  margin        numeric,
  margin_free   numeric,
  leverage      integer,
  trade_allowed boolean,                            -- MT5 itself allows this EA to trade (Algo Trading on, account not read-only)
  hedging       boolean,
  ea_version    text,
  market_watch  text[] not null default '{}',
  last_sync     timestamptz,
  created_at    timestamptz not null default now()
);
create unique index terminal_links_one_house on public.terminal_links (is_house) where is_house;

create table public.terminal_settings (
  link_id          uuid primary key references public.terminal_links(id) on delete cascade,
  trading_enabled  boolean not null default false,  -- new orders from J; closing and moving stops work without it
  max_lot          numeric not null default 0.10 check (max_lot > 0),
  max_positions    integer not null default 5 check (max_positions between 1 and 200),
  daily_loss_limit numeric not null default 0 check (daily_loss_limit >= 0),   -- account currency, 0 = none; enforced by the EA
  trail_enabled    boolean not null default false,
  trail_scope      text not null default 'manual' check (trail_scope in ('manual','all')),   -- manual: trades opened by hand or from J; all: other EAs' trades too
  trail_atr_period integer not null default 14 check (trail_atr_period between 2 and 500),
  trail_atr_tf     text not null default 'H1' check (trail_atr_tf in ('M1','M5','M15','M30','H1','H4','D1')),
  trail_atr_mult   numeric not null default 2.0 check (trail_atr_mult > 0 and trail_atr_mult <= 50),
  trail_start_atr  numeric not null default 1.0 check (trail_start_atr >= 0 and trail_start_atr <= 50),
  trail_step_atr   numeric not null default 0.25 check (trail_step_atr >= 0 and trail_step_atr <= 50),
  watch            text[] not null default '{}',
  updated_at       timestamptz not null default now()
);

-- who has the terminal open right now, and on which chart: the EA speeds up and keeps those candles fresh
create table public.terminal_watchers (
  link_id uuid not null references public.terminal_links(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  symbol  text not null default '',   -- '' = the page is open with no chart in particular
  tf      text not null default '',
  until   timestamptz not null,
  primary key (link_id, user_id, symbol, tf)   -- one row per open chart: several charts and several windows each count
);

create table public.terminal_symbols (
  link_id       uuid not null references public.terminal_links(id) on delete cascade,
  symbol        text not null,
  digits        integer,
  point         numeric,
  tick_size     numeric,
  tick_value    numeric,
  contract_size numeric,
  vol_min       numeric,
  vol_max       numeric,
  vol_step      numeric,
  stops_level   integer,
  bid           numeric,
  ask           numeric,
  quote_at      bigint,
  quoted        timestamptz,                        -- when J last received a price for it
  primary key (link_id, symbol)
);

create table public.terminal_positions (
  link_id       uuid not null references public.terminal_links(id) on delete cascade,
  ticket        bigint not null,
  symbol        text not null,
  side          text not null check (side in ('buy','sell')),
  volume        numeric not null,
  price_open    numeric not null,
  sl            numeric,
  tp            numeric,
  price_current numeric,
  profit        numeric,
  swap          numeric,
  magic         bigint,
  comment       text,
  opened_at     bigint,
  primary key (link_id, ticket)
);

create table public.terminal_orders (
  link_id   uuid not null references public.terminal_links(id) on delete cascade,
  ticket    bigint not null,
  symbol    text not null,
  type      text not null,
  volume    numeric not null,
  price     numeric not null,
  sl        numeric,
  tp        numeric,
  magic     bigint,
  comment   text,
  placed_at bigint,
  primary key (link_id, ticket)
);

create table public.terminal_commands (
  id          uuid primary key default gen_random_uuid(),
  link_id     uuid not null references public.terminal_links(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('market','pending','modify','close','cancel')),
  symbol      text,
  side        text check (side in ('buy','sell')),
  order_type  text check (order_type in ('market','limit','stop')),
  volume      numeric,
  price       numeric,
  sl          numeric,
  tp          numeric,
  ticket      bigint,                               -- the position or order it acts on; for an entry, the ticket MT5 gave back
  status      text not null default 'queued' check (status in ('queued','sent','done','rejected','expired')),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  sent_at     timestamptz,
  done_at     timestamptz,
  retcode     integer,
  message     text,
  fill_price  numeric,
  fill_volume numeric
);
create index terminal_commands_queue on public.terminal_commands (link_id, status);
create index terminal_commands_recent on public.terminal_commands (link_id, created_at desc);

create table public.terminal_bars (
  link_id uuid not null references public.terminal_links(id) on delete cascade,
  symbol  text not null,
  tf      text not null,
  t       bigint not null,
  o       numeric not null,
  h       numeric not null,
  l       numeric not null,
  c       numeric not null,
  v       bigint not null default 0,
  primary key (link_id, symbol, tf, t)
);

create table public.terminal_bar_requests (
  link_id      uuid not null references public.terminal_links(id) on delete cascade,
  symbol       text not null,
  tf           text not null,
  bars         integer not null,
  requested_at timestamptz not null default now(),
  served_at    timestamptz,
  primary key (link_id, symbol, tf)
);

create table public.terminal_events (
  id      bigserial primary key,
  link_id uuid not null references public.terminal_links(id) on delete cascade,
  at      timestamptz not null default now(),
  kind    text not null,
  body    text not null
);
create index terminal_events_recent on public.terminal_events (link_id, id desc);

alter table public.terminal_links enable row level security;
alter table public.terminal_settings enable row level security;
alter table public.terminal_watchers enable row level security;
alter table public.terminal_symbols enable row level security;
alter table public.terminal_positions enable row level security;
alter table public.terminal_orders enable row level security;
alter table public.terminal_commands enable row level security;
alter table public.terminal_bars enable row level security;
alter table public.terminal_bar_requests enable row level security;
alter table public.terminal_events enable row level security;
revoke all on public.terminal_links, public.terminal_settings, public.terminal_watchers, public.terminal_symbols, public.terminal_positions,
  public.terminal_orders, public.terminal_commands, public.terminal_bars, public.terminal_bar_requests, public.terminal_events from anon, authenticated;
revoke all on sequence public.terminal_events_id_seq from anon, authenticated;

-- ---------- helpers (not callable from the app) ----------
create or replace function public.terminal_ok() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.has_channel(auth.uid(), 'terminal')
         and exists (select 1 from public.profiles where id = auth.uid() and status = 'active');
$$;

/** The caller's own MT5 link. */
create or replace function public.terminal_own_link() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.terminal_links where user_id = auth.uid();
$$;

/** Where the caller's candles and quotes come from: their own MT5, else the house link. */
create or replace function public.terminal_feed_link() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(public.terminal_own_link(), (select id from public.terminal_links where is_house));
$$;

create or replace function public.terminal_tf_ok(p_tf text) returns boolean
language sql immutable as $$ select p_tf in ('M1','M5','M15','M30','H1','H4','D1','W1') $$;
create or replace function public.terminal_symbol_ok(p_symbol text) returns boolean
language sql immutable as $$ select p_symbol ~ '^[A-Za-z0-9._#+!$&-]{1,32}$' $$;

/** A chart can be asked for only if the linked MT5 lists the symbol in its Market Watch (once it has sent that list).
    It keeps a member who reads the house feed from making the owner's MT5 load symbols it never showed. */
create or replace function public.terminal_listed(p_link uuid, p_symbol text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select cardinality(market_watch) = 0 or p_symbol = any (market_watch) from public.terminal_links where id = p_link), false);
$$;

/** Commands nobody answered stop being "in progress": the page must never show a stale spinner as hope. */
create or replace function public.terminal_expire(p_link uuid) returns void
language sql security definer set search_path = public as $$
  update public.terminal_commands set status = 'expired', done_at = now(), message = 'MT5 did not pick it up in time. Nothing was sent to the broker.'
   where link_id = p_link and status = 'queued' and expires_at <= now();
  update public.terminal_commands set status = 'expired', done_at = now(), message = 'No answer from MT5. Check your positions before trying again.'
   where link_id = p_link and status = 'sent' and sent_at <= now() - interval '30 seconds';
$$;

/** Symbols whose prices are wanted even when no page is open. Nothing here; the alerts migration fills it in. */
create or replace function public.terminal_extra_symbols(p_link uuid) returns text[]
language sql stable security definer set search_path = public as $$ select '{}'::text[] $$;

/** Ask MT5 for a fresh set of candles when what J has is missing, too short or older than p_max_age. True while the
    answer is still on its way. A link keeps at most 300 charts: the one asked for longest ago makes room. */
create or replace function public.terminal_request_bars(p_link uuid, p_symbol text, p_tf text, p_count integer, p_max_age interval) returns boolean
language plpgsql security definer set search_path = public as $$
declare rq public.terminal_bar_requests%rowtype; old record;
begin
  select * into rq from public.terminal_bar_requests where link_id = p_link and symbol = p_symbol and tf = p_tf;
  if found and not (rq.served_at is not null and rq.served_at >= rq.requested_at and (rq.served_at < now() - p_max_age or rq.bars < p_count)) then
    return rq.served_at is null or rq.served_at < rq.requested_at;
  end if;
  if not found and (select count(*) from public.terminal_bar_requests where link_id = p_link) >= 300 then
    select symbol, tf into old from public.terminal_bar_requests where link_id = p_link order by requested_at limit 1;
    delete from public.terminal_bars where link_id = p_link and symbol = old.symbol and tf = old.tf;
    delete from public.terminal_bar_requests where link_id = p_link and symbol = old.symbol and tf = old.tf;
  end if;
  insert into public.terminal_bar_requests (link_id, symbol, tf, bars) values (p_link, p_symbol, p_tf, p_count)
  on conflict (link_id, symbol, tf) do update set bars = greatest(excluded.bars, public.terminal_bar_requests.bars), requested_at = now();
  return true;
end $$;

-- ---------- the EA ----------
-- One call does everything: store what MT5 reports, then answer with settings and the commands to run.
-- The answer is plain text, records split by ';' and fields by '|' (trivial to read in MQL5, nothing to escape):
--   cfg|watching|poll_ms|trading|max_lot|max_positions|daily_loss|trail|scope|atr_period|atr_tf|atr_mult|start_atr|step_atr|quotes_always
--   w|SYMBOL,SYMBOL,...            quotes wanted
--   f|SYMBOL|TF                    an open chart: send its last bars every time
--   b|SYMBOL|TF|COUNT              candles wanted
--   c|id|kind|symbol|side|type|volume|price|sl|tp|ticket|ttl_ms
create or replace function public.terminal_sync(p_key text, p jsonb) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  lk public.terminal_links%rowtype; st public.terminal_settings%rowtype;
  a jsonb := coalesce(p -> 'acct', '{}'::jsonb); b jsonb; r record;
  watching boolean; res text; syms text; extra text[];
begin
  if p_key is null or length(p_key) < 20 then return 'err|key'; end if;
  select * into lk from public.terminal_links where key_hash = public.hash_key(p_key);
  if not found then return 'err|key'; end if;
  if not (public.has_channel(lk.user_id, 'terminal') and exists (select 1 from public.profiles where id = lk.user_id and status = 'active')) then return 'err|access'; end if;

  -- MT5 was switched to another account: an order meant for the first one must not land on the second
  if lk.account_login is not null and a ->> 'login' is not null and a ->> 'login' <> lk.account_login then
    update public.terminal_commands set status = 'expired', done_at = now(), message = 'MT5 was switched to another account. Nothing was sent to the broker.'
     where link_id = lk.id and status = 'queued';
  end if;
  update public.terminal_links set last_sync = now(),
    account_login = coalesce(a ->> 'login', account_login), server = coalesce(a ->> 'server', server), company = coalesce(a ->> 'company', company),
    currency = coalesce(a ->> 'cur', currency), balance = coalesce((a ->> 'bal')::numeric, balance), equity = coalesce((a ->> 'eq')::numeric, equity),
    margin = coalesce((a ->> 'margin')::numeric, margin), margin_free = coalesce((a ->> 'free')::numeric, margin_free),
    leverage = coalesce((a ->> 'lev')::integer, leverage), trade_allowed = coalesce((a ->> 'trade')::boolean, trade_allowed),
    hedging = coalesce((a ->> 'hedge')::boolean, hedging), ea_version = coalesce(p ->> 'v', ea_version),
    market_watch = case when jsonb_typeof(p -> 'mw') = 'array' then (select coalesce(array_agg(x), '{}') from (select x from jsonb_array_elements_text(p -> 'mw') x where public.terminal_symbol_ok(x) limit 2000) q) else market_watch end
  where id = lk.id;
  insert into public.terminal_settings (link_id) values (lk.id) on conflict do nothing;
  if jsonb_typeof(p -> 'mw') = 'array' then   -- every few minutes: drop the candles of charts nobody opened for three days
    delete from public.terminal_bars b using public.terminal_bar_requests q
     where q.link_id = lk.id and q.requested_at < now() - interval '3 days' and b.link_id = q.link_id and b.symbol = q.symbol and b.tf = q.tf;
    delete from public.terminal_bar_requests where link_id = lk.id and requested_at < now() - interval '3 days';
  end if;

  -- answers first: a result always beats "no answer" (a late answer corrects an expired command that was sent)
  if jsonb_typeof(p -> 'res') = 'array' then
    update public.terminal_commands c set
      status = case when (x.ok)::boolean then 'done' else 'rejected' end, done_at = now(), retcode = x.rc, message = left(x.msg, 300),
      ticket = coalesce(nullif(x.ticket, 0), c.ticket), fill_price = nullif(x.price, 0), fill_volume = nullif(x.vol, 0)
    from jsonb_to_recordset(p -> 'res') as x(id uuid, ok boolean, rc integer, msg text, ticket bigint, price numeric, vol numeric)
    where c.id = x.id and c.link_id = lk.id and c.sent_at is not null and c.status in ('sent', 'expired');
  end if;

  -- open positions and pending orders: MT5 is the truth, the tables are its mirror
  if jsonb_typeof(p -> 'pos') = 'array' then
    delete from public.terminal_positions where link_id = lk.id and ticket not in (select (x ->> 't')::bigint from jsonb_array_elements(p -> 'pos') x);
    insert into public.terminal_positions (link_id, ticket, symbol, side, volume, price_open, sl, tp, price_current, profit, swap, magic, comment, opened_at)
    select lk.id, x.t, x.s, x.d, x.v, x.o, nullif(x.sl, 0), nullif(x.tp, 0), x.p, x.pl, x.sw, x.m, left(x.c, 64), x.at
    from jsonb_to_recordset(p -> 'pos') as x(t bigint, s text, d text, v numeric, o numeric, sl numeric, tp numeric, p numeric, pl numeric, sw numeric, m bigint, c text, at bigint)
    where x.t is not null and x.d in ('buy', 'sell') limit 500
    on conflict (link_id, ticket) do update set symbol = excluded.symbol, side = excluded.side, volume = excluded.volume, price_open = excluded.price_open,
      sl = excluded.sl, tp = excluded.tp, price_current = excluded.price_current, profit = excluded.profit, swap = excluded.swap, magic = excluded.magic,
      comment = excluded.comment, opened_at = excluded.opened_at;
  end if;
  if jsonb_typeof(p -> 'ord') = 'array' then
    delete from public.terminal_orders where link_id = lk.id and ticket not in (select (x ->> 't')::bigint from jsonb_array_elements(p -> 'ord') x);
    insert into public.terminal_orders (link_id, ticket, symbol, type, volume, price, sl, tp, magic, comment, placed_at)
    select lk.id, x.t, x.s, x.ty, x.v, x.p, nullif(x.sl, 0), nullif(x.tp, 0), x.m, left(x.c, 64), x.at
    from jsonb_to_recordset(p -> 'ord') as x(t bigint, s text, ty text, v numeric, p numeric, sl numeric, tp numeric, m bigint, c text, at bigint)
    where x.t is not null limit 500
    on conflict (link_id, ticket) do update set symbol = excluded.symbol, type = excluded.type, volume = excluded.volume, price = excluded.price,
      sl = excluded.sl, tp = excluded.tp, magic = excluded.magic, comment = excluded.comment, placed_at = excluded.placed_at;
  end if;

  -- symbol specs, then prices
  if jsonb_typeof(p -> 'sym') = 'array' then
    insert into public.terminal_symbols (link_id, symbol, digits, point, tick_size, tick_value, contract_size, vol_min, vol_max, vol_step, stops_level)
    select lk.id, x.s, x.dg, x.pt, x.ts, x.tv, x.cs, x.vmin, x.vmax, x.vstep, x.sl
    from jsonb_to_recordset(p -> 'sym') as x(s text, dg integer, pt numeric, ts numeric, tv numeric, cs numeric, vmin numeric, vmax numeric, vstep numeric, sl integer)
    where public.terminal_symbol_ok(x.s) limit 200
    on conflict (link_id, symbol) do update set digits = excluded.digits, point = excluded.point, tick_size = excluded.tick_size, tick_value = excluded.tick_value,
      contract_size = excluded.contract_size, vol_min = excluded.vol_min, vol_max = excluded.vol_max, vol_step = excluded.vol_step, stops_level = excluded.stops_level;
  end if;
  if jsonb_typeof(p -> 'q') = 'array' then
    insert into public.terminal_symbols (link_id, symbol, bid, ask, quote_at, quoted)
    select lk.id, x.s, x.b, x.a, x.t, now() from jsonb_to_recordset(p -> 'q') as x(s text, b numeric, a numeric, t bigint)
    where public.terminal_symbol_ok(x.s) and x.b > 0 and x.a > 0 limit 200
    on conflict (link_id, symbol) do update set bid = excluded.bid, ask = excluded.ask, quote_at = excluded.quote_at, quoted = now();
  end if;

  -- candles: {"s":"XAUUSD","tf":"H1","full":true,"r":[[t,o,h,l,c,v],...]}
  if jsonb_typeof(p -> 'bars') = 'array' then
    for b in select x from jsonb_array_elements(p -> 'bars') x limit 8 loop
      continue when not (public.terminal_symbol_ok(b ->> 's') and public.terminal_tf_ok(b ->> 'tf') and jsonb_typeof(b -> 'r') = 'array');
      insert into public.terminal_bars (link_id, symbol, tf, t, o, h, l, c, v)
      select lk.id, b ->> 's', b ->> 'tf', (x ->> 0)::bigint, (x ->> 1)::numeric, (x ->> 2)::numeric, (x ->> 3)::numeric, (x ->> 4)::numeric, coalesce((x ->> 5)::bigint, 0)
      from jsonb_array_elements(b -> 'r') x where jsonb_typeof(x) = 'array' and (x ->> 0) is not null limit 5000
      on conflict (link_id, symbol, tf, t) do update set o = excluded.o, h = excluded.h, l = excluded.l, c = excluded.c, v = excluded.v;
      if coalesce((b ->> 'full')::boolean, false) then
        update public.terminal_bar_requests set served_at = now() where link_id = lk.id and symbol = b ->> 's' and tf = b ->> 'tf';
        delete from public.terminal_bars where link_id = lk.id and symbol = b ->> 's' and tf = b ->> 'tf'
          and t < (select t from public.terminal_bars where link_id = lk.id and symbol = b ->> 's' and tf = b ->> 'tf' order by t desc offset 2000 limit 1);
      end if;
    end loop;
  end if;

  if jsonb_typeof(p -> 'ev') = 'array' then
    insert into public.terminal_events (link_id, kind, body)
    select lk.id, left(coalesce(x.k, 'info'), 24), left(x.t, 300) from jsonb_to_recordset(p -> 'ev') as x(k text, t text) where coalesce(x.t, '') <> '' limit 50;
    delete from public.terminal_events where link_id = lk.id and id < (select id from public.terminal_events where link_id = lk.id order by id desc offset 500 limit 1);
  end if;

  perform public.terminal_expire(lk.id);
  select * into st from public.terminal_settings where link_id = lk.id;
  delete from public.terminal_watchers where link_id = lk.id and until <= now();
  watching := exists (select 1 from public.terminal_watchers where link_id = lk.id);
  extra := coalesce(public.terminal_extra_symbols(lk.id), '{}');

  res := concat_ws('|', 'cfg', watching::int, case when watching then 500 else 3000 end, st.trading_enabled::int, st.max_lot, st.max_positions, st.daily_loss_limit,
                   st.trail_enabled::int, case st.trail_scope when 'all' then 1 else 0 end, st.trail_atr_period, st.trail_atr_tf, st.trail_atr_mult, st.trail_start_atr, st.trail_step_atr,
                   (cardinality(extra) > 0)::int);   -- 1 = send prices even when no page is open (an alert is waiting on them)

  -- quotes wanted: the watchlist, plus every symbol with an open trade or a pending order
  select string_agg(distinct x, ',') into syms from (
    select unnest(st.watch) as x
    union select symbol from public.terminal_positions where link_id = lk.id
    union select symbol from public.terminal_orders where link_id = lk.id
    union select symbol from public.terminal_watchers where link_id = lk.id and symbol <> ''
    union select unnest(extra)) q
  where public.terminal_symbol_ok(x);
  if syms is not null then res := res || ';w|' || syms; end if;

  for r in select distinct symbol, tf from public.terminal_watchers where link_id = lk.id and symbol <> '' and public.terminal_symbol_ok(symbol) and public.terminal_tf_ok(tf) limit 8 loop
    res := res || ';f|' || r.symbol || '|' || r.tf;
  end loop;
  for r in select symbol, tf, bars from public.terminal_bar_requests where link_id = lk.id and (served_at is null or served_at < requested_at) order by requested_at limit 2 loop
    res := res || ';b|' || r.symbol || '|' || r.tf || '|' || r.bars;
  end loop;

  -- hand each waiting command over exactly once
  for r in
    update public.terminal_commands set status = 'sent', sent_at = now()
     where link_id = lk.id and status = 'queued' and expires_at > now()
    returning id, kind, symbol, side, order_type, volume, price, sl, tp, ticket, created_at,
              greatest(0, floor(extract(epoch from (expires_at - now())) * 1000))::bigint as ttl
  loop
    res := res || ';' || concat_ws('|', 'c', r.id, r.kind, translate(coalesce(r.symbol, ''), '|;', ''), coalesce(r.side, ''), coalesce(r.order_type, ''), coalesce(r.volume, 0),
                                   coalesce(r.price, 0), coalesce(r.sl, 0), coalesce(r.tp, 0), coalesce(r.ticket, 0), r.ttl);
  end loop;
  return res;
end $$;
revoke all on function public.terminal_sync(text, jsonb) from public;
grant execute on function public.terminal_sync(text, jsonb) to anon, authenticated;

-- ---------- the page ----------
/** A new link key (shown once). Calling it again replaces the key: the old EA stops working. */
create or replace function public.terminal_new_key() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare k text := 'jx_' || encode(gen_random_bytes(24), 'hex'); lid uuid;
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  insert into public.terminal_links (user_id, key_hash, is_house)
  values (auth.uid(), public.hash_key(k), public.is_admin() and not exists (select 1 from public.terminal_links where is_house))
  on conflict (user_id) do update set key_hash = excluded.key_hash, last_sync = null
  returning id into lid;
  insert into public.terminal_settings (link_id) values (lid) on conflict do nothing;
  return k;
end $$;

create or replace function public.terminal_unlink() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in' using errcode = '42501'; end if;
  delete from public.terminal_links where user_id = auth.uid();
end $$;

/** Everything the page shows, in one call. It also says "somebody is watching", so the EA runs fast only then. */
create or replace function public.terminal_state(p_symbol text default null, p_tf text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare own uuid; feed uuid; lk public.terminal_links%rowtype; st public.terminal_settings%rowtype; j jsonb; online boolean; wl text[];
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  own := public.terminal_own_link(); feed := public.terminal_feed_link();
  if feed is null then return jsonb_build_object('linked', false, 'own', false); end if;
  if p_symbol is not null and not (public.terminal_symbol_ok(p_symbol) and public.terminal_tf_ok(p_tf) and public.terminal_listed(feed, p_symbol)) then p_symbol := null; p_tf := null; end if;
  insert into public.terminal_watchers (link_id, user_id, symbol, tf, until) values (feed, auth.uid(), coalesce(p_symbol, ''), coalesce(p_tf, ''), now() + interval '8 seconds')
  on conflict (link_id, user_id, symbol, tf) do update set until = excluded.until;
  if own is not null then perform public.terminal_expire(own); end if;

  select * into lk from public.terminal_links where id = feed;
  select * into st from public.terminal_settings where link_id = feed;
  online := lk.last_sync is not null and lk.last_sync > now() - interval '10 seconds';
  wl := coalesce(st.watch, '{}');
  j := jsonb_build_object('linked', true, 'own', own is not null, 'online', online, 'watch', to_jsonb(wl),
    'last_sync', lk.last_sync,
    'symbols', coalesce((select jsonb_agg(jsonb_build_object('s', symbol, 'digits', digits, 'point', point, 'tick_size', tick_size, 'tick_value', tick_value,
        'contract', contract_size, 'vol_min', vol_min, 'vol_max', vol_max, 'vol_step', vol_step, 'stops', stops_level, 'bid', bid, 'ask', ask, 'qt', quote_at,
        'live', quoted is not null and quoted > now() - interval '15 seconds') order by symbol)
      from public.terminal_symbols where link_id = feed and (symbol = any (wl) or symbol = p_symbol
        or (own is not null and (symbol in (select symbol from public.terminal_positions where link_id = own) or symbol in (select symbol from public.terminal_orders where link_id = own))))), '[]'::jsonb),
    'tail', case when p_symbol is null then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_array(t, o, h, l, c, v) order by t)
      from (select t, o, h, l, c, v from public.terminal_bars where link_id = feed and symbol = p_symbol and tf = p_tf order by t desc limit 3) x), '[]'::jsonb) end);
  if own is null then return j; end if;

  -- the rest is the caller's own account: never another member's
  return j || jsonb_build_object(
    'account', jsonb_build_object('login', lk.account_login, 'server', lk.server, 'company', lk.company, 'currency', lk.currency, 'balance', lk.balance, 'equity', lk.equity,
      'margin', lk.margin, 'margin_free', lk.margin_free, 'leverage', lk.leverage, 'trade_allowed', lk.trade_allowed, 'hedging', lk.hedging, 'ea_version', lk.ea_version, 'house', lk.is_house),
    'settings', to_jsonb(st) - 'link_id' - 'watch',
    'positions', coalesce((select jsonb_agg(to_jsonb(x) - 'link_id' order by x.opened_at desc, x.ticket desc) from public.terminal_positions x where link_id = own), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(to_jsonb(x) - 'link_id' order by x.placed_at desc, x.ticket desc) from public.terminal_orders x where link_id = own), '[]'::jsonb),
    'commands', coalesce((select jsonb_agg(to_jsonb(x) - 'link_id' - 'user_id' order by x.created_at desc)
      from (select * from public.terminal_commands where link_id = own order by created_at desc limit 30) x), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'at', at, 'kind', kind, 'body', body) order by id desc)
      from (select * from public.terminal_events where link_id = own order by id desc limit 40) x), '[]'::jsonb));
end $$;

/** Candles for a chart, oldest first, as [t,o,h,l,c,v]. Asks MT5 for a fresh set when what J has is missing or stale. */
create or replace function public.terminal_candles(p_symbol text, p_tf text, p_count integer default 500) returns jsonb
language plpgsql security definer set search_path = public as $$
declare feed uuid; n integer := least(greatest(coalesce(p_count, 500), 50), 1500); pending boolean;
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  if not (public.terminal_symbol_ok(p_symbol) and public.terminal_tf_ok(p_tf)) then raise exception 'unknown symbol or timeframe' using errcode = 'P0001'; end if;
  feed := public.terminal_feed_link();
  if feed is null then return jsonb_build_object('bars', '[]'::jsonb, 'pending', false, 'linked', false); end if;
  if not public.terminal_listed(feed, p_symbol) then raise exception '% is not in the Market Watch of the linked MT5.', p_symbol using errcode = 'P0001'; end if;
  pending := public.terminal_request_bars(feed, p_symbol, p_tf, n, interval '60 seconds');
  return jsonb_build_object('linked', true, 'pending', pending,
    'bars', coalesce((select jsonb_agg(jsonb_build_array(t, o, h, l, c, v) order by t)
      from (select t, o, h, l, c, v from public.terminal_bars where link_id = feed and symbol = p_symbol and tf = p_tf order by t desc limit n) x), '[]'::jsonb));
end $$;

/** Every symbol in the linked MT5's Market Watch (for the symbol picker). */
create or replace function public.terminal_market_watch() returns text[]
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  return coalesce((select market_watch from public.terminal_links where id = public.terminal_feed_link()), '{}');
end $$;

create or replace function public.terminal_set_watch(p_symbols text[]) returns void
language plpgsql security definer set search_path = public as $$
declare own uuid := public.terminal_own_link();
begin
  if not public.terminal_ok() or own is null then raise exception 'link your MT5 first' using errcode = '42501'; end if;
  if coalesce(array_length(p_symbols, 1), 0) > 80 then raise exception 'at most 80 symbols' using errcode = 'P0001'; end if;
  if exists (select 1 from unnest(p_symbols) x where not public.terminal_symbol_ok(x)) then raise exception 'unknown symbol' using errcode = 'P0001'; end if;
  update public.terminal_settings set watch = coalesce((select array_agg(distinct x) from unnest(p_symbols) x), '{}'), updated_at = now() where link_id = own;
end $$;

/** Limits and the trailing rule. Only the keys that are given change. */
create or replace function public.terminal_save_settings(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare own uuid := public.terminal_own_link();
begin
  if not public.terminal_ok() or own is null then raise exception 'link your MT5 first' using errcode = '42501'; end if;
  update public.terminal_settings set
    trading_enabled  = coalesce((p ->> 'trading_enabled')::boolean, trading_enabled),
    max_lot          = coalesce((p ->> 'max_lot')::numeric, max_lot),
    max_positions    = coalesce((p ->> 'max_positions')::integer, max_positions),
    daily_loss_limit = coalesce((p ->> 'daily_loss_limit')::numeric, daily_loss_limit),
    trail_enabled    = coalesce((p ->> 'trail_enabled')::boolean, trail_enabled),
    trail_scope      = coalesce(p ->> 'trail_scope', trail_scope),
    trail_atr_period = coalesce((p ->> 'trail_atr_period')::integer, trail_atr_period),
    trail_atr_tf     = coalesce(p ->> 'trail_atr_tf', trail_atr_tf),
    trail_atr_mult   = coalesce((p ->> 'trail_atr_mult')::numeric, trail_atr_mult),
    trail_start_atr  = coalesce((p ->> 'trail_start_atr')::numeric, trail_start_atr),
    trail_step_atr   = coalesce((p ->> 'trail_step_atr')::numeric, trail_step_atr),
    updated_at = now()
  where link_id = own;
end $$;

-- ---------- commands ----------
/** The caller's link, checked: they have access, they own it, and MT5 answered in the last 10 seconds. */
create or replace function public.terminal_guard() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare lk public.terminal_links%rowtype;
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  select * into lk from public.terminal_links where user_id = auth.uid();
  if not found then raise exception 'Link your MT5 first.' using errcode = 'P0001'; end if;
  if lk.last_sync is null or lk.last_sync <= now() - interval '10 seconds' then raise exception 'MT5 is offline. Nothing was sent.' using errcode = 'P0001'; end if;
  return lk.id;
end $$;

/** A new trade: market, limit or stop. Returns the command id; its status says what MT5 did with it. */
create or replace function public.terminal_order(p_symbol text, p_side text, p_type text, p_volume numeric, p_price numeric default null, p_sl numeric default null, p_tp numeric default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare lid uuid := public.terminal_guard(); st public.terminal_settings%rowtype; y public.terminal_symbols%rowtype; refp numeric; open_n integer; cid uuid; steps numeric;
begin
  select * into st from public.terminal_settings where link_id = lid;
  if not st.trading_enabled then raise exception 'Trading from J is switched off.' using errcode = 'P0001'; end if;
  if not coalesce((select trade_allowed from public.terminal_links where id = lid), false) then raise exception 'MT5 does not allow the EA to trade. Turn on Algo Trading.' using errcode = 'P0001'; end if;
  if p_side not in ('buy', 'sell') or p_type not in ('market', 'limit', 'stop') then raise exception 'unknown order' using errcode = 'P0001'; end if;
  select * into y from public.terminal_symbols where link_id = lid and symbol = p_symbol;
  if not found or y.vol_min is null then raise exception 'MT5 has not sent this symbol yet.' using errcode = 'P0001'; end if;
  if y.quoted is null or y.quoted <= now() - interval '15 seconds' or y.bid is null then raise exception 'No live price for %.', p_symbol using errcode = 'P0001'; end if;
  if p_volume is null or p_volume <= 0 then raise exception 'Enter a lot size.' using errcode = 'P0001'; end if;
  if p_volume > st.max_lot then raise exception 'Above your limit of % lots per order.', trim_scale(st.max_lot) using errcode = 'P0001'; end if;
  if p_volume < y.vol_min or p_volume > y.vol_max then raise exception 'The broker takes % to % lots on %.', trim_scale(y.vol_min), trim_scale(y.vol_max), p_symbol using errcode = 'P0001'; end if;
  steps := (p_volume - y.vol_min) / nullif(y.vol_step, 0);
  if steps is not null and abs(steps - round(steps)) > 0.000001 then raise exception 'Lot size must move in steps of %.', trim_scale(y.vol_step) using errcode = 'P0001'; end if;
  open_n := (select count(*) from public.terminal_positions where link_id = lid) + (select count(*) from public.terminal_orders where link_id = lid)
          + (select count(*) from public.terminal_commands where link_id = lid and kind in ('market', 'pending') and status in ('queued', 'sent'));
  if open_n >= st.max_positions then raise exception 'You are at your limit of % open trades.', st.max_positions using errcode = 'P0001'; end if;
  -- A netting account merges every order on a symbol into one position, so the count above never grows there:
  -- the position itself is capped at (largest order x most open trades), orders on their way included.
  if not coalesce((select hedging from public.terminal_links where id = lid), true)
     and coalesce((select sum(volume) from public.terminal_positions where link_id = lid and symbol = p_symbol and side = p_side), 0)
       + coalesce((select sum(volume) from public.terminal_commands where link_id = lid and kind in ('market', 'pending') and symbol = p_symbol and side = p_side and status in ('queued', 'sent')), 0)
       + p_volume > st.max_lot * st.max_positions then
    raise exception 'This would take the % position above your limits (% lots).', p_symbol, trim_scale(st.max_lot * st.max_positions) using errcode = 'P0001';
  end if;

  if p_type = 'market' then
    refp := case when p_side = 'buy' then y.ask else y.bid end; p_price := null;
  else
    if p_price is null or p_price <= 0 then raise exception 'Enter a price.' using errcode = 'P0001'; end if;
    -- a limit waits on the better side of the market, a stop on the worse side
    if (p_type = 'limit' and ((p_side = 'buy' and p_price >= y.ask) or (p_side = 'sell' and p_price <= y.bid)))
       or (p_type = 'stop' and ((p_side = 'buy' and p_price <= y.ask) or (p_side = 'sell' and p_price >= y.bid))) then
      raise exception 'That price is on the wrong side of the market for a % %.', p_side, p_type using errcode = 'P0001';
    end if;
    refp := p_price;
  end if;
  if p_sl is not null and ((p_side = 'buy' and p_sl >= refp) or (p_side = 'sell' and p_sl <= refp)) then raise exception 'The stop is on the wrong side of the price.' using errcode = 'P0001'; end if;
  if p_tp is not null and ((p_side = 'buy' and p_tp <= refp) or (p_side = 'sell' and p_tp >= refp)) then raise exception 'The target is on the wrong side of the price.' using errcode = 'P0001'; end if;

  -- a double click must not become two trades
  if exists (select 1 from public.terminal_commands where link_id = lid and kind in ('market', 'pending') and symbol = p_symbol and side = p_side
             and volume = p_volume and created_at > now() - interval '2 seconds') then
    raise exception 'The same order was just sent. Wait for its result.' using errcode = 'P0001';
  end if;
  insert into public.terminal_commands (link_id, user_id, kind, symbol, side, order_type, volume, price, sl, tp, expires_at)
  values (lid, auth.uid(), case when p_type = 'market' then 'market' else 'pending' end, p_symbol, p_side, p_type, p_volume, p_price, p_sl, p_tp, now() + interval '8 seconds')
  returning terminal_commands.id into cid;
  return cid;
end $$;

/** Move the stop / target of an open trade, or the price / stop / target of a pending order. Null clears a level. */
create or replace function public.terminal_modify(p_ticket bigint, p_sl numeric, p_tp numeric, p_price numeric default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare lid uuid := public.terminal_guard(); cid uuid; sym text; sd text; is_pos boolean := true; refp numeric;
begin
  select symbol, side into sym, sd from public.terminal_positions where link_id = lid and ticket = p_ticket;
  if not found then
    select symbol, case when type like 'buy%' then 'buy' else 'sell' end, coalesce(p_price, price) into sym, sd, refp
      from public.terminal_orders where link_id = lid and ticket = p_ticket;
    if not found then raise exception 'That trade is no longer open.' using errcode = 'P0001'; end if;
    is_pos := false;
  end if;
  if coalesce(p_sl, 1) <= 0 or coalesce(p_tp, 1) <= 0 or coalesce(p_price, 1) <= 0 then raise exception 'Prices must be above zero.' using errcode = 'P0001'; end if;
  -- A stop or target on the wrong side of the price is refused here, in plain words, when the price is known: an open
  -- trade is measured against the price it would close at now, a waiting order against its own price. With no fresh
  -- price the request still goes to MT5, which has the last word either way.
  if is_pos then
    select case when sd = 'buy' then y.bid else y.ask end into refp from public.terminal_symbols y
     where y.link_id = lid and y.symbol = sym and y.quoted > now() - interval '15 seconds';
  end if;
  if refp is not null then
    if p_sl is not null and ((sd = 'buy' and p_sl >= refp) or (sd = 'sell' and p_sl <= refp)) then raise exception 'The stop is on the wrong side of the price.' using errcode = 'P0001'; end if;
    if p_tp is not null and ((sd = 'buy' and p_tp <= refp) or (sd = 'sell' and p_tp >= refp)) then raise exception 'The target is on the wrong side of the price.' using errcode = 'P0001'; end if;
  end if;
  if exists (select 1 from public.terminal_commands where link_id = lid and ticket = p_ticket and status in ('queued', 'sent')) then
    raise exception 'A change to this trade is still in progress.' using errcode = 'P0001';
  end if;
  insert into public.terminal_commands (link_id, user_id, kind, symbol, side, ticket, price, sl, tp, expires_at)
  values (lid, auth.uid(), 'modify', sym, sd, p_ticket, case when is_pos then null else p_price end, p_sl, p_tp, now() + interval '15 seconds')
  returning terminal_commands.id into cid;
  return cid;
end $$;

/** Close an open trade, all of it or part. */
create or replace function public.terminal_close(p_ticket bigint, p_volume numeric default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare lid uuid := public.terminal_guard(); cid uuid; pos public.terminal_positions%rowtype;
begin
  select * into pos from public.terminal_positions where link_id = lid and ticket = p_ticket;
  if not found then raise exception 'That trade is no longer open.' using errcode = 'P0001'; end if;
  if p_volume is not null and (p_volume <= 0 or p_volume > pos.volume) then raise exception 'You can close up to % lots.', trim_scale(pos.volume) using errcode = 'P0001'; end if;
  if exists (select 1 from public.terminal_commands where link_id = lid and ticket = p_ticket and status in ('queued', 'sent')) then
    raise exception 'A change to this trade is still in progress.' using errcode = 'P0001';
  end if;
  insert into public.terminal_commands (link_id, user_id, kind, symbol, side, ticket, volume, expires_at)
  values (lid, auth.uid(), 'close', pos.symbol, pos.side, p_ticket, case when p_volume = pos.volume then null else p_volume end, now() + interval '15 seconds')
  returning terminal_commands.id into cid;
  return cid;
end $$;

/** Cancel a pending order. */
create or replace function public.terminal_cancel(p_ticket bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare lid uuid := public.terminal_guard(); cid uuid; o public.terminal_orders%rowtype;
begin
  select * into o from public.terminal_orders where link_id = lid and ticket = p_ticket;
  if not found then raise exception 'That order is no longer waiting.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.terminal_commands where link_id = lid and ticket = p_ticket and status in ('queued', 'sent')) then
    raise exception 'A change to this order is still in progress.' using errcode = 'P0001';
  end if;
  insert into public.terminal_commands (link_id, user_id, kind, symbol, ticket, expires_at)
  values (lid, auth.uid(), 'cancel', o.symbol, p_ticket, now() + interval '15 seconds')
  returning terminal_commands.id into cid;
  return cid;
end $$;

-- who may call what
revoke all on function public.terminal_ok(), public.terminal_own_link(), public.terminal_feed_link(), public.terminal_expire(uuid), public.terminal_guard(),
  public.terminal_listed(uuid, text), public.terminal_extra_symbols(uuid), public.terminal_request_bars(uuid, text, text, integer, interval) from public, anon, authenticated;
revoke all on function public.terminal_new_key(), public.terminal_unlink(), public.terminal_state(text, text), public.terminal_candles(text, text, integer),
  public.terminal_market_watch(), public.terminal_set_watch(text[]), public.terminal_save_settings(jsonb),
  public.terminal_order(text, text, text, numeric, numeric, numeric, numeric), public.terminal_modify(bigint, numeric, numeric, numeric),
  public.terminal_close(bigint, numeric), public.terminal_cancel(bigint) from public, anon;
grant execute on function public.terminal_new_key(), public.terminal_unlink(), public.terminal_state(text, text), public.terminal_candles(text, text, integer),
  public.terminal_market_watch(), public.terminal_set_watch(text[]), public.terminal_save_settings(jsonb),
  public.terminal_order(text, text, text, numeric, numeric, numeric, numeric), public.terminal_modify(bigint, numeric, numeric, numeric),
  public.terminal_close(bigint, numeric), public.terminal_cancel(bigint) to authenticated;
