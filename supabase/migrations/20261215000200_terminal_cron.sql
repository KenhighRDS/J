-- Supabase only (pg_cron). Local tests skip this file.
-- Notices are sent at once when an alert fires; this is the safety net, and it runs only when something is waiting.
select cron.schedule('j-terminal-notify', '* * * * *', $$ select private.call_function('terminal-alerts', '{"action":"notify"}'::jsonb)
  where exists (select 1 from public.terminal_notices where sent_at is null) $$);
-- New shapes on the timeframes members chose, every five minutes, only while somebody has pattern alerts on.
select cron.schedule('j-terminal-scan', '*/5 * * * *', $$ select private.call_function('terminal-alerts', '{"action":"scan"}'::jsonb)
  where exists (select 1 from public.terminal_pattern_watch where cardinality(tfs) > 0) $$);
