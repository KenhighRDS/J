-- Guests: prospects the admin invites with a one-time link (sent on WhatsApp) to watch the RDS videos in the installed
-- app, with notifications on, for 3 days. They get funny Kreyòl pushes and the results of closed signals in pips.
-- A guest is an auth user with role 'guest' and status 'guest'. Every member query looks for status 'active' (or
-- 'invited' to accept an invite), so a guest never gets a signal, a receipt, a report, a channel or the terminal.

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'subscriber', 'guest'));
alter table public.profiles drop constraint if exists profiles_status_check;
alter table public.profiles add constraint profiles_status_check check (status in ('invited', 'active', 'removed', 'guest'));

create or replace function public.is_guest() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'guest');
$$;

-- the one table every signed-in user could read: members' settings stay with members
drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select to authenticated using (not public.is_guest());

-- a guest never has a channel, whatever the defaults say (the member queries also check status 'active')
create or replace function public.has_channel(p_user uuid, p_channel text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from public.profiles g where g.id = p_user and g.role = 'guest') then false else coalesce(
    (select uc.enabled and (p.role = 'admin' or uc.expires_at is null or uc.expires_at > now())
       from public.user_channels uc join public.profiles p on p.id = uc.user_id
      where uc.user_id = p_user and uc.channel_key = p_channel),
    (select p.role = 'admin'
            or (coalesce((select c.default_enabled from public.signal_channels c where c.key = p_channel), false) and p.created_at + interval '1 month' > now())
       from public.profiles p where p.id = p_user),
    false) end;
$$;

create table public.guests (
  user_id      uuid primary key references public.profiles(id) on delete cascade,
  name         text not null,
  claimed_at   timestamptz not null default now(),
  access_until timestamptz not null,
  platform     text check (platform in ('ios', 'android_app', 'android_web', 'other')),
  installed    boolean not null default false,
  last_seen    timestamptz,
  banned_at    timestamptz,
  ban_reason   text,
  created_by   uuid references public.profiles(id) on delete set null
);

create table public.guest_invites (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,          -- 8 letters and digits; only admins read it (to copy the link again)
  name       text not null check (length(trim(name)) between 1 and 60),
  guest_id   uuid references public.profiles(id) on delete cascade,   -- set: a new link for a guest who already exists
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  claimed_at timestamptz,
  claimed_by uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz
);

create table public.guest_videos (
  id         uuid primary key default gen_random_uuid(),
  title      text not null check (length(trim(title)) between 1 and 120),
  hls_url    text not null check (hls_url ~ '^https://[^[:space:]]+$'),
  position   integer not null default 0,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger guest_videos_updated before update on public.guest_videos for each row execute function public.set_updated_at();

create table public.guest_progress (
  user_id      uuid not null references public.profiles(id) on delete cascade,
  video_id     uuid not null references public.guest_videos(id) on delete cascade,
  position_sec numeric not null default 0,
  duration_sec numeric,
  watched_sec  numeric not null default 0,   -- time actually played, so jumping to the end does not count as watching
  started_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  finished_at  timestamptz,
  primary key (user_id, video_id)
);

create table public.guest_messages (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('welcome', 'morning', 'evening', 'win', 'loss', 'day_up', 'day_down', 'weekly_up', 'weekly_down', 'stall', 'finished', 'expired')),
  title      text not null check (length(trim(title)) between 1 and 80),
  body       text not null check (length(trim(body)) between 1 and 400),
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger guest_messages_updated before update on public.guest_messages for each row execute function public.set_updated_at();

-- every push a guest got (or that was skipped on purpose); `slot` makes each one happen once
create table public.guest_pushes (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  slot       text not null,
  kind       text not null,
  message_id uuid references public.guest_messages(id) on delete set null,
  signal_id  uuid references public.signals(id) on delete set null,
  video_id   uuid references public.guest_videos(id) on delete set null,
  title      text,
  body       text,
  route      text,
  status     text not null default 'sending' check (status in ('sending', 'sent', 'failed', 'skipped', 'folded')),
  devices    integer not null default 0,
  opened_at  timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, slot)
);
create index guest_pushes_recent on public.guest_pushes (user_id, created_at desc);

-- wrong codes per caller, so a code cannot be guessed by trying many
create table public.guest_claim_attempts (
  ip_hash text not null,
  ok      boolean not null,
  at      timestamptz not null default now()
);
create index guest_claim_attempts_recent on public.guest_claim_attempts (ip_hash, at desc);

alter table public.guests enable row level security;
alter table public.guest_invites enable row level security;
alter table public.guest_videos enable row level security;
alter table public.guest_progress enable row level security;
alter table public.guest_messages enable row level security;
alter table public.guest_pushes enable row level security;
alter table public.guest_claim_attempts enable row level security;
-- no policies: the app reads and writes these only through the functions below; the edge function uses the service role
revoke all on public.guests, public.guest_invites, public.guest_videos, public.guest_progress, public.guest_messages, public.guest_pushes, public.guest_claim_attempts
  from anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- the guest's own side

/** The calling guest's row, or an error for anyone else. */
create or replace function public.guest_self() returns public.guests
language plpgsql stable security definer set search_path = public as $$
declare g public.guests;
begin
  select * into g from public.guests where user_id = auth.uid();
  if g.user_id is null then raise exception 'not a guest' using errcode = '42501'; end if;
  return g;
end $$;

create or replace function public.guest_me() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.guests := public.guest_self();
begin
  return jsonb_build_object(
    'name', g.name, 'claimed_at', g.claimed_at, 'access_until', g.access_until, 'expired', g.access_until <= now(),
    'banned', g.banned_at is not null, 'ban_reason', g.ban_reason, 'now', now(),
    'devices', (select count(*) from public.devices d where d.user_id = g.user_id),
    'videos', case when g.banned_at is not null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title, 'position', coalesce(p.position_sec, 0), 'duration', p.duration_sec,
                                          'finished', p.finished_at is not null) order by v.position, v.created_at)
        from public.guest_videos v left join public.guest_progress p on p.video_id = v.id and p.user_id = g.user_id
       where v.active), '[]'::jsonb) end);
end $$;

/** The app says where it runs each time it opens (the installed check is the app's own; push is checked on the server). */
create or replace function public.guest_seen(p_platform text, p_installed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare g public.guests := public.guest_self();
begin
  update public.guests set last_seen = now(), installed = coalesce(p_installed, false),
    platform = case when p_platform in ('ios', 'android_app', 'android_web', 'other') then p_platform else platform end
  where user_id = g.user_id;
  update public.profiles set last_seen = now() where id = g.user_id;
end $$;

/** Where the guest is in a video. Counts the time really played (at most a minute per save), so a jump to the end is
 *  not "finished". Finished: 95% of the way through after playing at least 60% of it. */
create or replace function public.guest_progress_save(p_video uuid, p_position numeric, p_duration numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.guests := public.guest_self(); p public.guest_progress; dur numeric; pos numeric; gained numeric;
begin
  if g.banned_at is not null or g.access_until <= now() then raise exception 'access ended' using errcode = '42501'; end if;
  if not exists (select 1 from public.guest_videos where id = p_video and active) then raise exception 'unknown video' using errcode = 'P0001'; end if;
  dur := case when p_duration > 0 and p_duration < 86400 then p_duration end;
  pos := greatest(0, least(coalesce(p_position, 0), coalesce(dur, 86400)));
  select * into p from public.guest_progress where user_id = g.user_id and video_id = p_video for update;
  if p.user_id is null then
    insert into public.guest_progress (user_id, video_id, position_sec, duration_sec) values (g.user_id, p_video, pos, dur) returning * into p;
    return jsonb_build_object('finished', false);
  end if;
  gained := greatest(0, least(pos - p.position_sec, extract(epoch from now() - p.updated_at) + 5, 60));
  update public.guest_progress set position_sec = pos, duration_sec = coalesce(dur, duration_sec), watched_sec = watched_sec + gained, updated_at = now(),
    finished_at = coalesce(finished_at, case when coalesce(dur, duration_sec) > 0 and pos >= 0.95 * coalesce(dur, duration_sec)
                                               and watched_sec + gained >= 0.6 * coalesce(dur, duration_sec) then now() end)
  where user_id = g.user_id and video_id = p_video returning * into p;
  return jsonb_build_object('finished', p.finished_at is not null);
end $$;

/** The Android app saw a screenshot or a screen recording on the video screen: the guest is banned at once. */
create or replace function public.guest_report_capture(p_kind text) returns void
language plpgsql security definer set search_path = public as $$
declare g public.guests := public.guest_self();
begin
  if p_kind not in ('screenshot', 'recording') then raise exception 'unknown kind' using errcode = 'P0001'; end if;
  update public.guests set banned_at = coalesce(banned_at, now()), ban_reason = coalesce(ban_reason, p_kind) where user_id = g.user_id;
end $$;

/** A push was opened (the route carries its id): guests who ignore the nudges get fewer. */
create or replace function public.guest_opened(p_push bigint) returns void
language sql security definer set search_path = public as $$
  update public.guest_pushes set opened_at = coalesce(opened_at, now()) where id = p_push and user_id = auth.uid();
$$;

/** One closed signal as a guest may see it: symbol, side, result in pips. Never the entry, stop or target. */
create or replace function public.guest_result_row(s public.signals) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', s.id, 'symbol', s.base_symbol, 'direction', s.direction, 'outcome', s.outcome, 'pips', s.result_pips,
                            'reason', s.close_reason, 'closed_at', s.closed_at, 'shots', (s.shot_open is not null or s.shot_close is not null));
$$;

create or replace function public.guest_result_ok(s public.signals) returns boolean
language sql stable set search_path = public as $$
  select s.status = 'closed' and not s.is_test and s.outcome in ('win', 'loss') and s.result_pips is not null and s.closed_at is not null;
$$;

create or replace function public.guest_results(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.guests := public.guest_self();
begin
  if g.banned_at is not null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(public.guest_result_row(s) order by s.closed_at desc) from (
    select * from public.signals s where public.guest_result_ok(s) and s.closed_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 90))
    order by s.closed_at desc limit 80) s), '[]'::jsonb);
end $$;

create or replace function public.guest_result(p_signal uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.guests := public.guest_self(); s public.signals;
begin
  if g.banned_at is not null then raise exception 'access ended' using errcode = '42501'; end if;
  select * into s from public.signals where id = p_signal;
  if s.id is null or not public.guest_result_ok(s) then raise exception 'not found' using errcode = 'P0002'; end if;
  return public.guest_result_row(s);
end $$;

/** A week of results, Monday to Sunday in New York time. */
create or replace function public.guest_week_data(p_start date) returns jsonb
language sql stable security definer set search_path = public as $$
  with r as (
    select s.* from public.signals s
     where public.guest_result_ok(s)
       and s.closed_at >= (p_start::timestamp at time zone 'America/New_York')
       and s.closed_at < ((p_start + 7)::timestamp at time zone 'America/New_York'))
  select jsonb_build_object('start', p_start, 'end', p_start + 6,
    'wins', (select count(*) from r where outcome = 'win'), 'losses', (select count(*) from r where outcome = 'loss'),
    'pips', coalesce((select round(sum(result_pips), 1) from r), 0),
    'results', coalesce((select jsonb_agg(public.guest_result_row(r) order by r.closed_at) from r), '[]'::jsonb));
$$;

create or replace function public.guest_week(p_start date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.guests := public.guest_self();
begin
  if g.banned_at is not null then raise exception 'access ended' using errcode = '42501'; end if;
  if extract(isodow from p_start) <> 1 then raise exception 'a week starts on a Monday' using errcode = 'P0001'; end if;
  return public.guest_week_data(p_start);
end $$;

/** The last weeks that had results, newest first. */
create or replace function public.guest_weeks(p_count integer default 6) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.guests := public.guest_self();
begin
  if g.banned_at is not null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(w order by w->>'start' desc) from (
    select jsonb_build_object('start', wk, 'wins', count(*) filter (where outcome = 'win'), 'losses', count(*) filter (where outcome = 'loss'),
                              'pips', round(sum(result_pips), 1)) w, wk
      from (select s.*, date_trunc('week', s.closed_at at time zone 'America/New_York')::date wk from public.signals s
             where public.guest_result_ok(s) and s.closed_at > now() - interval '9 weeks') x
     group by wk order by wk desc limit least(greatest(coalesce(p_count, 6), 1), 12)) t), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- the admin's side

create or replace function public.guest_new_code() returns text
language plpgsql volatile set search_path = public, extensions as $$
declare alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea; c text;
begin
  loop
    b := gen_random_bytes(8); c := '';
    for i in 0..7 loop c := c || substr(alphabet, 1 + (get_byte(b, i) % 31), 1); end loop;
    exit when not exists (select 1 from public.guest_invites where code = c);
  end loop;
  return c;
end $$;

/** A new one-time link: for a new guest (p_guest null) or a new phone for one who exists. */
create or replace function public.admin_guest_invite(p_name text, p_guest uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.guest_invites; nm text := trim(coalesce(p_name, ''));
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if p_guest is not null then
    select name into nm from public.guests where user_id = p_guest;
    if nm is null then raise exception 'unknown guest' using errcode = 'P0001'; end if;
    update public.guest_invites set revoked_at = now() where guest_id = p_guest and claimed_at is null and revoked_at is null;
  end if;
  if length(nm) < 1 or length(nm) > 60 then raise exception 'type the guest''s name' using errcode = 'P0001'; end if;
  insert into public.guest_invites (code, name, guest_id, created_by) values (public.guest_new_code(), nm, p_guest, auth.uid()) returning * into i;
  return jsonb_build_object('id', i.id, 'code', i.code, 'name', i.name, 'expires_at', i.expires_at);
end $$;

create or replace function public.admin_guest_revoke_invite(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  update public.guest_invites set revoked_at = now() where id = p_id and claimed_at is null and revoked_at is null;
end $$;

create or replace function public.admin_guests() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'invites', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'code', i.code, 'name', i.name, 'guest_id', i.guest_id, 'created_at', i.created_at, 'expires_at', i.expires_at) order by i.created_at desc)
                           from public.guest_invites i where i.claimed_at is null and i.revoked_at is null and i.expires_at > now()), '[]'::jsonb),
    'guests', coalesce((select jsonb_agg(jsonb_build_object(
        'user_id', g.user_id, 'name', g.name, 'claimed_at', g.claimed_at, 'access_until', g.access_until, 'platform', g.platform, 'installed', g.installed,
        'last_seen', g.last_seen, 'banned_at', g.banned_at, 'ban_reason', g.ban_reason,
        'devices', (select count(*) from public.devices d where d.user_id = g.user_id),
        'pushes', (select count(*) from public.guest_pushes p where p.user_id = g.user_id and p.status = 'sent'),
        'opened', (select count(*) from public.guest_pushes p where p.user_id = g.user_id and p.opened_at is not null),
        'last_push_at', (select max(p.created_at) from public.guest_pushes p where p.user_id = g.user_id and p.status = 'sent'),
        'progress', coalesce((select jsonb_agg(jsonb_build_object('video_id', v.id, 'title', v.title, 'position', pr.position_sec, 'duration', pr.duration_sec,
                                                                    'watched', pr.watched_sec, 'finished_at', pr.finished_at, 'updated_at', pr.updated_at) order by v.position)
                                from public.guest_progress pr join public.guest_videos v on v.id = pr.video_id where pr.user_id = g.user_id), '[]'::jsonb))
        order by g.claimed_at desc) from public.guests g), '[]'::jsonb));
end $$;

/** More days for a guest, counted from now if their time already ran out. */
create or replace function public.admin_guest_extend(p_user uuid, p_days integer) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare until_at timestamptz;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if p_days is null or p_days < 1 or p_days > 30 then raise exception 'choose 1 to 30 days' using errcode = 'P0001'; end if;
  update public.guests set access_until = greatest(access_until, now()) + make_interval(days => p_days) where user_id = p_user returning access_until into until_at;
  if until_at is null then raise exception 'unknown guest' using errcode = 'P0001'; end if;
  return until_at;
end $$;

create or replace function public.admin_guest_ban(p_user uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  update public.guests set banned_at = case when p_on then coalesce(banned_at, now()) end,
                           ban_reason = case when p_on then coalesce(ban_reason, 'admin') end
  where user_id = p_user;
end $$;

create or replace function public.admin_guest_videos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(v) order by v.position, v.created_at) from public.guest_videos v), '[]'::jsonb);
end $$;

create or replace function public.admin_guest_video_save(p_id uuid, p_title text, p_url text, p_active boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare vid uuid;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if trim(coalesce(p_url, '')) !~ '^https://[^[:space:]]+$' then raise exception 'paste the video''s https link' using errcode = 'P0001'; end if;
  if p_id is null then
    insert into public.guest_videos (title, hls_url, active, position)
    values (trim(p_title), trim(p_url), coalesce(p_active, true), coalesce((select max(position) + 1 from public.guest_videos), 0)) returning id into vid;
  else
    update public.guest_videos set title = trim(p_title), hls_url = trim(p_url), active = coalesce(p_active, active) where id = p_id returning id into vid;
    if vid is null then raise exception 'unknown video' using errcode = 'P0001'; end if;
  end if;
  return vid;
end $$;

/** Swap a video with the one before (p_up) or after it. */
create or replace function public.admin_guest_video_move(p_id uuid, p_up boolean) returns void
language plpgsql security definer set search_path = public as $$
declare a public.guest_videos; b public.guest_videos;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  -- number them 0, 1, 2… first, so two videos never share a place
  update public.guest_videos v set position = n.rn from (select id, row_number() over (order by position, created_at) - 1 rn from public.guest_videos) n where v.id = n.id;
  select * into a from public.guest_videos where id = p_id;
  if a.id is null then raise exception 'unknown video' using errcode = 'P0001'; end if;
  select * into b from public.guest_videos where position = a.position + case when p_up then -1 else 1 end;
  if b.id is null then return; end if;
  update public.guest_videos set position = b.position where id = a.id;
  update public.guest_videos set position = a.position where id = b.id;
end $$;

create or replace function public.admin_guest_video_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  delete from public.guest_videos where id = p_id;
end $$;

create or replace function public.admin_guest_messages() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'title', m.title, 'body', m.body, 'active', m.active,
                                                      'sent', (select count(*) from public.guest_pushes p where p.message_id = m.id and p.status = 'sent'))
                                    order by m.kind, m.created_at) from public.guest_messages m), '[]'::jsonb);
end $$;

create or replace function public.admin_guest_message_save(p_id uuid, p_kind text, p_title text, p_body text, p_active boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare mid uuid;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if p_id is null then
    insert into public.guest_messages (kind, title, body, active) values (p_kind, trim(p_title), trim(p_body), coalesce(p_active, true)) returning id into mid;
  else
    update public.guest_messages set kind = p_kind, title = trim(p_title), body = trim(p_body), active = coalesce(p_active, active) where id = p_id returning id into mid;
    if mid is null then raise exception 'unknown message' using errcode = 'P0001'; end if;
  end if;
  return mid;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- the server's side (edge function, service role)

/** Takes a one-time code if it is still good. The row comes back claimed; give it back with guest_unclaim on failure. */
create or replace function public.guest_take_invite(p_code text) returns public.guest_invites
language sql security definer set search_path = public as $$
  update public.guest_invites set claimed_at = now()
   where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
     and claimed_at is null and revoked_at is null and expires_at > now()
  returning *;
$$;

create or replace function public.guest_unclaim(p_invite uuid) returns void
language sql security definer set search_path = public as $$
  update public.guest_invites set claimed_at = null, claimed_by = null where id = p_invite;
$$;

/** Turns the auth user made for an invite into a guest, or ties a new link to the guest it was made for. Ends the
 *  guest's other sessions: one phone at a time. */
create or replace function public.guest_finish_claim(p_invite uuid, p_user uuid, p_platform text, p_installed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare i public.guest_invites;
begin
  select * into i from public.guest_invites where id = p_invite;
  if i.id is null or i.claimed_at is null then raise exception 'invite not taken' using errcode = 'P0001'; end if;
  update public.guest_invites set claimed_by = p_user where id = p_invite;
  if i.guest_id is null then
    update public.profiles set role = 'guest', status = 'guest', name = i.name where id = p_user;
    insert into public.guests (user_id, name, access_until, platform, installed, last_seen, created_by)
    values (p_user, i.name, now() + interval '3 days',
            case when p_platform in ('ios', 'android_app', 'android_web', 'other') then p_platform end, coalesce(p_installed, false), now(), i.created_by);
  else
    update public.guests set platform = case when p_platform in ('ios', 'android_app', 'android_web', 'other') then p_platform else platform end,
                             installed = coalesce(p_installed, false), last_seen = now() where user_id = p_user;
    delete from auth.refresh_tokens where user_id = p_user::text;
    delete from auth.sessions where user_id = p_user;
  end if;
end $$;

-- execution rights: guests call their own functions, admins theirs (each checks), the edge function the rest
revoke all on function public.is_guest(), public.guest_self(), public.guest_me(), public.guest_seen(text, boolean), public.guest_progress_save(uuid, numeric, numeric),
  public.guest_report_capture(text), public.guest_opened(bigint), public.guest_result_row(public.signals), public.guest_result_ok(public.signals),
  public.guest_results(integer), public.guest_result(uuid), public.guest_week_data(date), public.guest_week(date), public.guest_weeks(integer),
  public.guest_new_code(), public.admin_guest_invite(text, uuid), public.admin_guest_revoke_invite(uuid), public.admin_guests(),
  public.admin_guest_extend(uuid, integer), public.admin_guest_ban(uuid, boolean), public.admin_guest_videos(),
  public.admin_guest_video_save(uuid, text, text, boolean), public.admin_guest_video_move(uuid, boolean), public.admin_guest_video_delete(uuid),
  public.admin_guest_messages(), public.admin_guest_message_save(uuid, text, text, text, boolean),
  public.guest_take_invite(text), public.guest_unclaim(uuid), public.guest_finish_claim(uuid, uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function public.is_guest(), public.guest_me(), public.guest_seen(text, boolean), public.guest_progress_save(uuid, numeric, numeric),
  public.guest_report_capture(text), public.guest_opened(bigint), public.guest_results(integer), public.guest_result(uuid), public.guest_week(date), public.guest_weeks(integer),
  public.admin_guest_invite(text, uuid), public.admin_guest_revoke_invite(uuid), public.admin_guests(), public.admin_guest_extend(uuid, integer),
  public.admin_guest_ban(uuid, boolean), public.admin_guest_videos(), public.admin_guest_video_save(uuid, text, text, boolean),
  public.admin_guest_video_move(uuid, boolean), public.admin_guest_video_delete(uuid), public.admin_guest_messages(),
  public.admin_guest_message_save(uuid, text, text, text, boolean)
  to authenticated;
grant execute on function public.guest_take_invite(text), public.guest_unclaim(uuid), public.guest_finish_claim(uuid, uuid, text, boolean),
  public.guest_week_data(date), public.guest_result_ok(public.signals), public.guest_result_row(public.signals)
  to service_role;
