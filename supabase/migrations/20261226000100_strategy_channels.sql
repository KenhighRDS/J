-- Strategy channels: a signal can belong to a strategy, not only to its symbol.
-- An EA source tied to a channel sends its signals there (Gold Breakout); an untied source keeps the symbol's channel,
-- as before. Every signal remembers its channel and, when the channel's name is not just the symbol, the strategy name
-- that notifications and cards show, so two gold strategies are never mistaken for one another.

alter table public.ea_sources add column channel_key text references public.signal_channels(key) on delete set null;
alter table public.signals add column channel_key text references public.signal_channels(key) on delete set null;
alter table public.signals add column strategy text;           -- the channel's label when it is more than the symbol ("Gold Breakout")
alter table public.signal_channels add column tag text check (tag in ('amber', 'teal'));   -- colour of the strategy's tag
create index signals_channel on public.signals (channel_key, created_at desc);

-- the existing gold channel keeps its key, switches and history under a clearer name; the new one is off by default
-- and has no symbols, so a symbol never lands in it by itself: only a tied source sends there
update public.signal_channels set label = 'Gold Retrace', tag = 'amber' where key = 'gold';
insert into public.signal_channels (key, label, kind, symbols, default_enabled, sort, tag)
values ('gold_breakout', 'Gold Breakout', 'forex', '{}', false, 21, 'teal')
on conflict (key) do nothing;

-- past signals: the channel of their symbol (all gold so far is Gold Retrace)
update public.signals s set channel_key = c.key, strategy = case when c.key = 'gold' then 'Gold Retrace' end
  from public.signal_channels c
 where s.channel_key is null and not s.is_test and c.kind = 'forex' and s.base_symbol = any (c.symbols);

/** The strategy name to show for a channel and symbol: the channel's label, unless it is only the symbol again. */
create or replace function public.strategy_name(p_channel text, p_base text) returns text
language sql stable security definer set search_path = public as $$
  select case when upper(regexp_replace(c.label, '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(coalesce(p_base, ''), '[^A-Za-z0-9]', '', 'g'))
              then null else c.label end
  from public.signal_channels c where c.key = p_channel;
$$;

-- receipts: the source's channel first, then the symbol's; the signal keeps the channel it was sent to
create or replace function public.signal_create_receipts(p_signal uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare s public.signals%rowtype; n integer; ch text;
begin
  select * into s from public.signals where id = p_signal;
  if not found then return 0; end if;
  select e.channel_key into ch from public.ea_sources e where e.id = s.ea_source_id;
  if ch is null and not s.is_test then ch := public.channel_for_symbol(s.base_symbol); end if;
  update public.signals set channel_key = ch, strategy = public.strategy_name(ch, s.base_symbol) where id = s.id;
  with targets as (
    select p.id from public.profiles p
    where p.status = 'active'
      and (not s.is_test or p.role = 'admin' or p.id = any (s.test_targets))
      and (s.is_test = false or coalesce(array_length(s.test_targets, 1), 0) = 0 or p.id = any (s.test_targets) or p.role = 'admin')
      and (s.is_test or public.has_channel(p.id, ch))
      and (s.ea_source_id is null or not exists (select 1 from public.user_source_blocks b where b.user_id = p.id and b.ea_source_id = s.ea_source_id))
  ), ins as (
    insert into public.receipts (kind, signal_id, user_id) select 'ea', s.id, id from targets
    on conflict do nothing returning 1)
  select count(*) into n from ins;
  return n;
end $$;

/** Admin: send an EA source's signals to one channel (null: back to the channel of each signal's symbol). */
create or replace function public.admin_set_ea_channel(p_id uuid, p_channel text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only' using errcode = '42501'; end if;
  if p_channel is not null and not exists (select 1 from public.signal_channels where key = p_channel and kind = 'forex') then
    raise exception 'unknown channel' using errcode = 'P0001';
  end if;
  update public.ea_sources set channel_key = p_channel where id = p_id;
  if not found then raise exception 'unknown EA source' using errcode = 'P0001'; end if;
end $$;

revoke all on function public.strategy_name(text, text) from public, anon;
revoke all on function public.signal_create_receipts(uuid) from public, anon, authenticated;
revoke all on function public.admin_set_ea_channel(uuid, text) from public, anon;
grant execute on function public.admin_set_ea_channel(uuid, text) to authenticated;
grant execute on function public.strategy_name(text, text) to authenticated;
