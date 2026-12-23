-- Bybit USDT perpetuals beside MT5 (OpenSpec add-bybit-futures).
-- A member can now have two links: their MT5 (J_Terminal EA) and their Bybit account (J_Bybit EA, which runs in the same
-- MT5 on their PC and holds the Bybit key there; J never sees it). Both talk to J through terminal_sync in the same
-- report format. The page works on one of them at a time: the member's choice is kept in terminal_prefs, and the two
-- functions every page function starts from (terminal_own_link, terminal_feed_link) follow it, so the rest is unchanged.

alter table public.terminal_links add column venue text not null default 'mt5' check (venue in ('mt5', 'bybit'));
alter table public.terminal_links drop constraint terminal_links_user_id_key;
alter table public.terminal_links add constraint terminal_links_user_venue_key unique (user_id, venue);
drop index public.terminal_links_one_house;
create unique index terminal_links_one_house on public.terminal_links (venue) where is_house;   -- one house feed per venue

alter table public.terminal_positions add column liq numeric;                                      -- Bybit's liquidation price
alter table public.terminal_settings add column max_value numeric not null default 1000 check (max_value > 0);   -- Bybit: largest order value, USDT
alter table public.terminal_commands drop constraint terminal_commands_kind_check;
alter table public.terminal_commands add constraint terminal_commands_kind_check check (kind in ('market','pending','modify','close','cancel','leverage'));

create table public.terminal_prefs (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  venue      text not null default 'mt5' check (venue in ('mt5', 'bybit')),
  updated_at timestamptz not null default now()
);
alter table public.terminal_prefs enable row level security;
revoke all on public.terminal_prefs from public, anon, authenticated;

/** The account the caller's page works on: 'mt5' unless they chose Bybit. */
create or replace function public.terminal_venue() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select venue from public.terminal_prefs where user_id = auth.uid()), 'mt5');
$$;

/** The caller's own link on the account they work on. */
create or replace function public.terminal_own_link() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.terminal_links where user_id = auth.uid() and venue = public.terminal_venue();
$$;

/** Where the caller's candles and quotes come from: their own link, else the house link of that venue. */
create or replace function public.terminal_feed_link() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(public.terminal_own_link(), (select id from public.terminal_links where is_house and venue = public.terminal_venue()));
$$;

/** The coin of a Bybit contract, for messages: BTCUSDT -> BTC. */
create or replace function public.terminal_coin(p_symbol text) returns text
language sql immutable as $$ select regexp_replace(p_symbol, '(USDT|USDC|PERP)$', '') $$;

/** Switch the page between the MT5 and the Bybit account. */
create or replace function public.terminal_use(p_venue text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  if p_venue not in ('mt5', 'bybit') then raise exception 'unknown account' using errcode = 'P0001'; end if;
  insert into public.terminal_prefs (user_id, venue) values (auth.uid(), p_venue)
  on conflict (user_id) do update set venue = excluded.venue, updated_at = now();
end $$;

/** Which account the page is on, and for each: linked by the caller, online, or shown from the house feed. */
create or replace function public.terminal_venues() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v text; out jsonb := '{}'::jsonb; x text; lk public.terminal_links%rowtype; house boolean;
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  v := public.terminal_venue();
  foreach x in array array['mt5', 'bybit'] loop
    select * into lk from public.terminal_links where user_id = auth.uid() and venue = x;
    house := not found and exists (select 1 from public.terminal_links where is_house and venue = x);
    out := out || jsonb_build_object(x, jsonb_build_object('own', lk.id is not null, 'house', house,
      'online', coalesce(lk.last_sync > now() - interval '10 seconds', false), 'ea_version', lk.ea_version));
  end loop;
  return out || jsonb_build_object('venue', v);
end $$;

/** A new link key for the account the page is on (shown once). Calling it again replaces the key. */
create or replace function public.terminal_new_key() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare k text := 'jx_' || encode(gen_random_bytes(24), 'hex'); lid uuid; v text := public.terminal_venue();
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  insert into public.terminal_links (user_id, key_hash, is_house, venue)
  values (auth.uid(), public.hash_key(k), public.is_admin() and not exists (select 1 from public.terminal_links where is_house and venue = v), v)
  on conflict (user_id, venue) do update set key_hash = excluded.key_hash, last_sync = null
  returning id into lid;
  insert into public.terminal_settings (link_id, trading_enabled) values (lid, false) on conflict do nothing;
  return k;
end $$;

create or replace function public.terminal_unlink() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in' using errcode = '42501'; end if;
  delete from public.terminal_links where user_id = auth.uid() and venue = public.terminal_venue();
end $$;

create or replace function public.terminal_expire(p_link uuid) returns void
language plpgsql security definer set search_path = public as $$
declare who text := case when (select venue from public.terminal_links where id = p_link) = 'bybit' then 'The J_Bybit EA' else 'MT5' end;
begin
  update public.terminal_commands set status = 'expired', done_at = now(), message = who || ' did not pick it up in time. Nothing was sent to the broker.'
   where link_id = p_link and status = 'queued' and expires_at <= now();
  update public.terminal_commands set status = 'expired', done_at = now(), message = 'No answer from ' || who || '. Check your positions before trying again.'
   where link_id = p_link and status = 'sent' and sent_at <= now() - interval '30 seconds';
end $$;

/** The caller's link, checked: they have access, they own it, and its EA answered in the last 10 seconds. */
create or replace function public.terminal_guard() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare lk public.terminal_links%rowtype; v text := public.terminal_venue();
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  select * into lk from public.terminal_links where user_id = auth.uid() and venue = v;
  if not found then raise exception 'Link your % first.', case when v = 'bybit' then 'Bybit account' else 'MT5' end using errcode = 'P0001'; end if;
  if lk.last_sync is null or lk.last_sync <= now() - interval '10 seconds' then
    raise exception '% is offline. Nothing was sent.', case when v = 'bybit' then 'The Bybit link (J_Bybit in MT5)' else 'MT5' end using errcode = 'P0001';
  end if;
  return lk.id;
end $$;

create or replace function public.terminal_order(p_symbol text, p_side text, p_type text, p_volume numeric, p_price numeric default null, p_sl numeric default null, p_tp numeric default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare lid uuid := public.terminal_guard(); bybit boolean := public.terminal_venue() = 'bybit'; st public.terminal_settings%rowtype; y public.terminal_symbols%rowtype; refp numeric; open_n integer; cid uuid; steps numeric;
begin
  select * into st from public.terminal_settings where link_id = lid;
  if not st.trading_enabled then raise exception 'Trading from J is switched off.' using errcode = 'P0001'; end if;
  if not coalesce((select trade_allowed from public.terminal_links where id = lid), false) then
    if bybit then raise exception 'Bybit does not let this API key trade derivatives. Give the key Contract trading permission.' using errcode = 'P0001'; end if;
    raise exception 'MT5 does not allow the EA to trade. Turn on Algo Trading.' using errcode = 'P0001';
  end if;
  if p_side not in ('buy', 'sell') or p_type not in ('market', 'limit', 'stop') then raise exception 'unknown order' using errcode = 'P0001'; end if;
  select * into y from public.terminal_symbols where link_id = lid and symbol = p_symbol;
  if not found or y.vol_min is null then raise exception '% has not sent this symbol yet.', case when bybit then 'Bybit' else 'MT5' end using errcode = 'P0001'; end if;
  if y.quoted is null or y.quoted <= now() - interval '15 seconds' or y.bid is null then raise exception 'No live price for %.', p_symbol using errcode = 'P0001'; end if;
  if p_volume is null or p_volume <= 0 then raise exception 'Enter a %.', case when bybit then 'size' else 'lot size' end using errcode = 'P0001'; end if;
  -- Bybit sizes are coins, which mean nothing across BTC and DOGE: its limit is the order's value in USDT
  if bybit then
    if p_volume * (case when p_side = 'buy' then y.ask else y.bid end) > st.max_value then raise exception 'Above your limit of % USDT per order.', trim_scale(st.max_value) using errcode = 'P0001'; end if;
    if p_volume < y.vol_min or p_volume > y.vol_max then raise exception 'Bybit takes % to % % on %.', trim_scale(y.vol_min), trim_scale(y.vol_max), public.terminal_coin(p_symbol), p_symbol using errcode = 'P0001'; end if;
  else
    if p_volume > st.max_lot then raise exception 'Above your limit of % lots per order.', trim_scale(st.max_lot) using errcode = 'P0001'; end if;
    if p_volume < y.vol_min or p_volume > y.vol_max then raise exception 'The broker takes % to % lots on %.', trim_scale(y.vol_min), trim_scale(y.vol_max), p_symbol using errcode = 'P0001'; end if;
  end if;
  steps := (p_volume - y.vol_min) / nullif(y.vol_step, 0);
  if steps is not null and abs(steps - round(steps)) > 0.000001 then raise exception '% must move in steps of %.', case when bybit then 'Size' else 'Lot size' end, trim_scale(y.vol_step) using errcode = 'P0001'; end if;
  open_n := (select count(*) from public.terminal_positions where link_id = lid) + (select count(*) from public.terminal_orders where link_id = lid)
          + (select count(*) from public.terminal_commands where link_id = lid and kind in ('market', 'pending') and status in ('queued', 'sent'));
  if open_n >= st.max_positions then raise exception 'You are at your limit of % open trades.', st.max_positions using errcode = 'P0001'; end if;
  -- A netting account merges every order on a symbol into one position, so the count above never grows there:
  -- the position itself is capped at (largest order x most open trades), orders on their way included.
  if not bybit and not coalesce((select hedging from public.terminal_links where id = lid), true)
     and coalesce((select sum(volume) from public.terminal_positions where link_id = lid and symbol = p_symbol and side = p_side), 0)
       + coalesce((select sum(volume) from public.terminal_commands where link_id = lid and kind in ('market', 'pending') and symbol = p_symbol and side = p_side and status in ('queued', 'sent')), 0)
       + p_volume > st.max_lot * st.max_positions then
    raise exception 'This would take the % position above your limits (% lots).', p_symbol, trim_scale(st.max_lot * st.max_positions) using errcode = 'P0001';
  end if;
  if bybit and (coalesce((select sum(volume) from public.terminal_positions where link_id = lid and symbol = p_symbol and side = p_side), 0)
       + coalesce((select sum(volume) from public.terminal_commands where link_id = lid and kind in ('market', 'pending') and symbol = p_symbol and side = p_side and status in ('queued', 'sent')), 0)
       + p_volume) * y.ask > st.max_value * st.max_positions then
    raise exception 'This would take the % position above your limits (% USDT).', p_symbol, trim_scale(st.max_value * st.max_positions) using errcode = 'P0001';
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

/** Settings of the link the page is on; Bybit adds the largest order value in USDT. */
create or replace function public.terminal_save_settings(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare own uuid := public.terminal_own_link();
begin
  if not public.terminal_ok() or own is null then raise exception 'link your % first', case when public.terminal_venue() = 'bybit' then 'Bybit account' else 'MT5' end using errcode = '42501'; end if;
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
    max_value        = coalesce((p ->> 'max_value')::numeric, max_value),
    updated_at = now()
  where link_id = own;
end $$;

/** Bybit: set the leverage of a contract (both sides, one-way mode). */
create or replace function public.terminal_leverage(p_symbol text, p_leverage numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare lid uuid; cid uuid;
begin
  if public.terminal_venue() <> 'bybit' then raise exception 'Leverage is set in MT5 for this account.' using errcode = 'P0001'; end if;
  lid := public.terminal_guard();
  if not public.terminal_symbol_ok(p_symbol) or not exists (select 1 from public.terminal_symbols where link_id = lid and symbol = p_symbol) then
    raise exception 'Bybit has not sent this symbol yet.' using errcode = 'P0001';
  end if;
  if p_leverage is null or p_leverage < 1 or p_leverage > 200 or p_leverage * 100 <> round(p_leverage * 100) then
    raise exception 'Leverage goes from 1 to the contract''s maximum, in steps of 0.01.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.terminal_commands where link_id = lid and kind = 'leverage' and symbol = p_symbol and status in ('queued', 'sent')) then
    raise exception 'A leverage change for % is still in progress.', p_symbol using errcode = 'P0001';
  end if;
  insert into public.terminal_commands (link_id, user_id, kind, symbol, volume, expires_at)
  values (lid, auth.uid(), 'leverage', p_symbol, p_leverage, now() + interval '15 seconds')
  returning terminal_commands.id into cid;
  return cid;
end $$;

create or replace function public.terminal_sync(p_key text, p jsonb) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare res text; lk record; cur bigint; mv numeric;
begin
  res := public.terminal_sync_core(p_key, p);
  if res not like 'cfg|%' then return res; end if;      -- unknown key or no access: nothing is stored
  select id, account_login, venue into lk from public.terminal_links where key_hash = public.hash_key(p_key);
  if not found then return res; end if;

  -- the whole list replaces the first 2000 the core kept; folders line up with the names
  if jsonb_typeof(p -> 'mw') = 'array' then
    update public.terminal_links set (market_watch, market_paths) = (
      select coalesce(array_agg(q.s order by q.n), '{}'), coalesce(array_agg(q.f order by q.n), '{}')
      from (select x.s, x.n,
                   case when jsonb_typeof(p -> 'mwp') = 'array' and coalesce(p -> 'mwp' ->> (x.n::int - 1), '') ~ '^[A-Za-z0-9 ._#+!$&()/,-]{0,64}$'
                        then coalesce(p -> 'mwp' ->> (x.n::int - 1), '') else '' end as f
            from jsonb_array_elements_text(p -> 'mw') with ordinality as x(s, n)
            where public.terminal_symbol_ok(x.s)
            order by x.n limit 20000) q)
    where id = lk.id;
  end if;

  -- Bybit: the liquidation price of each position, and the order value limit the EA checks again
  if lk.venue = 'bybit' then
    if jsonb_typeof(p -> 'pos') = 'array' then
      update public.terminal_positions t set liq = nullif(x.lq, 0)
        from jsonb_to_recordset(p -> 'pos') as x(t bigint, lq numeric) where t.link_id = lk.id and t.ticket = x.t;
    end if;
    select max_value into mv from public.terminal_settings where link_id = lk.id;
    res := res || ';v|' || coalesce(mv, 0);
  end if;

  if lk.account_login is null then return res; end if;

  if jsonb_typeof(p -> 'hist') = 'array' then
    insert into public.terminal_trades (link_id, deal, account_login, position_id, symbol, side, volume, price_open, price_close, opened_at, closed_at, closed_msc, sl, tp, reason, magic, comment, digits)
    select lk.id, x.d, lk.account_login, x.pos, x.s, x.sd, x.v, x.o, x.c, nullif(x.ot, 0), x.ct, x.cm, nullif(x.sl, 0), nullif(x.tp, 0),
           case when x.r in ('sl', 'tp', 'stopout', 'expert', 'manual') then x.r end, x.m, left(x.cmt, 64), x.dg
    from jsonb_to_recordset(p -> 'hist') as x(d bigint, pos bigint, s text, sd text, v numeric, o numeric, c numeric, ot bigint, ct bigint, cm bigint,
                                               sl numeric, tp numeric, r text, m bigint, cmt text, dg integer)
    where x.d is not null and x.sd in ('buy', 'sell') and x.v > 0 and x.o > 0 and x.c > 0 and x.ct > 0 and x.cm > 0 and public.terminal_symbol_ok(x.s)
    limit 200
    on conflict (link_id, deal) do update set account_login = excluded.account_login, position_id = excluded.position_id, symbol = excluded.symbol,
      side = excluded.side, volume = excluded.volume, price_open = excluded.price_open, price_close = excluded.price_close, opened_at = excluded.opened_at,
      closed_at = excluded.closed_at, closed_msc = excluded.closed_msc, sl = excluded.sl, tp = excluded.tp, reason = excluded.reason, magic = excluded.magic,
      comment = excluded.comment, digits = excluded.digits;
    -- the newest 5000 trades of a link are kept
    delete from public.terminal_trades where link_id = lk.id
      and closed_msc < (select closed_msc from public.terminal_trades where link_id = lk.id order by closed_msc desc offset 5000 limit 1);
  end if;

  select coalesce(max(closed_msc), 0) into cur from public.terminal_trades where link_id = lk.id and account_login = lk.account_login;
  return res || ';h|' || cur;
end $$;
revoke all on function public.terminal_sync(text, jsonb) from public;
grant execute on function public.terminal_sync(text, jsonb) to anon, authenticated;

/** One row per member with pattern alerts on: where their candles come from (their MT5, else the MT5 house feed). */
create or replace function public.terminal_scan_jobs() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'link_id', l.id, 'tfs', to_jsonb(w.tfs), 'primed', w.primed_at is not null,
           'symbols', to_jsonb(coalesce((select array_agg(x) from (select unnest(s.watch) x limit 40) q), '{}')))), '[]'::jsonb)
    from public.terminal_pattern_watch w
    join public.profiles p on p.id = w.user_id and p.status = 'active'
    join public.terminal_links l on l.id = coalesce((select id from public.terminal_links where user_id = w.user_id and venue = 'mt5'),
                                                     (select id from public.terminal_links where is_house and venue = 'mt5'))
    join public.terminal_settings s on s.link_id = l.id
   where cardinality(w.tfs) > 0 and public.has_channel(w.user_id, 'terminal') and l.last_sync > now() - interval '30 seconds';
$$;

revoke all on function public.terminal_venue(), public.terminal_coin(text) from public, anon, authenticated;
revoke all on function public.terminal_use(text), public.terminal_venues(), public.terminal_leverage(text, numeric) from public, anon;
grant execute on function public.terminal_use(text), public.terminal_venues(), public.terminal_leverage(text, numeric) to authenticated;
