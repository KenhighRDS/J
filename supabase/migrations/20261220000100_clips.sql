-- Short clips (reels/stories) cut from the guest videos, admin only. The clips edge function (service role) reads and
-- writes this table; a GitHub Actions job cuts the MP4 and reports back with a one-time token (only its hash is kept).
-- The files live in the private storage bucket clips (see *_clips_storage.sql) and are removed after 7 days.
create table public.guest_clips (
  id          uuid primary key default gen_random_uuid(),
  video_id    uuid not null references public.guest_videos(id) on delete cascade,
  start_s     numeric(8, 2) not null check (start_s >= 0),
  end_s       numeric(8, 2) not null,
  shape       text not null default 'vertical' check (shape in ('vertical', 'square', 'wide')),
  status      text not null default 'waiting' check (status in ('waiting', 'making', 'ready', 'failed')),
  error       text,
  path        text,
  size_bytes  bigint,
  token_hash  text,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  finished_at timestamptz,
  expires_at  timestamptz not null default now() + interval '7 days',
  constraint guest_clips_length check (end_s - start_s >= 1 and end_s - start_s <= 90)
);
create index guest_clips_recent on public.guest_clips (created_at desc);

alter table public.guest_clips enable row level security;
-- no policies: only the clips edge function (service role, admin-checked) touches this table
revoke all on public.guest_clips from anon, authenticated;
