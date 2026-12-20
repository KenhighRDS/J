-- Private bucket for clip MP4s. No read policy: the clips function hands the admin short-lived signed links, and the
-- cutting job uploads through a one-time signed upload link.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clips', 'clips', false, 52428800, array['video/mp4'])
on conflict (id) do nothing;
