-- J Terminal: trade history. The EA (1.12 and later) uploads the closed trades of the linked MT5 account, oldest
-- first and a batch at a time, and the page reads them back. Prices and times only: the page shows results in pips,
-- so no money is stored here.
--
-- The EA sends a batch only when the answer of the last call asked for one with a line "h|<cursor>", where the cursor
-- is the close time (milliseconds, broker server time) of the newest trade already stored for that account. An EA
-- from before 1.12 does not know the line and skips it.

create table public.terminal_trades (
  link_id       uuid not null references public.terminal_links(id) on delete cascade,
  deal          bigint not null,          -- MT5 ticket of the closing deal: a position closed in parts gives one row per part
  account_login text not null,            -- the MT5 account the trade belongs to (a link can be moved to another account)
  position_id   bigint,
  symbol        text not null,
  side          text not null check (side in ('buy','sell')),   -- direction of the trade that was closed
  volume        numeric not null,         -- lots closed by this deal
  price_open    numeric not null,
  price_close   numeric not null,
  opened_at     bigint,                   -- seconds, broker server time: the same clock as the candles
  closed_at     bigint not null,
  closed_msc    bigint not null,
  sl            numeric,
  tp            numeric,
  reason        text,                     -- sl, tp, stopout, expert, manual
  magic         bigint,
  comment       text,
  digits        integer,
  primary key (link_id, deal)
);
create index terminal_trades_recent on public.terminal_trades (link_id, account_login, closed_msc desc);
alter table public.terminal_trades enable row level security;
revoke all on public.terminal_trades from anon, authenticated;

-- The sync the EA calls keeps its name. What it did so far moves behind it unchanged, and is no longer callable from outside.
alter function public.terminal_sync(text, jsonb) rename to terminal_sync_core;
revoke all on function public.terminal_sync_core(text, jsonb) from public, anon, authenticated;

create function public.terminal_sync(p_key text, p jsonb) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare res text; lk record; cur bigint;
begin
  res := public.terminal_sync_core(p_key, p);
  if res not like 'cfg|%' then return res; end if;      -- unknown key or no access: nothing is stored
  select id, account_login into lk from public.terminal_links where key_hash = public.hash_key(p_key);
  if not found or lk.account_login is null then return res; end if;

  if jsonb_typeof(p -> 'hist') = 'array' then
    insert into public.terminal_trades (link_id, deal, account_login, position_id, symbol, side, volume, price_open, price_close, opened_at, closed_at, closed_msc, sl, tp, reason, magic, comment, digits)
    select lk.id, x.d, lk.account_login, x.pos, x.s, x.sd, x.v, x.o, x.c, nullif(x.ot, 0), x.ct, x.cm, nullif(x.sl, 0), nullif(x.tp, 0),
           case when x.r in ('sl', 'tp', 'stopout', 'expert', 'manual') then x.r end, x.m, left(x.cmt, 64), x.dg
    from jsonb_to_recordset(p -> 'hist') as x(d bigint, pos bigint, s text, sd text, v numeric, o numeric, c numeric, ot bigint, ct bigint, cm bigint,
                                               sl numeric, tp numeric, r text, m bigint, cmt text, dg integer)
    where x.d is not null and x.sd in ('buy', 'sell') and x.v > 0 and x.o > 0 and x.c > 0 and x.ct > 0 and x.cm > 0 and public.terminal_symbol_ok(x.s)
    limit 200
    on conflict (link_id, deal) do update set account_login = excluded.account_login, position_id = excluded.position_id, symbol = excluded.symbol,
      side = excluded.side, volume = excluded.volume, price_open = excluded.price_open, price_close = excluded.price_close, opened_at = excluded.opened_at,
      closed_at = excluded.closed_at, closed_msc = excluded.closed_msc, sl = excluded.sl, tp = excluded.tp, reason = excluded.reason, magic = excluded.magic,
      comment = excluded.comment, digits = excluded.digits;
    -- the newest 5000 trades of a link are kept
    delete from public.terminal_trades where link_id = lk.id
      and closed_msc < (select closed_msc from public.terminal_trades where link_id = lk.id order by closed_msc desc offset 5000 limit 1);
  end if;

  select coalesce(max(closed_msc), 0) into cur from public.terminal_trades where link_id = lk.id and account_login = lk.account_login;
  return res || ';h|' || cur;
end $$;
revoke all on function public.terminal_sync(text, jsonb) from public;
grant execute on function public.terminal_sync(text, jsonb) to anon, authenticated;

/** The caller's closed trades on the MT5 account that is linked now, newest first. `p_before` (a close time in
    milliseconds) asks for older ones. */
create function public.terminal_history(p_limit integer default 200, p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare own uuid; login text;
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  own := public.terminal_own_link();
  if own is null then return '[]'::jsonb; end if;
  select account_login into login from public.terminal_links where id = own;
  return coalesce((select jsonb_agg(to_jsonb(x) - 'link_id' - 'account_login' order by x.closed_msc desc, x.deal desc)
    from (select * from public.terminal_trades where link_id = own and account_login = login and (p_before is null or closed_msc < p_before)
           order by closed_msc desc, deal desc limit least(greatest(coalesce(p_limit, 200), 1), 500)) x), '[]'::jsonb);
end $$;
revoke all on function public.terminal_history(integer, bigint) from public, anon;
grant execute on function public.terminal_history(integer, bigint) to authenticated;
