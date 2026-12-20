-- Supabase only (pg_cron). Local tests skip this file.
-- Removes clips 7 days old (files first, then rows), hourly, only while there are clips.
select cron.schedule('j-clips-purge', '17 * * * *', $$ select private.call_function('clips', '{"action":"purge"}'::jsonb)
  where exists (select 1 from public.guest_clips) $$);
