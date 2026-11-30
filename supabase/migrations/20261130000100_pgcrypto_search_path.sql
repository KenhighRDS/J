-- On Supabase pgcrypto lives in the "extensions" schema. These functions pinned search_path to public only, so
-- gen_random_bytes / digest were not found ("function gen_random_bytes(integer) does not exist" when adding an EA
-- source). Let them see the extensions schema too.
alter function public.hash_key(text) set search_path = public, extensions;
alter function public.admin_create_ea_source(text) set search_path = public, extensions;
alter function public.admin_rotate_ea_key(uuid) set search_path = public, extensions;
alter function public.tracker_pair_key() set search_path = public, extensions;
