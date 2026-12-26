-- Auto trading of a strategy (Gold Breakout first) on a member's own MT5 through J_Terminal.
-- Who: an admin allows it (switch "autotrade"), the member has the strategy's channel, the Terminal switch and an MT5
-- link, and turns "Auto-trade <strategy>" on themselves. Off by default; a global pause (on until the owner lifts it)
-- stops every new auto trade. J checks what it knows when a signal arrives and queues one `auto` command per member;
-- J_Terminal (1.14+) sizes it from live equity, checks the price drift and its limits, opens at market with the
-- strategy's stop, target and trailing rule from its own fill, and answers filled or skipped. Displays use pips.

-- ---------- the admin switch and the strategy rule ----------
alter table public.signal_channels drop constraint signal_channels_kind_check;
alter table public.signal_channels add constraint signal_channels_kind_check
  check (kind in ('forex','wann','stocks','crypto','terminal','copy','alerts','autotrade'));
insert into public.signal_channels (key, label, kind, symbols, default_enabled, sort)
values ('autotrade', 'Auto trading', 'autotrade', '{}', false, 65)
on conflict (key) do nothing;

-- how a strategy is auto-traded: stop and target as shares of the fill, trailing start and distance as shares of the
-- entry, the largest price drift from the signal's entry, and the oldest signal that may still be queued
alter table public.signal_channels add column auto_rule jsonb;
update public.signal_channels
   set auto_rule = '{"sl":0.005,"tp":0.01,"trail_start":0.005,"trail_dist":0.001,"drift":0.001,"max_age_sec":60}'
 where key = 'gold_breakout';

-- every new auto trade waits until the owner lifts this
insert into public.settings (key, value) values ('autotrade_paused', 'true'::jsonb) on conflict (key) do nothing;

-- ---------- the member's choice per strategy (closed to the app; read and written through the functions below) ----------
create table public.strategy_autotrade (
  user_id     uuid not null references public.profiles(id) on delete cascade,
  channel_key text not null references public.signal_channels(key) on delete cascade,
  enabled     boolean not null default false,
  risk_pct    numeric not null default 0.5 check (risk_pct >= 0.25 and risk_pct <= 2),
  updated_at  timestamptz not null default now(),
  primary key (user_id, channel_key)
);
alter table public.strategy_autotrade enable row level security;
revoke all on public.strategy_autotrade from anon, authenticated;

-- ---------- auto commands ride on the terminal's order queue ----------
alter table public.terminal_commands drop constraint terminal_commands_kind_check;
alter table public.terminal_commands add constraint terminal_commands_kind_check
  check (kind in ('market','pending','modify','close','cancel','leverage','auto'));
alter table public.terminal_commands add column signal_id uuid references public.signals(id) on delete set null;
alter table public.terminal_commands add column auto jsonb;     -- risk, entry, t, drift, sl, tp, trail_start, trail_dist, label, channel
create unique index terminal_commands_auto_once on public.terminal_commands (signal_id, user_id) where kind = 'auto';

alter table public.terminal_notices drop constraint terminal_notices_kind_check;
alter table public.terminal_notices add constraint terminal_notices_kind_check check (kind in ('price', 'pattern', 'auto'));

/** "1.14" >= "1.9"? Versions compared number by number; anything unreadable is too old. */
create or replace function public.terminal_version_at_least(p_v text, p_min text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(case when coalesce(p_v, '') ~ '^[0-9]+(\.[0-9]+)*$'
                       then string_to_array(p_v, '.')::int[] >= string_to_array(p_min, '.')::int[] end, false);
$$;

/** The member's broker name for a base symbol ("XAUUSD" -> "XAUUSDm"), from their MT5's own list: the exact name first. */
create or replace function public.terminal_broker_symbol(p_link uuid, p_base text) returns text
language sql stable security definer set search_path = public as $$
  select m from public.terminal_links l, unnest(l.market_watch) with ordinality u(m, n)
   where l.id = p_link and public.base_symbol(m) = p_base
   order by (m = p_base) desc, n limit 1;
$$;

-- ---------- what the member sees and sets ----------
/** Why auto trading of a strategy is not available to a member, or null when it is (the pause is reported apart). */
create or replace function public.autotrade_blocker(p_user uuid, p_channel text) returns text
language sql stable security definer set search_path = public as $$
  select case
    when not public.has_channel(p_user, 'autotrade') then 'An admin has not allowed auto trading for you.'
    when not public.has_channel(p_user, p_channel) then 'You don''t get ' || (select label from public.signal_channels where key = p_channel) || ' signals.'
    when not public.has_channel(p_user, 'terminal') then 'You don''t have the Terminal.'
    when not exists (select 1 from public.terminal_links where user_id = p_user and venue = 'mt5' and not is_house) then 'Link your MT5 with J_Terminal first.'
    when not exists (select 1 from public.terminal_links where user_id = p_user and venue = 'mt5' and not is_house and public.terminal_version_at_least(ea_version, '1.14'))
      then 'Update J_Terminal in your MT5 to version 1.14 or later.'
  end;
$$;

/** Each auto-tradable strategy for the caller: available or why not, their choice, and what the minimum account needs. */
create or replace function public.autotrade_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); lid uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  select id into lid from public.terminal_links where user_id = me and venue = 'mt5' and not is_house;
  return jsonb_build_object(
    'paused', coalesce((public.setting_json('autotrade_paused') #>> '{}')::boolean, true),
    'strategies', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', c.key, 'label', c.label, 'tag', c.tag, 'rule', c.auto_rule,
        'blocker', public.autotrade_blocker(me, c.key),
        'enabled', coalesce(a.enabled, false), 'risk_pct', coalesce(a.risk_pct, 0.5),
        -- the member's own gold symbol, for the smallest account at today's price
        'symbol', (select to_jsonb(y) - 'link_id' from public.terminal_symbols y
                    where y.link_id = lid and y.symbol = public.terminal_broker_symbol(lid, coalesce(c.symbols[1], case when c.key like 'gold%' then 'XAUUSD' end)))
      ) order by c.sort)
      from public.signal_channels c
      left join public.strategy_autotrade a on a.user_id = me and a.channel_key = c.key
      where c.auto_rule is not null), '[]'::jsonb));
end $$;

/** Turn auto trading of a strategy on or off and set its risk per trade (0.25% to 2% of equity). */
create or replace function public.autotrade_set(p_channel text, p_enabled boolean, p_risk numeric) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); why text;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if not exists (select 1 from public.signal_channels where key = p_channel and auto_rule is not null) then
    raise exception 'That strategy cannot be auto-traded.' using errcode = 'P0001';
  end if;
  if p_risk is null or p_risk < 0.25 or p_risk > 2 then raise exception 'Risk per trade must be between 0.25%% and 2%%.' using errcode = 'P0001'; end if;
  if p_enabled then
    why := public.autotrade_blocker(me, p_channel);
    if why is not null then raise exception '%', why using errcode = 'P0001'; end if;
  end if;
  insert into public.strategy_autotrade (user_id, channel_key, enabled, risk_pct, updated_at)
  values (me, p_channel, p_enabled, round(p_risk, 2), now())
  on conflict (user_id, channel_key) do update set enabled = excluded.enabled, risk_pct = excluded.risk_pct, updated_at = now();
end $$;

-- ---------- queueing: one auto command per eligible member, when a strategy's signal is stored ----------
create or replace function public.autotrade_queue(p_signal uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare s public.signals%rowtype; rule jsonb; lbl text; n integer;
begin
  select * into s from public.signals where id = p_signal;
  if not found or s.is_test or s.channel_key is null or s.order_type <> 'market' then return 0; end if;
  select auto_rule, label into rule, lbl from public.signal_channels where key = s.channel_key;
  if rule is null then return 0; end if;
  if coalesce((public.setting_json('autotrade_paused') #>> '{}')::boolean, true) then return 0; end if;
  if coalesce(s.sent_at, s.created_at) < now() - make_interval(secs => coalesce((rule ->> 'max_age_sec')::numeric, 60)) then return 0; end if;

  with cand as (
    select p.id as user_id, lk.id as link_id, a.risk_pct, public.terminal_broker_symbol(lk.id, s.base_symbol) as sym
      from public.strategy_autotrade a
      join public.profiles p on p.id = a.user_id and p.status = 'active'
      join public.terminal_links lk on lk.user_id = p.id and lk.venue = 'mt5' and not lk.is_house
      join public.terminal_settings st on st.link_id = lk.id
     where a.channel_key = s.channel_key and a.enabled
       and public.has_channel(p.id, 'autotrade') and public.has_channel(p.id, s.channel_key) and public.has_channel(p.id, 'terminal')
       and lk.last_sync > now() - interval '10 seconds' and st.trading_enabled and coalesce(lk.trade_allowed, false)
       and public.terminal_version_at_least(lk.ea_version, '1.14')
  ), ins as (
    insert into public.terminal_commands (link_id, user_id, kind, symbol, side, order_type, volume, price, expires_at, signal_id, auto)
    select c.link_id, c.user_id, 'auto', c.sym, s.direction, 'market', 0, s.entry, now() + interval '20 seconds', s.id,
           jsonb_build_object('risk', c.risk_pct, 'entry', s.entry, 't', floor(extract(epoch from coalesce(s.sent_at, s.created_at)))::bigint,
                              'drift', rule -> 'drift', 'sl', rule -> 'sl', 'tp', rule -> 'tp', 'trail_start', rule -> 'trail_start',
                              'trail_dist', rule -> 'trail_dist', 'label', lbl, 'channel', s.channel_key)
      from cand c where c.sym is not null
    on conflict (signal_id, user_id) where kind = 'auto' do nothing
    returning 1)
  select count(*) into n from ins;
  return n;
end $$;

-- ---------- the sync answer: auto commands only to J_Terminal 1.14+, as their own record ----------
-- a|id|symbol|side|risk|entry|signal_epoch|drift|sl|tp|trail_start|trail_dist|label|ttl_ms
-- Older EAs never see one: their queued auto commands are refused here before the core hands commands over.
create or replace function public.terminal_sync(p_key text, p jsonb) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare res text; lk record; cur bigint; mv numeric; autos text := ''; taken uuid[] := '{}'; a record;
begin
  select id, venue, ea_version into lk from public.terminal_links where key_hash = public.hash_key(p_key);
  if found then
    if lk.venue = 'mt5' and public.terminal_version_at_least(coalesce(p ->> 'v', lk.ea_version), '1.14') then
      for a in
        update public.terminal_commands set status = 'sent', sent_at = now()
         where link_id = lk.id and kind = 'auto' and status = 'queued' and expires_at > now()
        returning id, symbol, side, auto, greatest(0, floor(extract(epoch from (expires_at - now())) * 1000))::bigint as ttl
      loop
        taken := taken || a.id;
        autos := autos || ';' || concat_ws('|', 'a', a.id, translate(coalesce(a.symbol, ''), '|;', ''), a.side,
          -- every field is present, empty when unknown (concat_ws would drop a null and shift the rest)
          coalesce(a.auto ->> 'risk', ''), coalesce(a.auto ->> 'entry', ''), coalesce(a.auto ->> 't', ''), coalesce(a.auto ->> 'drift', ''),
          coalesce(a.auto ->> 'sl', ''), coalesce(a.auto ->> 'tp', ''), coalesce(a.auto ->> 'trail_start', ''), coalesce(a.auto ->> 'trail_dist', ''),
          translate(coalesce(a.auto ->> 'label', ''), '|;,', ''), coalesce(a.ttl::text, ''));
      end loop;
    else
      update public.terminal_commands set status = 'rejected', done_at = now(),
             message = 'Update J_Terminal to 1.14 or later for auto trading. Nothing was sent to the broker.'
       where link_id = lk.id and kind = 'auto' and status = 'queued';
    end if;
  end if;

  res := public.terminal_sync_core(p_key, p);
  if res not like 'cfg|%' then                          -- unknown key or no access: nothing is stored or handed over
    if cardinality(taken) > 0 then update public.terminal_commands set status = 'queued', sent_at = null where id = any (taken); end if;
    return res;
  end if;
  select id, account_login, venue into lk from public.terminal_links where key_hash = public.hash_key(p_key);
  if not found then return res; end if;
  res := res || autos;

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

-- ---------- one notice per result: opened, or skipped and why (pips, never money) ----------
create or replace function public.autotrade_notice() returns trigger
language plpgsql security definer set search_path = public as $$
declare lbl text := coalesce(new.auto ->> 'label', 'Auto trade'); side int := case when new.side = 'buy' then 1 else -1 end;
        y public.terminal_symbols%rowtype; pip numeric; d int; sl numeric; tp numeric; ts numeric; td numeric; f numeric; title text; body text;
begin
  if new.kind <> 'auto' or new.status = old.status or new.status not in ('done', 'rejected', 'expired') then return new; end if;
  if new.status = 'done' then
    select * into y from public.terminal_symbols where link_id = new.link_id and symbol = new.symbol;
    d := coalesce(y.digits, 2);
    pip := public.pip_size_for(public.base_symbol(new.symbol), d, y.point);
    f := coalesce(new.fill_price, (new.auto ->> 'entry')::numeric);
    sl := f * (1 - side * (new.auto ->> 'sl')::numeric); tp := f * (1 + side * (new.auto ->> 'tp')::numeric);
    ts := trim_scale(round(f * (new.auto ->> 'trail_start')::numeric / pip, 1)); td := trim_scale(round(f * (new.auto ->> 'trail_dist')::numeric / pip, 1));
    title := lbl || ', auto: ' || upper(new.side) || ' ' || new.symbol || ' opened';
    body := coalesce(trim_scale(new.fill_volume) || ' lots at ', 'At ') || round(f, d) || '. Stop ' || round(sl, d) || ' (−' || trim_scale(round(abs(f - sl) / pip, 1))
         || ' pips), target ' || round(tp, d) || ' (+' || trim_scale(round(abs(tp - f) / pip, 1)) || ' pips). The stop trails from +' || ts || ' pips, ' || td || ' pips behind.';
  else
    title := lbl || ', auto: skipped';
    body := 'Skipped: ' || coalesce(nullif(btrim(new.message), ''), 'MT5 did not open it.');
  end if;
  insert into public.terminal_notices (user_id, audience, kind, symbol, title, body) values (new.user_id, 'me', 'auto', new.symbol, title, body);
  begin
    if to_regprocedure('private.call_function(text,jsonb)') is not null then
      execute $q$ select private.call_function('terminal-alerts', '{"action":"notify"}'::jsonb) $q$;
    end if;
  exception when others then null;   -- the minute job still sends it
  end;
  return new;
end $$;
create trigger terminal_commands_autotrade_notice after update of status on public.terminal_commands
for each row when (new.kind = 'auto') execute function public.autotrade_notice();

revoke all on function public.terminal_version_at_least(text, text), public.terminal_broker_symbol(uuid, text), public.autotrade_blocker(uuid, text),
  public.autotrade_queue(uuid), public.autotrade_notice(), public.autotrade_state(), public.autotrade_set(text, boolean, numeric) from public, anon;
revoke all on function public.terminal_broker_symbol(uuid, text), public.autotrade_blocker(uuid, text), public.autotrade_queue(uuid), public.autotrade_notice() from authenticated;
grant execute on function public.autotrade_queue(uuid) to service_role;
grant execute on function public.autotrade_state(), public.autotrade_set(text, boolean, numeric) to authenticated;

-- The auto trades of the account the page is on, by MT5 position ticket: Positions and History name the strategy that
-- opened them (a broker rewrites the closing deal's comment, so the trade itself cannot say).
create function public.terminal_auto_tickets() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare own uuid;
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  own := public.terminal_own_link();
  if own is null then return '{}'::jsonb; end if;
  return coalesce((select jsonb_object_agg(x.ticket::text, jsonb_build_object('label', x.label, 'tag', x.tag)) from (
    select c.ticket, coalesce(nullif(c.auto ->> 'label', ''), 'Auto') as label, sc.tag from public.terminal_commands c
      left join public.signal_channels sc on sc.key = c.auto ->> 'channel'
     where c.link_id = own and c.kind = 'auto' and c.status = 'done' and c.ticket is not null
     order by c.created_at desc limit 1000) x), '{}'::jsonb);
end $$;
revoke all on function public.terminal_auto_tickets() from public, anon;
grant execute on function public.terminal_auto_tickets() to authenticated;
