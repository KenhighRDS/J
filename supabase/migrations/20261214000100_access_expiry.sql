-- Every switch runs out. A channel switched on for a member lasts one month; an admin can set it to 1 month, 6 months
-- or 1 year from today. Admins never run out. A member with no explicit switch keeps the channel defaults (USDJPY, Gold)
-- for one month from the day their profile was created.
alter table public.user_channels add column expires_at timestamptz;

-- Today's members keep what they have for one month from today: write it down so the admin sees a date on every switch.
-- (Uses has_channel as it was before this migration.)
insert into public.user_channels (user_id, channel_key, enabled, expires_at)
select p.id, c.key, true, now() + interval '1 month'
from public.profiles p cross join public.signal_channels c
where p.role <> 'admin' and p.status <> 'removed' and public.has_channel(p.id, c.key)
on conflict (user_id, channel_key) do update set expires_at = excluded.expires_at where public.user_channels.enabled;

/** Does this member get this channel right now? */
create or replace function public.has_channel(p_user uuid, p_channel text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select uc.enabled and (p.role = 'admin' or uc.expires_at is null or uc.expires_at > now())
       from public.user_channels uc join public.profiles p on p.id = uc.user_id
      where uc.user_id = p_user and uc.channel_key = p_channel),
    (select p.role = 'admin'
            or (coalesce((select c.default_enabled from public.signal_channels c where c.key = p_channel), false) and p.created_at + interval '1 month' > now())
       from public.profiles p where p.id = p_user),
    false);
$$;

/** When a member's channel runs out. Null: never (admins), or the channel is off. */
create or replace function public.channel_expiry(p_user uuid, p_channel text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when p.role = 'admin' then null
              when uc.user_id is not null then case when uc.enabled then uc.expires_at end
              when coalesce(c.default_enabled, false) then p.created_at + interval '1 month' end
  from public.profiles p
  left join public.signal_channels c on c.key = p_channel
  left join public.user_channels uc on uc.user_id = p.id and uc.channel_key = p_channel
  where p.id = p_user;
$$;

-- admin: switch a channel on or off for a member. On = one month from now, unless it is already running (its date stays).
create or replace function public.admin_set_channel(p_user uuid, p_channel text, p_enabled boolean) returns void
language plpgsql security definer set search_path = public as $$
declare until_at timestamptz;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if not exists (select 1 from public.signal_channels where key = p_channel) then raise exception 'unknown channel' using errcode = 'P0001'; end if;
  if p_enabled and not exists (select 1 from public.profiles where id = p_user and role = 'admin') then until_at := now() + interval '1 month'; end if;
  insert into public.user_channels (user_id, channel_key, enabled, updated_by, expires_at) values (p_user, p_channel, p_enabled, auth.uid(), until_at)
  on conflict (user_id, channel_key) do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now(),
    expires_at = case when not excluded.enabled then null
                      when public.user_channels.enabled and public.user_channels.expires_at > now() then public.user_channels.expires_at
                      else excluded.expires_at end;
  if p_channel = 'wann' then   -- app versions from before channels still read this table for the Wann banner
    insert into public.wann_access (user_id, enabled, enabled_at, enabled_by) values (p_user, p_enabled, case when p_enabled then now() end, auth.uid())
    on conflict (user_id) do update set enabled = excluded.enabled, enabled_at = case when excluded.enabled then now() else public.wann_access.enabled_at end, enabled_by = auth.uid();
  end if;
end $$;

-- admin: give a member a channel for 1, 6 or 12 months, counted from today (also switches it on)
create or replace function public.admin_extend_channel(p_user uuid, p_channel text, p_months integer) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare until_at timestamptz;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if p_months is null or p_months not in (1, 6, 12) then raise exception 'choose 1, 6 or 12 months' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.signal_channels where key = p_channel) then raise exception 'unknown channel' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.profiles where id = p_user and role = 'admin') then until_at := now() + make_interval(months => p_months); end if;
  insert into public.user_channels (user_id, channel_key, enabled, updated_by, expires_at) values (p_user, p_channel, true, auth.uid(), until_at)
  on conflict (user_id, channel_key) do update set enabled = true, updated_by = excluded.updated_by, updated_at = now(), expires_at = excluded.expires_at;
  if p_channel = 'wann' then
    insert into public.wann_access (user_id, enabled, enabled_at, enabled_by) values (p_user, true, now(), auth.uid())
    on conflict (user_id) do update set enabled = true, enabled_at = now(), enabled_by = auth.uid();
  end if;
  return until_at;
end $$;
revoke all on function public.admin_extend_channel(uuid, text, integer) from public, anon;
grant execute on function public.admin_extend_channel(uuid, text, integer) to authenticated;
revoke all on function public.channel_expiry(uuid, text) from public, anon, authenticated;

-- admin: every member's switches, now with the date each one runs out and whether it already has
drop function public.admin_user_channels();
create function public.admin_user_channels() returns table (user_id uuid, channel_key text, enabled boolean, expires_at timestamptz, expired boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  return query
    select p.id, c.key, public.has_channel(p.id, c.key), public.channel_expiry(p.id, c.key),
           coalesce(public.channel_expiry(p.id, c.key) <= now(), false)
    from public.profiles p cross join public.signal_channels c where p.status <> 'removed';
end $$;
revoke all on function public.admin_user_channels() from public, anon;
grant execute on function public.admin_user_channels() to authenticated;
