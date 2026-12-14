-- Terminal workspace: several charts at once, drawings, price alerts, pattern alerts and what was sent.
-- Like the rest of the terminal, every table is closed to the app; the page goes through functions.

alter table public.signal_channels drop constraint signal_channels_kind_check;
alter table public.signal_channels add constraint signal_channels_kind_check check (kind in ('forex','wann','stocks','crypto','terminal','copy','alerts'));
insert into public.signal_channels (key, label, kind, symbols, default_enabled, sort) values ('alerts', 'Alerts', 'alerts', '{}', false, 70)
on conflict (key) do nothing;

-- what a member drew on a symbol (pen, lines, boxes, text): theirs alone, the same on every timeframe
create table public.terminal_drawings (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  symbol     text not null,
  data       jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, symbol)
);

-- a price level somebody is waiting for
create table public.terminal_alerts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  link_id     uuid not null references public.terminal_links(id) on delete cascade,   -- the MT5 whose prices decide
  symbol      text not null,
  price       numeric not null check (price > 0),
  side        text not null check (side in ('above', 'below')),   -- fires when the price is at or beyond the level on this side
  note        text,
  audience    text not null default 'me' check (audience in ('me', 'members')),
  status      text not null default 'active' check (status in ('active', 'fired')),
  created_at  timestamptz not null default now(),
  fired_at    timestamptz,
  fired_price numeric
);
create index terminal_alerts_waiting on public.terminal_alerts (link_id, symbol) where status = 'active';
create index terminal_alerts_user on public.terminal_alerts (user_id, created_at desc);

-- the timeframes a member wants pattern alerts on, and the shapes already told
create table public.terminal_pattern_watch (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  tfs        text[] not null default '{}',
  audience   text not null default 'me' check (audience in ('me', 'members')),
  primed_at  timestamptz,                -- null until the first scan: what is already on the charts is not news
  updated_at timestamptz not null default now()
);
create table public.terminal_pattern_seen (
  user_id uuid not null references public.profiles(id) on delete cascade,
  key     text not null,
  at      timestamptz not null default now(),
  primary key (user_id, key)
);

-- everything to be pushed, and afterwards the record of what was sent
create table public.terminal_notices (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,   -- who set the alert
  audience   text not null check (audience in ('me', 'members')),
  kind       text not null check (kind in ('price', 'pattern')),
  symbol     text,
  tf         text,
  title      text not null,
  body       text not null,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  sent_count integer
);
create index terminal_notices_unsent on public.terminal_notices (id) where sent_at is null;

alter table public.terminal_drawings enable row level security;
alter table public.terminal_alerts enable row level security;
alter table public.terminal_pattern_watch enable row level security;
alter table public.terminal_pattern_seen enable row level security;
alter table public.terminal_notices enable row level security;
revoke all on public.terminal_drawings, public.terminal_alerts, public.terminal_pattern_watch, public.terminal_pattern_seen, public.terminal_notices from anon, authenticated;

-- ---------- prices for alerts, with no page open ----------
create or replace function public.terminal_extra_symbols(p_link uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(s), '{}') from (select distinct symbol as s from public.terminal_alerts where link_id = p_link and status = 'active' limit 60) q;
$$;

/** Runs every time MT5 reports a price: an alert whose level is reached fires once and becomes a notice to send. */
create or replace function public.terminal_alerts_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare a public.terminal_alerts%rowtype; d integer := least(greatest(coalesce(new.digits, 5), 0), 8); fired boolean := false;
begin
  if new.bid is null then return new; end if;
  for a in
    update public.terminal_alerts set status = 'fired', fired_at = now(), fired_price = new.bid
     where link_id = new.link_id and symbol = new.symbol and status = 'active'
       and ((side = 'above' and new.bid >= price) or (side = 'below' and new.bid <= price))
    returning *
  loop
    insert into public.terminal_notices (user_id, audience, kind, symbol, title, body)
    values (a.user_id, a.audience, 'price', a.symbol,
            a.symbol || case a.side when 'above' then ' is up at ' else ' is down at ' end || round(a.price, d),
            coalesce(nullif(btrim(a.note), '') || '. ', '') || 'Price now ' || round(new.bid, d) || '.');
    fired := true;
  end loop;
  if fired then
    -- Wake the sender now rather than at the next minute. If that call cannot be made (no pg_net on this database,
    -- function not deployed) the minute job still sends the notice, so a failure here must never undo the price update.
    begin
      if to_regprocedure('private.call_function(text,jsonb)') is not null then
        execute $q$ select private.call_function('terminal-alerts', '{"action":"notify"}'::jsonb) $q$;
      end if;
    exception when others then null;
    end;
  end if;
  return new;
end $$;
create trigger terminal_symbols_alerts after insert or update of bid on public.terminal_symbols
for each row execute function public.terminal_alerts_check();

-- ---------- the page ----------
/** The last candles of several open charts in one call (a grid, or a chart in its own window). Each counts as watched. */
create or replace function public.terminal_tails(p_charts jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare feed uuid; ch record; res jsonb := '{}'::jsonb;
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  feed := public.terminal_feed_link();
  if feed is null or jsonb_typeof(p_charts) <> 'array' then return res; end if;
  for ch in select distinct x.s, x.tf from jsonb_to_recordset(p_charts) as x(s text, tf text)
            where public.terminal_symbol_ok(x.s) and public.terminal_tf_ok(x.tf) limit 8 loop
    continue when not public.terminal_listed(feed, ch.s);
    insert into public.terminal_watchers (link_id, user_id, symbol, tf, until) values (feed, auth.uid(), ch.s, ch.tf, now() + interval '8 seconds')
    on conflict (link_id, user_id, symbol, tf) do update set until = excluded.until;
    res := res || jsonb_build_object(ch.s || '|' || ch.tf, coalesce((select jsonb_agg(jsonb_build_array(x.t, x.o, x.h, x.l, x.c, x.v) order by x.t)
      from (select b.t, b.o, b.h, b.l, b.c, b.v from public.terminal_bars b where b.link_id = feed and b.symbol = ch.s and b.tf = ch.tf order by b.t desc limit 3) x), '[]'::jsonb));
  end loop;
  return res;
end $$;

create or replace function public.terminal_drawings(p_symbol text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  return coalesce((select data from public.terminal_drawings where user_id = auth.uid() and symbol = p_symbol), '[]'::jsonb);
end $$;

create or replace function public.terminal_save_drawings(p_symbol text, p_data jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  if not public.terminal_symbol_ok(p_symbol) then raise exception 'unknown symbol' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_data) <> 'array' then raise exception 'drawings must be a list' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_data) > 400 or length(p_data::text) > 300000 then
    raise exception 'Too much drawn on this chart. Remove something first.' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_data) = 0 then
    delete from public.terminal_drawings where user_id = auth.uid() and symbol = p_symbol;
  else
    insert into public.terminal_drawings (user_id, symbol, data) values (auth.uid(), p_symbol, p_data)
    on conflict (user_id, symbol) do update set data = excluded.data, updated_at = now();
  end if;
end $$;

/** The side an alert waits on, from where the price is now. */
create or replace function public.terminal_alert_side(p_link uuid, p_symbol text, p_price numeric) returns text
language plpgsql stable security definer set search_path = public as $$
declare now_bid numeric;
begin
  select bid into now_bid from public.terminal_symbols where link_id = p_link and symbol = p_symbol and quoted > now() - interval '5 minutes';
  if now_bid is null then raise exception 'No recent price for %. Open its chart, then set the alert.', p_symbol using errcode = 'P0001'; end if;
  if p_price = now_bid then raise exception 'The price is already there.' using errcode = 'P0001'; end if;
  return case when p_price > now_bid then 'above' else 'below' end;
end $$;

create or replace function public.terminal_alert_add(p_symbol text, p_price numeric, p_note text default null, p_members boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare feed uuid; aid uuid;
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  feed := public.terminal_feed_link();
  if feed is null then raise exception 'Link an MT5 first.' using errcode = 'P0001'; end if;
  if not (public.terminal_symbol_ok(p_symbol) and public.terminal_listed(feed, p_symbol)) then raise exception 'unknown symbol' using errcode = 'P0001'; end if;
  if p_price is null or p_price <= 0 then raise exception 'Enter a price.' using errcode = 'P0001'; end if;
  if coalesce(p_members, false) and not public.is_admin() then raise exception 'Only an admin can send an alert to members.' using errcode = '42501'; end if;
  if (select count(*) from public.terminal_alerts where user_id = auth.uid() and status = 'active') >= 50 then
    raise exception 'You have 50 alerts waiting. Remove one first.' using errcode = 'P0001';
  end if;
  insert into public.terminal_alerts (user_id, link_id, symbol, price, side, note, audience)
  values (auth.uid(), feed, p_symbol, p_price, public.terminal_alert_side(feed, p_symbol, p_price), nullif(left(btrim(coalesce(p_note, '')), 140), ''),
          case when coalesce(p_members, false) then 'members' else 'me' end)
  returning id into aid;
  return aid;
end $$;

/** Move an alert to another price (a fired one is set again). */
create or replace function public.terminal_alert_move(p_id uuid, p_price numeric) returns void
language plpgsql security definer set search_path = public as $$
declare a public.terminal_alerts%rowtype;
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  select * into a from public.terminal_alerts where id = p_id and user_id = auth.uid();
  if not found then raise exception 'That alert is gone.' using errcode = 'P0001'; end if;
  if p_price is null or p_price <= 0 then raise exception 'Enter a price.' using errcode = 'P0001'; end if;
  update public.terminal_alerts set price = p_price, side = public.terminal_alert_side(a.link_id, a.symbol, p_price), status = 'active', fired_at = null, fired_price = null
   where id = p_id;
end $$;

create or replace function public.terminal_alert_remove(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in' using errcode = '42501'; end if;
  delete from public.terminal_alerts where id = p_id and user_id = auth.uid();
end $$;

/** The caller's alerts (waiting first, then the last fired ones) and their pattern alert settings. */
create or replace function public.terminal_alerts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare w public.terminal_pattern_watch%rowtype;
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  select * into w from public.terminal_pattern_watch where user_id = auth.uid();
  return jsonb_build_object(
    'alerts', coalesce((select jsonb_agg(to_jsonb(x) - 'user_id' - 'link_id' order by (x.status = 'active') desc, coalesce(x.fired_at, x.created_at) desc)
      from (select * from public.terminal_alerts where user_id = auth.uid() and (status = 'active' or fired_at > now() - interval '7 days')
             order by (status = 'active') desc, coalesce(fired_at, created_at) desc limit 80) x), '[]'::jsonb),
    'pattern_tfs', to_jsonb(coalesce(w.tfs, '{}')), 'pattern_members', coalesce(w.audience, 'me') = 'members',
    'can_members', public.is_admin());
end $$;

/** Which timeframes to scan for new shapes. Fifteen minutes and up: the scan runs every five minutes. */
create or replace function public.terminal_pattern_watch_set(p_tfs text[], p_members boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare tfs text[];
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  if coalesce(p_members, false) and not public.is_admin() then raise exception 'Only an admin can send an alert to members.' using errcode = '42501'; end if;
  select coalesce(array_agg(distinct x), '{}') into tfs from unnest(coalesce(p_tfs, '{}')) x where x in ('M15', 'M30', 'H1', 'H4', 'D1', 'W1');
  if cardinality(tfs) > 4 then raise exception 'Up to four timeframes.' using errcode = 'P0001'; end if;
  insert into public.terminal_pattern_watch (user_id, tfs, audience) values (auth.uid(), tfs, case when coalesce(p_members, false) then 'members' else 'me' end)
  on conflict (user_id) do update set
    primed_at = case when public.terminal_pattern_watch.tfs @> excluded.tfs then public.terminal_pattern_watch.primed_at else null end,   -- a new timeframe starts quiet
    tfs = excluded.tfs, audience = excluded.audience, updated_at = now();
end $$;

/** What was sent to the caller: their own alerts, and the members' ones while their Alerts switch is on. */
create or replace function public.terminal_notices_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); member boolean;
begin
  if me is null or not exists (select 1 from public.profiles where id = me and status = 'active') then raise exception 'sign in' using errcode = '42501'; end if;
  member := public.has_channel(me, 'alerts');
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'symbol', symbol, 'tf', tf, 'title', title, 'body', body, 'at', created_at) order by id desc)
    from (select * from public.terminal_notices where user_id = me or (audience = 'members' and member) order by id desc limit 60) x), '[]'::jsonb);
end $$;

-- ---------- the sender and the scanner (edge function, service role) ----------
/** Take up to p_limit unsent notices; each is handed out once. */
create or replace function public.terminal_notices_claim(p_limit integer default 20) returns setof public.terminal_notices
language sql security definer set search_path = public as $$
  update public.terminal_notices set sent_at = now()
   where id in (select id from public.terminal_notices where sent_at is null order by id limit least(greatest(p_limit, 1), 100) for update skip locked)
  returning *;
$$;

/** Who gets a notice: the member who set it, plus every member with the Alerts switch when it is for members. */
create or replace function public.terminal_notice_recipients(p_id bigint) returns setof uuid
language sql stable security definer set search_path = public as $$
  select n.user_id from public.terminal_notices n join public.profiles p on p.id = n.user_id and p.status = 'active' where n.id = p_id
  union
  select u from public.terminal_notices n, public.channel_users('alerts') u where n.id = p_id and n.audience = 'members';
$$;

/** One row per member with pattern alerts on: where their candles come from and which charts to read. */
create or replace function public.terminal_scan_jobs() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'link_id', l.id, 'tfs', to_jsonb(w.tfs), 'primed', w.primed_at is not null,
           'symbols', to_jsonb(coalesce((select array_agg(x) from (select unnest(s.watch) x limit 40) q), '{}')))), '[]'::jsonb)
    from public.terminal_pattern_watch w
    join public.profiles p on p.id = w.user_id and p.status = 'active'
    join public.terminal_links l on l.id = coalesce((select id from public.terminal_links where user_id = w.user_id), (select id from public.terminal_links where is_house))
    join public.terminal_settings s on s.link_id = l.id
   where cardinality(w.tfs) > 0 and public.has_channel(w.user_id, 'terminal') and l.last_sync > now() - interval '30 seconds';
$$;

/** Candles for the scanner. Asks MT5 for a fresh set when they are older than four minutes; "fresh" says whether
    what comes back is recent enough to scan (MT5 answered in the last fifteen minutes). */
create or replace function public.terminal_scan_bars(p_link uuid, p_symbol text, p_tf text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare served timestamptz;
begin
  if not (public.terminal_symbol_ok(p_symbol) and public.terminal_tf_ok(p_tf) and public.terminal_listed(p_link, p_symbol)) then
    return jsonb_build_object('fresh', false, 'bars', '[]'::jsonb);
  end if;
  perform public.terminal_request_bars(p_link, p_symbol, p_tf, 400, interval '4 minutes');
  select served_at into served from public.terminal_bar_requests where link_id = p_link and symbol = p_symbol and tf = p_tf;
  return jsonb_build_object('fresh', served is not null and served > now() - interval '15 minutes',
    'bars', coalesce((select jsonb_agg(jsonb_build_array(t, o, h, l, c, v) order by t)
      from (select t, o, h, l, c, v from public.terminal_bars where link_id = p_link and symbol = p_symbol and tf = p_tf order by t desc limit 400) x), '[]'::jsonb));
end $$;

/** The scanner reports the shapes it sees for one member. New ones become notices, unless this is the member's first
    scan (p_prime): then they are only remembered. Returns how many notices were made. */
create or replace function public.terminal_scan_report(p_user uuid, p_found jsonb, p_prime boolean default false) returns integer
language plpgsql security definer set search_path = public as $$
declare w public.terminal_pattern_watch%rowtype; f record; n integer := 0; added integer;
begin
  select * into w from public.terminal_pattern_watch where user_id = p_user;
  if not found then return 0; end if;
  for f in select * from jsonb_to_recordset(coalesce(p_found, '[]'::jsonb)) as x(key text, symbol text, tf text, title text, body text) limit 200 loop
    continue when f.key is null or f.title is null;
    insert into public.terminal_pattern_seen (user_id, key) values (p_user, left(f.key, 200)) on conflict do nothing;
    get diagnostics added = row_count;
    if added > 0 and w.primed_at is not null and n < 10 then   -- never a flood: ten per scan at most
      insert into public.terminal_notices (user_id, audience, kind, symbol, tf, title, body)
      values (p_user, w.audience, 'pattern', left(f.symbol, 32), left(f.tf, 4), left(f.title, 120), left(coalesce(f.body, ''), 300));
      n := n + 1;
    end if;
  end loop;
  if w.primed_at is null and p_prime then update public.terminal_pattern_watch set primed_at = now() where user_id = p_user; end if;
  delete from public.terminal_pattern_seen where user_id = p_user and at < now() - interval '60 days';
  delete from public.terminal_notices where created_at < now() - interval '60 days';
  return n;
end $$;

-- who may call what
revoke all on function public.terminal_alerts_check(), public.terminal_alert_side(uuid, text, numeric), public.terminal_notices_claim(integer),
  public.terminal_notice_recipients(bigint), public.terminal_scan_jobs(), public.terminal_scan_bars(uuid, text, text),
  public.terminal_scan_report(uuid, jsonb, boolean), public.terminal_extra_symbols(uuid) from public, anon, authenticated;
grant execute on function public.terminal_notices_claim(integer), public.terminal_notice_recipients(bigint), public.terminal_scan_jobs(),
  public.terminal_scan_bars(uuid, text, text), public.terminal_scan_report(uuid, jsonb, boolean) to service_role;
revoke all on function public.terminal_tails(jsonb), public.terminal_drawings(text), public.terminal_save_drawings(text, jsonb),
  public.terminal_alert_add(text, numeric, text, boolean), public.terminal_alert_move(uuid, numeric), public.terminal_alert_remove(uuid),
  public.terminal_alerts(), public.terminal_pattern_watch_set(text[], boolean), public.terminal_notices_list() from public, anon;
grant execute on function public.terminal_tails(jsonb), public.terminal_drawings(text), public.terminal_save_drawings(text, jsonb),
  public.terminal_alert_add(text, numeric, text, boolean), public.terminal_alert_move(uuid, numeric), public.terminal_alert_remove(uuid),
  public.terminal_alerts(), public.terminal_pattern_watch_set(text[], boolean), public.terminal_notices_list() to authenticated;
