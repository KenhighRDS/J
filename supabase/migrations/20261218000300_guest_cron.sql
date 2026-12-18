-- Supabase only (pg_cron). Local tests skip this file.
-- Guest pushes (morning and evening nudges, results, weekly recap, video reminders, time's up): every five minutes,
-- only while there are guests. The function decides what is due; each push has a slot so it goes out once.
select cron.schedule('j-guests', '*/5 * * * *', $$ select private.call_function('guest', '{"action":"tick"}'::jsonb)
  where exists (select 1 from public.guests where banned_at is null) $$);
