-- The broker's whole symbol list, with MT5's folder for each symbol (Forex, Crypto, Indices, Stocks...).
-- Until now J kept the first 2000 names only, which cut off crypto and more on brokers that list thousands of stocks
-- (and a chart could not be opened for a symbol past the cut). EA 1.13 sends the whole list and, beside it in the same
-- order, each symbol's folder ("mwp"). An older EA sends names only: the folders stay empty and the picker lists them
-- ungrouped, as before.

alter table public.terminal_links add column market_paths text[] not null default '{}';

create or replace function public.terminal_sync(p_key text, p jsonb) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare res text; lk record; cur bigint;
begin
  res := public.terminal_sync_core(p_key, p);
  if res not like 'cfg|%' then return res; end if;      -- unknown key or no access: nothing is stored
  select id, account_login into lk from public.terminal_links where key_hash = public.hash_key(p_key);
  if not found then return res; end if;

  -- the whole list replaces the first 2000 the core kept; folders line up with the names
  if jsonb_typeof(p -> 'mw') = 'array' then
    update public.terminal_links set (market_watch, market_paths) = (
      select coalesce(array_agg(q.s order by q.n), '{}'), coalesce(array_agg(q.f order by q.n), '{}')
      from (select x.s, x.n,
                   case when jsonb_typeof(p -> 'mwp') = 'array' and coalesce(p -> 'mwp' ->> (x.n::int - 1), '') ~ '^[A-Za-z0-9 ._#+!$&()/,-]{0,64}$'
                        then coalesce(p -> 'mwp' ->> (x.n::int - 1), '') else '' end as f
            from jsonb_array_elements_text(p -> 'mw') with ordinality as x(s, n)
            where public.terminal_symbol_ok(x.s)
            order by x.n limit 20000) q)
    where id = lk.id;
  end if;

  if lk.account_login is null then return res; end if;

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

/** Every symbol the linked MT5 offers with its folder, for the symbol picker: {"s": [names], "p": [folders]}. */
create or replace function public.terminal_market_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lk record;
begin
  if not public.terminal_ok() then raise exception 'no terminal access' using errcode = '42501'; end if;
  select market_watch, market_paths into lk from public.terminal_links where id = public.terminal_feed_link();
  return jsonb_build_object('s', to_jsonb(coalesce(lk.market_watch, '{}')),
                            'p', to_jsonb(case when cardinality(lk.market_paths) = cardinality(lk.market_watch) then lk.market_paths else '{}' end));
end $$;
revoke all on function public.terminal_market_list() from public, anon;
grant execute on function public.terminal_market_list() to authenticated;
