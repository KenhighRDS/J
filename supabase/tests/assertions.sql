-- Behavioural assertions run after the migrations (fails the script on the first error).
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'admin@example.com'), ('22222222-2222-2222-2222-222222222222', 'sub@example.com'), ('33333333-3333-3333-3333-333333333333', 'blocked@example.com');
update public.profiles set role = 'admin', status = 'active' where email = 'admin@example.com';
update public.profiles set status = 'active', balance = 10000, risk_pct = 1 where email in ('sub@example.com', 'blocked@example.com');

-- base symbol + pip size
do $$ begin
  assert public.base_symbol('XAUUSDm') = 'XAUUSD', 'XAUUSDm';
  assert public.base_symbol('XAUUSD.r') = 'XAUUSD', 'XAUUSD.r';
  assert public.base_symbol('#XAUUSD') = 'XAUUSD', '#XAUUSD';
  assert public.base_symbol('US30m') = 'US30', 'US30m';
  assert public.base_symbol('EURUSD') = 'EURUSD', 'EURUSD';
  assert public.pip_size_for('XAUUSD', 2, 0.01) = 0.1, 'xau pip';
  assert public.pip_size_for('EURUSD', 5, 0.00001) = 0.0001, 'fx pip';
  assert public.pip_size_for('USDJPY', 3, 0.001) = 0.01, 'jpy pip';
end $$;

-- admin creates an EA source and blocks it for one user
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.admin_create_ea_source('XAU EA') \gset src_
select public.admin_set_source_block('33333333-3333-3333-3333-333333333333', (:'src_admin_create_ea_source'::jsonb->>'id')::uuid, true);
reset role;

-- a market signal: receipts for everyone active except the blocked user
insert into public.signals (id, ea_source_id, ea_uid, symbol, base_symbol, direction, order_type, entry, sl, tp, digits, point, pip_size, tick_size, tick_value, expires_at)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', (:'src_admin_create_ea_source'::jsonb->>'id')::uuid, '1', 'XAUUSDm', 'XAUUSD', 'buy', 'market', 2341.50, 2335.00, 2355.00, 2, 0.01, 0.1, 0.01, 1, now() + interval '2 minutes');
do $$ declare n int; begin
  n := public.signal_create_receipts('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  assert n = 2, format('expected 2 receipts, got %s', n);
  assert not exists (select 1 from public.receipts where user_id = '33333333-3333-3333-3333-333333333333'), 'blocked user got a receipt';
end $$;

-- subscriber: RLS lets them see the signal; copy all four -> likely_taken at expiry; swipe wins over copy; tracker wins over swipe
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare r public.receipts; begin
  assert (select count(*) from public.signals) = 1, 'subscriber should see 1 signal';
  assert (select count(*) from public.profiles) = 1, 'subscriber should see only own profile';
  r := public.receipt_open('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  assert r.status = 'opened', 'opened';
  perform public.receipt_copy('entry', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  perform public.receipt_copy('sl', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  perform public.receipt_copy('tp', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  perform public.receipt_copy('lot', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
end $$;
reset role;
do $$ begin
  perform public.receipts_resolve('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  assert (select status from public.receipts where user_id = '22222222-2222-2222-2222-222222222222') = 'likely_taken', 'copy heuristic';
  assert (select status from public.receipts where user_id = '11111111-1111-1111-1111-111111111111') = 'missed', 'never opened -> missed';
end $$;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare r public.receipts; begin
  r := public.receipt_take('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null, 0.15);
  assert r.status = 'taken' and r.status_source = 'swipe' and r.user_lot = 0.15, 'swipe';
  r := public.receipt_skip('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  assert r.status = 'skipped', 'skip after swipe (same rank) applies';
end $$;
reset role;
do $$ declare rid uuid; begin
  select id into rid from public.receipts where user_id = '22222222-2222-2222-2222-222222222222';
  perform public.receipt_apply(rid, 'taken', 'tracker');
  assert (select status from public.receipts where id = rid) = 'taken', 'tracker';
  perform public.receipt_apply(rid, 'skipped', 'skip');
  assert (select status from public.receipts where id = rid) = 'taken', 'tracker always wins';
end $$;

-- direct writes by the API role are refused
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin
  begin
    update public.receipts set status = 'taken';
    raise exception 'direct update should fail';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- expiry job
update public.signals set expires_at = now() - interval '1 second';
do $$ begin
  assert (select count(*) from public.signals_expire_due()) = 1, 'expire due';
  assert (select status from public.signals where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') = 'expired', 'expired';
end $$;

-- a signal without TP (EAs that trail instead): copying entry, SL and lot is enough for likely_taken
insert into public.signals (id, ea_source_id, ea_uid, symbol, base_symbol, direction, order_type, entry, sl, tp, digits, point, pip_size, tick_size, tick_value, expires_at)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', (:'src_admin_create_ea_source'::jsonb->>'id')::uuid, '2', 'XAUUSDm', 'XAUUSD', 'buy', 'market', 2341.50, 2329.80, null, 2, 0.01, 0.1, 0.01, 1, now() + interval '2 minutes');
select public.signal_create_receipts('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin
  perform public.receipt_open('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
  perform public.receipt_copy('entry', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
  perform public.receipt_copy('sl', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
  perform public.receipt_copy('lot', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
end $$;
reset role;
do $$ begin
  perform public.receipts_resolve('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
  assert (select status from public.receipts where signal_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and user_id = '22222222-2222-2222-2222-222222222222') = 'likely_taken', 'no-TP copy heuristic';
end $$;

-- ---------- stocks + portfolio ----------
reset role;
insert into public.user_channels (user_id, channel_key, enabled) values ('22222222-2222-2222-2222-222222222222', 'stocks', true), ('22222222-2222-2222-2222-222222222222', 'crypto', true);   -- this member has the stock and crypto channels
insert into public.stock_picks (id, symbol, name, kind, horizon, headline, score, entry_price, buy_below, stop_price, target_price, last_price, sent_at)
values ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'ACME', 'Acme Corp', 'catalyst', 'swing', 'Beat earnings', 84, 100, 103, 92, 116, 110, now());
insert into public.stock_picks (id, symbol, name, kind, horizon, headline, score, entry_price, last_price, sent_at, is_test)
values ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'TEST', 'Test Corp', 'catalyst', 'long', 'Test pick', 50, 10, 10, now(), true);
do $$ begin
  -- one open pick per symbol (test picks aside)
  begin
    insert into public.stock_picks (symbol, name, kind, horizon, headline, score, entry_price, sent_at) values ('ACME', 'Acme Corp', 'ipo', 'swing', 'again', 70, 101, now());
    raise exception 'a second open ACME pick was accepted';
  exception when unique_violation then null; end;
end $$;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare p public.stock_positions; r public.receipts; begin
  assert (select count(*) from public.stock_picks) = 1, 'member sees the sent pick but not the test pick';
  p := public.stock_take('cccccccc-cccc-cccc-cccc-cccccccccccc', 500);
  assert p.amount_usd = 500 and p.buy_price = 110, 'take: price defaults to the latest price';
  p := public.stock_take('cccccccc-cccc-cccc-cccc-cccccccccccc', 750.555, 108);
  assert p.amount_usd = 750.56 and p.buy_price = 108 and (select count(*) from public.stock_positions) = 1, 'take again edits the one row';
  p := public.stock_sell('cccccccc-cccc-cccc-cccc-cccccccccccc');
  assert p.sell_price = 110 and p.sold_at is not null, 'sell: price defaults to the latest price';
  p := public.stock_sell('cccccccc-cccc-cccc-cccc-cccccccccccc', null, true);
  assert p.sell_price is null and p.sold_at is null, 'undo the sale';
  begin perform public.stock_take('cccccccc-cccc-cccc-cccc-cccccccccccc', 0); raise exception 'zero amount accepted'; exception when sqlstate 'P0001' then null; end;
  begin perform public.stock_take('dddddddd-dddd-dddd-dddd-dddddddddddd', 100); raise exception 'member took a test pick'; exception when sqlstate 'P0002' then null; end;
  begin perform public.admin_set_data_key('finnhub_key', 'x'); raise exception 'member set a data key'; exception when insufficient_privilege then null; end;
  begin perform public.data_key('finnhub_key'); raise exception 'member read a data key'; exception when insufficient_privilege then null; end;
  -- money on a receipt the member holds (the EA signal from above)
  r := public.receipt_set_money(p_signal => 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', p_lot => 0.25, p_profit => -12.345);
  assert r.user_lot = 0.25 and r.profit_usd = -12.35, 'lot and own result saved';
  r := public.receipt_set_money(p_signal => 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', p_clear => true);
  assert r.profit_usd is null and r.user_lot = 0.25, 'clear wipes money, keeps the lot';
  begin perform public.receipt_set_money(p_signal => 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', p_stake => -5); raise exception 'negative stake accepted'; exception when sqlstate 'P0001' then null; end;
  perform public.stock_untake('cccccccc-cccc-cccc-cccc-cccccccccccc');
  assert (select count(*) from public.stock_positions) = 0, 'untake removes the position';
end $$;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
do $$ begin
  begin perform public.stock_sell('cccccccc-cccc-cccc-cccc-cccccccccccc'); raise exception 'sold a position that is not there'; exception when sqlstate 'P0002' then null; end;
end $$;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ begin
  assert (select count(*) from public.stock_picks) = 2, 'admin sees the test pick too';
  perform public.admin_set_data_key('finnhub_key', '  abc123  ');
  perform public.admin_set_data_key('sec_contact', 'owner@example.com');
  assert public.admin_data_keys() = '{"finnhub_key": true, "massive_key": false, "sec_contact": "owner@example.com"}'::jsonb, 'keys: set or not, never the value';
  begin perform public.admin_set_data_key('cron_key', 'x'); raise exception 'unknown key accepted'; exception when sqlstate 'P0001' then null; end;
end $$;
reset role;
do $$ declare inv uuid; begin
  assert public.data_key('finnhub_key') = 'abc123' and public.data_key('cron_key') is null, 'service role reads only the data keys';
  assert (select count(*) from public.investors) = 17, 'investors seeded';
  select id into inv from public.investors where cik = 1067983;
  insert into public.investor_holdings (investor_id, cusip, issuer, value_usd, shares, pct) values (inv, '037833100', 'APPLE INC', 6e10, 3e8, 20), (inv, '02005N100', 'ALLY FINL INC', 7e8, 1.5e7, 0.2);
  assert (select count(*) from public.stock_unmapped_cusips(10)) = 2, 'two CUSIPs to look up';
  insert into public.cusip_map (cusip, symbol) values ('037833100', 'AAPL'), ('02005N100', null);
  assert public.stock_apply_cusip_map() = 1, 'one ticker applied';
  assert (select symbol from public.investor_holdings where cusip = '037833100') = 'AAPL', 'ticker on the holding';
  assert (select count(*) from public.stock_unmapped_cusips(10)) = 0, 'a CUSIP with no ticker is not asked for again';
  assert public.stocks_due_what() in ('', 'scan', 'track', 'investors'), 'due check runs';
  perform public.admin_set_data_key('finnhub_key', null) from (select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true)) x;
  assert public.data_key('finnhub_key') is null, 'an empty value removes the key';
end $$;

-- ---------- default amount: Wann stake and stock amount without asking ----------
reset role;
insert into public.wann_calls (id, wann_game_id, sport, competition, home, away, kickoff_utc, pick, pick_label, probability, call_type)
values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 9001, 'Football', 'Liga', 'A', 'B', now() + interval '1 day', 'home', 'A wins', 91, 'straight'),
       ('ffffffff-ffff-ffff-ffff-ffffffffffff', 9002, 'Football', 'Liga', 'C', 'D', now() + interval '1 day', 'home', 'C wins', 90, 'straight');
insert into public.receipts (kind, wann_call_id, user_id) values ('wann', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '22222222-2222-2222-2222-222222222222'), ('wann', 'ffffffff-ffff-ffff-ffff-ffffffffffff', '22222222-2222-2222-2222-222222222222');
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare r public.receipts; p public.stock_positions; pr public.profiles; begin
  assert (select default_amount from public.profiles where id = '22222222-2222-2222-2222-222222222222') = 100, 'default amount starts at 100';
  assert (select default_amount_set_at from public.profiles where id = '22222222-2222-2222-2222-222222222222') is null, 'and the member has not been asked yet';
  r := public.receipt_take(p_call => 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
  assert r.status = 'taken' and r.stake_usd = 100, 'taking a Wann call stakes the default amount';
  p := public.stock_take('cccccccc-cccc-cccc-cccc-cccccccccccc');
  assert p.amount_usd = 100 and p.buy_price = 110, 'I bought it without an amount uses the default at the latest price';
  r := public.receipt_set_money(p_call => 'ffffffff-ffff-ffff-ffff-ffffffffffff', p_stake => 40);
  r := public.receipt_answer(true, p_call => 'ffffffff-ffff-ffff-ffff-ffffffffffff');
  assert r.status = 'taken' and r.stake_usd = 40, 'an amount the member typed is kept when the call becomes taken';
  -- the first answer to "what amount?" replaces the stand-in on what was already recorded
  pr := public.profile_set_default_amount(250.005);
  assert pr.default_amount = 250.01 and pr.default_amount_set_at is not null, 'amount saved, and the question is answered';
  assert (select stake_usd from public.receipts where wann_call_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' and user_id = '22222222-2222-2222-2222-222222222222') = 250.01, 'first answer applies to calls taken before it';
  assert (select amount_usd from public.stock_positions where user_id = '22222222-2222-2222-2222-222222222222') = 250.01, 'and to stocks marked as bought before it';
  assert (select stake_usd from public.receipts where wann_call_id = 'ffffffff-ffff-ffff-ffff-ffffffffffff' and user_id = '22222222-2222-2222-2222-222222222222') = 40, 'but not to an amount the member typed';
  -- a later change applies from then on
  pr := public.profile_set_default_amount(300);
  assert (select stake_usd from public.receipts where wann_call_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' and user_id = '22222222-2222-2222-2222-222222222222') = 250.01, 'a later change does not rewrite calls already taken';
  assert (select amount_usd from public.stock_positions where user_id = '22222222-2222-2222-2222-222222222222') = 250.01, 'nor stocks already recorded';
  perform public.stock_untake('cccccccc-cccc-cccc-cccc-cccccccccccc');
  p := public.stock_take('cccccccc-cccc-cccc-cccc-cccccccccccc');
  assert p.amount_usd = 300, 'the new amount is used from now on';
  begin perform public.profile_set_default_amount(0); raise exception 'zero default accepted'; exception when sqlstate 'P0001' then null; end;
  perform public.stock_untake('cccccccc-cccc-cccc-cccc-cccccccccccc');
end $$;
reset role;
do $$ begin
  -- an EA receipt is never given a stake
  update public.receipts set status = 'taken' where kind = 'ea' and user_id = '22222222-2222-2222-2222-222222222222';
  assert not exists (select 1 from public.receipts where kind = 'ea' and stake_usd is not null), 'J trades get no stake';
end $$;

-- ---------- crypto picks share the tables, told apart by asset ----------
reset role;
do $$ begin
  -- the same symbol can be open once as a stock and once as a coin, but not twice as a coin
  insert into public.stock_picks (asset, symbol, name, kind, horizon, headline, score, entry_price, sent_at) values ('crypto', 'ACME', 'Acme Coin', 'catalyst', 'swing', 'breakout', 80, 2.5, now());
  begin
    insert into public.stock_picks (asset, symbol, name, kind, horizon, headline, score, entry_price, sent_at) values ('crypto', 'ACME', 'Acme Coin', 'ipo', 'swing', 'again', 70, 2.6, now());
    raise exception 'a second open crypto ACME pick was accepted';
  exception when unique_violation then null; end;
  begin
    insert into public.stock_picks (asset, symbol, name, kind, horizon, headline, score, entry_price) values ('bond', 'X', 'X', 'ipo', 'swing', 'x', 1, 1);
    raise exception 'an unknown asset was accepted';
  exception when check_violation then null; end;
  assert (select count(*) from public.stock_picks where asset = 'stock') >= 1 and (select count(*) from public.stock_picks where asset = 'crypto') = 1, 'stock rows keep the default asset';
  assert public.crypto_due_what() in ('', 'scan', 'track') and public.stocks_due_what() in ('', 'scan', 'track', 'investors'), 'due checks run';
  insert into public.stock_scans (asset, trading_day, dry_run, stage) values ('crypto', (now() at time zone 'utc')::date - 1, false, 'done');
  assert public.crypto_due_what() <> 'scan', 'one crypto scan a day';
  insert into public.stock_candidates (scan_id, symbol, source) select id, 'SOL', 'breakout' from public.stock_scans where asset = 'crypto' limit 1;
end $$;

-- ---------- channels: one switch per signal, per member ----------
reset role;
insert into auth.users (id, email) values ('44444444-4444-4444-4444-444444444444', 'new@example.com');
update public.profiles set status = 'active' where email = 'new@example.com';
do $$ declare sid uuid; n integer; begin
  -- a new member starts with USDJPY and Gold only; an admin with everything
  assert public.has_channel('44444444-4444-4444-4444-444444444444', 'usdjpy') and public.has_channel('44444444-4444-4444-4444-444444444444', 'gold'), 'new member: USDJPY and Gold on';
  assert not public.has_channel('44444444-4444-4444-4444-444444444444', 'wann') and not public.has_channel('44444444-4444-4444-4444-444444444444', 'stocks') and not public.has_channel('44444444-4444-4444-4444-444444444444', 'crypto'), 'new member: the rest off';
  assert public.has_channel('11111111-1111-1111-1111-111111111111', 'crypto') and not public.has_channel('44444444-4444-4444-4444-444444444444', 'nope'), 'admin has every channel; an unknown channel is off';
  -- a gold signal reaches members with the gold channel
  insert into public.signals (symbol, base_symbol, direction, order_type, entry, pip_size) values ('XAUUSDm', 'XAUUSD', 'buy', 'market', 4000, 0.1) returning id into sid;
  perform public.signal_create_receipts(sid);
  assert exists (select 1 from public.receipts where signal_id = sid and user_id = '44444444-4444-4444-4444-444444444444'), 'gold reaches a member with gold on';
  insert into public.user_channels (user_id, channel_key, enabled) values ('44444444-4444-4444-4444-444444444444', 'gold', false);
  insert into public.signals (symbol, base_symbol, direction, order_type, entry, pip_size) values ('XAUUSD', 'XAUUSD', 'sell', 'market', 4010, 0.1) returning id into sid;
  perform public.signal_create_receipts(sid);
  assert not exists (select 1 from public.receipts where signal_id = sid and user_id = '44444444-4444-4444-4444-444444444444'), 'gold switched off: no receipt';
  assert exists (select 1 from public.receipts where signal_id = sid and user_id = '11111111-1111-1111-1111-111111111111'), 'the admin still gets it';
  -- a symbol nobody has seen gets its own channel, off for members
  insert into public.signals (symbol, base_symbol, direction, order_type, entry, pip_size) values ('EURUSD', 'EURUSD', 'buy', 'market', 1.1, 0.0001) returning id into sid;
  select public.signal_create_receipts(sid) into n;
  assert (select default_enabled from public.signal_channels where key = 'eurusd') = false and (select symbols from public.signal_channels where key = 'eurusd') = '{EURUSD}', 'a new symbol becomes a channel, off by default';
  assert not exists (select 1 from public.receipts where signal_id = sid and user_id in ('22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444')), 'and reaches no member until switched on';
  assert public.channel_for_symbol('GOLD') = 'gold' and public.channel_for_symbol('usdjpy') = 'usdjpy', 'known symbols map to their channel';
  -- a test signal ignores channels (admins and named targets only)
  insert into public.signals (symbol, base_symbol, direction, order_type, entry, pip_size, is_test) values ('BTCUSD', 'BTCUSD', 'buy', 'market', 60000, 1, true) returning id into sid;
  perform public.signal_create_receipts(sid);
  assert (select count(*) from public.receipts where signal_id = sid) = 1 and not exists (select 1 from public.signal_channels where key = 'btcusd'), 'test signals go to admins and create no channel';
end $$;

-- ---------- strategy channels: Gold Breakout apart from Gold Retrace ----------
do $$ declare sid uuid; src uuid; old uuid; begin
  assert (select label from public.signal_channels where key = 'gold') = 'Gold Retrace', 'the gold channel is shown as Gold Retrace';
  assert (select default_enabled from public.signal_channels where key = 'gold_breakout') = false and (select symbols from public.signal_channels where key = 'gold_breakout') = '{}', 'Gold Breakout: off by default, no symbols';
  assert public.channel_for_symbol('XAUUSD') = 'gold', 'a symbol never lands in Gold Breakout by itself';
  update public.user_channels set enabled = true where user_id = '44444444-4444-4444-4444-444444444444' and channel_key = 'gold';
  insert into public.ea_sources (name, api_key_hash, channel_key) values ('Gold Breakout EA', 'h-gb', 'gold_breakout') returning id into src;
  insert into public.ea_sources (name, api_key_hash) values ('XAU Retrace test', 'h-xau') returning id into old;
  -- tied source: only members with Gold Breakout (the admin has it; the member only has Gold Retrace)
  insert into public.signals (ea_source_id, symbol, base_symbol, direction, order_type, entry, pip_size) values (src, 'XAUUSD', 'XAUUSD', 'buy', 'market', 3600, 0.1) returning id into sid;
  perform public.signal_create_receipts(sid);
  assert exists (select 1 from public.receipts where signal_id = sid and user_id = '11111111-1111-1111-1111-111111111111'), 'Gold Breakout reaches the admin';
  assert not exists (select 1 from public.receipts where signal_id = sid and user_id = '44444444-4444-4444-4444-444444444444'), 'Gold Breakout does not reach a Gold Retrace member';
  assert (select channel_key from public.signals where id = sid) = 'gold_breakout' and (select strategy from public.signals where id = sid) = 'Gold Breakout', 'the signal keeps its channel and strategy name';
  insert into public.user_channels (user_id, channel_key, enabled) values ('44444444-4444-4444-4444-444444444444', 'gold_breakout', true);
  insert into public.signals (ea_source_id, symbol, base_symbol, direction, order_type, entry, pip_size) values (src, 'XAUUSD', 'XAUUSD', 'sell', 'market', 3610, 0.1) returning id into sid;
  perform public.signal_create_receipts(sid);
  assert exists (select 1 from public.receipts where signal_id = sid and user_id = '44444444-4444-4444-4444-444444444444'), 'switched on: the member gets Gold Breakout';
  -- untied source: the symbol's channel, as before
  insert into public.signals (ea_source_id, symbol, base_symbol, direction, order_type, entry, pip_size) values (old, 'XAUUSDm', 'XAUUSD', 'buy', 'market', 3600, 0.1) returning id into sid;
  perform public.signal_create_receipts(sid);
  assert (select channel_key from public.signals where id = sid) = 'gold' and (select strategy from public.signals where id = sid) = 'Gold Retrace', 'untied XAUUSD goes to Gold Retrace';
  assert exists (select 1 from public.receipts where signal_id = sid and user_id = '44444444-4444-4444-4444-444444444444'), 'and reaches Gold Retrace members';
  -- a symbol-only channel keeps no strategy name
  insert into public.signals (ea_source_id, symbol, base_symbol, direction, order_type, entry, pip_size) values (old, 'USDJPY', 'USDJPY', 'buy', 'market', 150, 0.01) returning id into sid;
  perform public.signal_create_receipts(sid);
  assert (select strategy from public.signals where id = sid) is null, 'USDJPY stays USDJPY';
  -- a test signal from a tied source: admins only, still named
  insert into public.signals (ea_source_id, symbol, base_symbol, direction, order_type, entry, pip_size, is_test) values (src, 'XAUUSD', 'XAUUSD', 'buy', 'market', 3600, 0.1, true) returning id into sid;
  perform public.signal_create_receipts(sid);
  assert (select count(*) from public.receipts where signal_id = sid) = 1 and (select strategy from public.signals where id = sid) = 'Gold Breakout', 'test: admins only, named';
  -- leave the member's switches as the blocks below expect them
  update public.user_channels set enabled = false where user_id = '44444444-4444-4444-4444-444444444444' and channel_key = 'gold';
  delete from public.user_channels where user_id = '44444444-4444-4444-4444-444444444444' and channel_key = 'gold_breakout';
end $$;
-- tying a source: admins only, known channels only
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ declare src uuid; begin
  select id into src from public.ea_sources where name = 'XAU Retrace test';
  perform public.admin_set_ea_channel(src, 'gold_breakout');
  assert (select channel_key from public.ea_sources where id = src) = 'gold_breakout', 'admin ties a source';
  begin perform public.admin_set_ea_channel(src, 'nope'); raise exception 'an unknown channel was accepted'; exception when sqlstate 'P0001' then null; end;
  assert (select channel_key from public.ea_sources where id = src) = 'gold_breakout', 'a refused change keeps the previous channel';
  perform public.admin_set_ea_channel(src, null);
  assert (select channel_key from public.ea_sources where id = src) is null, 'admin unties a source';
end $$;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
do $$ begin
  begin perform public.admin_set_ea_channel((select id from public.ea_sources limit 1), null); raise exception 'a member tied a source'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
do $$ begin
  assert public.my_channels() = '{usdjpy}', 'my channels: what is on for me';
  assert (select count(*) from public.stock_picks) = 0, 'no stocks channel: no picks to read';
  begin perform public.stock_take('cccccccc-cccc-cccc-cccc-cccccccccccc'); raise exception 'took a pick without the channel'; exception when sqlstate 'P0002' then null; end;
  begin perform public.admin_set_channel('44444444-4444-4444-4444-444444444444', 'stocks', true); raise exception 'a member switched a channel'; exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ begin
  perform public.admin_set_channel('44444444-4444-4444-4444-444444444444', 'stocks', true);
  perform public.admin_set_channel('44444444-4444-4444-4444-444444444444', 'wann', true);
  perform public.admin_set_channel('44444444-4444-4444-4444-444444444444', 'usdjpy', false);
  begin perform public.admin_set_channel('44444444-4444-4444-4444-444444444444', 'nope', true); raise exception 'unknown channel accepted'; exception when sqlstate 'P0001' then null; end;
  assert (select count(*) from public.admin_user_channels() where user_id = '44444444-4444-4444-4444-444444444444' and enabled) = 2, 'admin sees the effective switches';
  assert (select enabled from public.wann_access where user_id = '44444444-4444-4444-4444-444444444444'), 'the Wann switch is mirrored for older app versions';
end $$;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
do $$ declare p public.stock_positions; begin
  assert public.my_channels() = '{wann,stocks}', 'only what the admin left on';
  assert (select count(*) from public.stock_picks where asset = 'stock') = 1 and (select count(*) from public.stock_picks where asset = 'crypto') = 0, 'stocks on, crypto off';
  p := public.stock_take('cccccccc-cccc-cccc-cccc-cccccccccccc');
  assert p.amount_usd = 100, 'with the channel, the pick can be taken';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.channel_users('wann')) = 2, 'Wann goes to the admin and the member switched on';
  assert public.wann_create_receipts('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee') = 2, 'a Wann call reaches the admin and the newly enabled member';
  assert exists (select 1 from public.receipts where wann_call_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' and user_id = '44444444-4444-4444-4444-444444444444'), 'the member switched on holds it';
  assert not exists (select 1 from public.receipts where wann_call_id = 'ffffffff-ffff-ffff-ffff-ffffffffffff' and user_id = '33333333-3333-3333-3333-333333333333'), 'no Wann for a member without the channel';
end $$;

-- ---------- TJR module: admin-only, live trading locked, emergency stop ----------
reset role;
insert into public.tjr_runs (id, kind, model, symbol, trade_symbol, config, config_id) values ('abababab-abab-abab-abab-abababababab', 'backtest', 'A', 'NQ', 'MNQ', '{}', 'x');
insert into public.tjr_trades (run_id, seq, model, symbol, side, qty, signal_at, entry_at, entry, stop) values ('abababab-abab-abab-abab-abababababab', 1, 'A', 'MNQ', 'long', 1, now(), now(), 100, 99);
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin
  assert public.tjr_status() is null, 'a member learns nothing about the TJR module';
  assert (select count(*) from public.tjr_runs) = 0 and (select count(*) from public.tjr_trades) = 0, 'a member sees no runs and no trades';
  begin perform public.tjr_kill(true); raise exception 'a member pressed the emergency stop'; exception when insufficient_privilege then null; end;
  begin perform public.tjr_set_mode('paper'); raise exception 'a member changed the mode'; exception when insufficient_privilege then null; end;
  begin perform public.tjr_unlock_live('ENABLE LIVE TRADING'); raise exception 'a member unlocked live trading'; exception when insufficient_privilege then null; end;
  begin perform public.tjr_new_worker_key(); raise exception 'a member made a worker key'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.tjr_state; raise exception 'a member read the state row'; exception when insufficient_privilege then null; end;
  begin perform public.tjr_worker_ok('x'); raise exception 'a member called a worker function'; exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
create temp table _tjr (k text, v uuid, j uuid) on commit drop;
grant all on _tjr to authenticated;
do $$ declare st jsonb; k text; v uuid; j uuid; begin
  st := public.tjr_status();
  assert st ->> 'mode' = 'off' and not (st -> 'live_unlocked')::boolean and not (st -> 'kill')::boolean and not (st -> 'has_worker_key')::boolean, 'starts off, locked, no worker';
  assert (select count(*) from public.tjr_runs) = 1 and (select count(*) from public.tjr_trades) = 1, 'the admin sees runs and trades';
  begin perform public.tjr_set_mode('live'); raise exception 'live mode without the lock opened'; exception when insufficient_privilege then null; end;
  begin perform public.tjr_unlock_live('enable live trading'); raise exception 'a wrong phrase opened the lock'; exception when sqlstate '22023' then null; end;
  perform public.tjr_set_mode('paper');
  assert public.tjr_status() ->> 'mode' = 'paper', 'paper needs no lock';
  perform public.tjr_unlock_live('ENABLE LIVE TRADING');
  perform public.tjr_set_mode('live');
  assert public.tjr_status() ->> 'mode' = 'live' and (public.tjr_status() -> 'live_unlocked')::boolean, 'live only after the exact phrase';
  perform public.tjr_kill(true);
  st := public.tjr_status();
  assert st ->> 'mode' = 'off' and (st -> 'kill')::boolean and not (st -> 'live_unlocked')::boolean, 'the emergency stop turns everything off and locks live again';
  begin perform public.tjr_set_mode('paper'); raise exception 'restarted while the emergency stop is on'; exception when insufficient_privilege then null; end;
  begin perform public.tjr_unlock_live('ENABLE LIVE TRADING'); raise exception 'unlocked while the emergency stop is on'; exception when insufficient_privilege then null; end;
  perform public.tjr_kill(false);
  assert public.tjr_status() ->> 'mode' = 'off', 'clearing the stop restarts nothing';
  begin perform public.tjr_set_mode('live'); raise exception 'live came back by itself after the stop'; exception when insufficient_privilege then null; end;
  perform public.tjr_unlock_live('ENABLE LIVE TRADING'); perform public.tjr_set_mode('live'); perform public.tjr_lock_live();
  assert public.tjr_status() ->> 'mode' = 'off', 'locking live while live is running turns it off';
  k := public.tjr_new_worker_key();
  assert k like 'jt\_%' and length(k) = 51 and (public.tjr_status() -> 'has_worker_key')::boolean, 'a worker key is made and only its hash kept';
  begin perform public.tjr_save_version('bad', '{"model":"Z"}', 'x', '0.1.0'); raise exception 'a version with no valid model was saved'; exception when sqlstate 'P0001' then null; end;
  v := public.tjr_save_version('Baseline', '{"model":"A","symbol":"NQ"}', 'abc', '0.1.0', 'first');
  j := public.tjr_save_version('E try', '{"model":"E"}', 'e1', '0.1.0');
  assert not (select experimental from public.tjr_versions where id = v) and (select experimental from public.tjr_versions where id = j), 'model E is stored as experimental';
  perform public.tjr_set_active(v);
  j := public.tjr_enqueue('compare', jsonb_build_object('models', array['A','B'], 'version_id', v));
  begin perform public.tjr_enqueue('trade', '{}'); raise exception 'an unknown job kind was queued'; exception when check_violation then null; end;
  perform public.tjr_delete_run('abababab-abab-abab-abab-abababababab');
  assert (select count(*) from public.tjr_runs) = 0 and (select count(*) from public.tjr_trades) = 0, 'deleting a backtest removes its trades';
  insert into _tjr values (k, v, j);
end $$;
reset role;
do $$ declare t _tjr; job jsonb; st jsonb; begin
  select * into t from _tjr;
  assert public.tjr_worker_ok(t.k) and not public.tjr_worker_ok('jt_wrong') and not public.tjr_worker_ok(''), 'only the real worker key is accepted';
  assert (select worker_key_hash from public.tjr_state) <> t.k, 'the key itself is not stored';
  st := public.tjr_worker_state('{"version":"0.1.0","feed":"none"}');
  assert st ->> 'mode' = 'off' and st -> 'version' ->> 'name' = 'Baseline' and st -> 'version' -> 'config' ->> 'model' = 'A', 'the worker is told the mode and the active settings';
  assert (select worker_info ->> 'feed' from public.tjr_state) = 'none' and (select worker_seen_at from public.tjr_state) is not null, 'the heartbeat is recorded';
  job := public.tjr_claim_job();
  assert (job ->> 'id')::uuid = t.j and job ->> 'kind' = 'compare' and job -> 'version' -> 'config' ->> 'symbol' = 'NQ', 'the worker claims the job with its settings';
  assert public.tjr_claim_job() is null and (select status from public.tjr_jobs where id = t.j) = 'running', 'a job is handed out once';
end $$;
-- ---------- access that runs out ----------
insert into auth.users (id, email) values ('77777777-7777-7777-7777-777777777777', 'month@example.com');
update public.profiles set status = 'active' where email = 'month@example.com';
do $$ declare m uuid := '77777777-7777-7777-7777-777777777777'; begin
  assert public.has_channel(m, 'usdjpy') and not public.has_channel(m, 'terminal'), 'a new member has the defaults and nothing else';
  assert public.channel_expiry(m, 'usdjpy') between now() + interval '27 days' and now() + interval '32 days', 'the defaults carry a date one month after joining';
  update public.profiles set created_at = now() - interval '40 days' where id = m;
  assert not public.has_channel(m, 'usdjpy'), 'the defaults run out a month after joining';
end $$;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ declare m uuid := '77777777-7777-7777-7777-777777777777'; u timestamptz; ok boolean := false; begin
  assert (select expired and not enabled from public.admin_user_channels() where user_id = m and channel_key = 'usdjpy'), 'the admin sees that it ran out';
  perform public.admin_set_channel(m, 'usdjpy', true);
  select expires_at into u from public.admin_user_channels() where user_id = m and channel_key = 'usdjpy';
  assert public.has_channel(m, 'usdjpy') and u between now() + interval '27 days' and now() + interval '32 days', 'switching on gives one month';
  u := public.admin_extend_channel(m, 'usdjpy', 12);
  assert u > now() + interval '360 days', 'one year from today';
  perform public.admin_set_channel(m, 'usdjpy', true);
  assert (select expires_at from public.admin_user_channels() where user_id = m and channel_key = 'usdjpy') = u, 'switching on something already running keeps its date';
  assert public.admin_extend_channel(m, 'usdjpy', 6) between now() + interval '175 days' and now() + interval '190 days', 'six months from today';
  begin perform public.admin_extend_channel(m, 'usdjpy', 3); exception when others then ok := true; end;
  assert ok, 'only 1, 6 or 12 months';
  perform public.admin_set_channel(m, 'usdjpy', false);
  assert not public.has_channel(m, 'usdjpy') and (select expires_at is null and not expired from public.admin_user_channels() where user_id = m and channel_key = 'usdjpy'), 'off has no date';
  perform public.admin_extend_channel(m, 'gold', 1);
  assert public.admin_extend_channel('11111111-1111-1111-1111-111111111111', 'gold', 1) is null and public.has_channel('11111111-1111-1111-1111-111111111111', 'gold'), 'an admin never runs out';
end $$;
reset role;
update public.user_channels set expires_at = now() - interval '1 minute' where user_id = '77777777-7777-7777-7777-777777777777' and channel_key = 'gold';
do $$ begin
  assert not public.has_channel('77777777-7777-7777-7777-777777777777', 'gold'), 'a switch stops working the moment its date passes';
  assert not exists (select 1 from public.channel_users('gold') u where u = '77777777-7777-7777-7777-777777777777'), 'and its signals stop reaching the member';
end $$;
set role authenticated; set request.jwt.claim.sub = '77777777-7777-7777-7777-777777777777';
do $$ declare ok boolean := false; begin
  begin perform public.admin_extend_channel('77777777-7777-7777-7777-777777777777', 'gold', 12); exception when insufficient_privilege then ok := true; end;
  assert ok, 'a member cannot extend their own access';
end $$;
reset role;

-- ---------- terminal ----------
create temp table _term (who text primary key, k text);
grant all on _term to authenticated;
set role anon;
do $$ declare ok boolean := false; begin
  assert public.terminal_sync('jx_wrongwrongwrongwrongwrong', '{}') = 'err|key', 'an unknown key gets nothing';
  begin perform public.terminal_state(); exception when insufficient_privilege then ok := true; end;
  assert ok, 'the page functions are closed to anonymous callers';
end $$;
set role authenticated; set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
do $$ declare ok int := 0; begin
  begin perform public.terminal_state(); exception when insufficient_privilege then ok := ok + 1; end;
  begin perform public.terminal_new_key(); exception when insufficient_privilege then ok := ok + 1; end;
  assert ok = 2, 'a member without the terminal switch gets nothing';
end $$;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.admin_set_channel('22222222-2222-2222-2222-222222222222', 'terminal', true);
insert into _term select 'admin', public.terminal_new_key();
do $$ declare st jsonb; ok boolean := false; begin
  st := public.terminal_state();
  assert (st ->> 'linked')::boolean and (st ->> 'own')::boolean and not (st ->> 'online')::boolean, 'linked, but MT5 has not called yet';
  begin perform public.terminal_order('XAUUSD', 'buy', 'market', 0.10); exception when others then ok := sqlerrm like 'MT5 is offline%'; end;
  assert ok, 'no order while MT5 is offline';
end $$;
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); r text; begin
  assert (select key_hash <> k and is_house from public.terminal_links where user_id = '11111111-1111-1111-1111-111111111111'), 'only the hash is kept; the first admin link is the house feed';
  delete from public.terminal_watchers;   -- the page was closed: nobody is watching
  r := public.terminal_sync(k, '{"v":"1.00","acct":{"login":"5001","server":"Demo-Server","company":"Broker","cur":"USD","bal":10000,"eq":10000,"free":10000,"lev":100,"trade":true,"hedge":true},
    "mw":["XAUUSD","USDJPY.s"],"sym":[{"s":"XAUUSD","dg":2,"pt":0.01,"ts":0.01,"tv":1,"cs":100,"vmin":0.01,"vmax":100,"vstep":0.01,"sl":0}],
    "q":[{"s":"XAUUSD","b":2400.00,"a":2400.30,"t":1765700000}],"pos":[],"ord":[]}');
  assert r = 'cfg|0|3000|0|0.10|5|0|0|0|14|H1|2.0|1.0|0.25|0;h|0', format('first answer: settings only, slow pace, trading and trailing off, and a request for the trade history from the start: %s', r);
end $$;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ declare st jsonb; n int := 0; cid uuid; begin
  st := public.terminal_state('XAUUSD', 'H1');
  assert (st ->> 'online')::boolean and st -> 'account' ->> 'server' = 'Demo-Server' and (st -> 'account' ->> 'house')::boolean, 'the page sees the account';
  assert st -> 'symbols' -> 0 ->> 's' = 'XAUUSD' and (st -> 'symbols' -> 0 ->> 'ask')::numeric = 2400.30, 'and the price of the open chart';
  assert public.terminal_market_watch() = array['XAUUSD', 'USDJPY.s'], 'and the symbols MT5 has';
  begin perform public.terminal_order('XAUUSD', 'buy', 'market', 0.10); exception when others then if sqlerrm like 'Trading from J is switched off%' then n := n + 1; end if; end;
  perform public.terminal_save_settings('{"trading_enabled":true,"max_lot":0.5,"trail_enabled":true}');
  perform public.terminal_set_watch(array['XAUUSD', 'USDJPY.s']);
  begin perform public.terminal_order('XAUUSD', 'buy', 'market', 0.60); exception when others then if sqlerrm like 'Above your limit%' then n := n + 1; end if; end;
  begin perform public.terminal_order('XAUUSD', 'buy', 'market', 0.105); exception when others then if sqlerrm like 'Lot size must move%' then n := n + 1; end if; end;
  begin perform public.terminal_order('XAUUSD', 'buy', 'market', 0.10, null, 2401); exception when others then if sqlerrm like 'The stop is on the wrong side%' then n := n + 1; end if; end;
  begin perform public.terminal_order('XAUUSD', 'sell', 'market', 0.10, null, null, 2401); exception when others then if sqlerrm like 'The target is on the wrong side%' then n := n + 1; end if; end;
  begin perform public.terminal_order('XAUUSD', 'buy', 'limit', 0.10, 2405); exception when others then if sqlerrm like 'That price is on the wrong side%' then n := n + 1; end if; end;
  begin perform public.terminal_order('EURUSD', 'buy', 'market', 0.10); exception when others then if sqlerrm like 'MT5 has not sent this symbol%' then n := n + 1; end if; end;
  assert n = 7, format('every bad order is refused with its reason (%s of 7)', n);
  cid := public.terminal_order('XAUUSD', 'buy', 'market', 0.10, null, 2390, 2420);
  insert into _term values ('cmd1', cid::text);
  n := 0;
  begin perform public.terminal_order('XAUUSD', 'buy', 'market', 0.10, null, 2390, 2420); exception when others then if sqlerrm like 'The same order was just sent%' then n := 1; end if; end;
  assert n = 1, 'a double click is one trade';
  assert (select count(*) from jsonb_array_elements(public.terminal_state('XAUUSD', 'H1') -> 'commands') c where c ->> 'status' = 'queued') = 1, 'the page shows it waiting';
end $$;
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); cid text := (select t.k from _term t where t.who = 'cmd1'); r text; begin
  r := public.terminal_sync(k, '{"q":[{"s":"XAUUSD","b":2400.10,"a":2400.40,"t":1765700001}]}');
  assert r like 'cfg|1|500|1|0.5|5|0|1|0|14|H1|2.0|1.0|0.25|0;w|%' and r like '%;f|XAUUSD|H1%', format('someone is watching: fast pace, quotes and the open chart: %s', r);
  assert r like '%;c|' || cid || '|market|XAUUSD|buy|market|0.10|0|2390|2420|0|%', format('the order is handed to MT5: %s', r);
  assert (select status = 'sent' from public.terminal_commands where id = cid::uuid) is not false, 'sent';
  r := public.terminal_sync(k, '{}');
  assert r not like '%;c|%', 'and never handed over twice';
  r := public.terminal_sync(k, ('{"res":[{"id":"' || cid || '","ok":true,"rc":10009,"msg":"Request completed","ticket":555,"price":2400.42,"vol":0.10}],
    "pos":[{"t":555,"s":"XAUUSD","d":"buy","v":0.10,"o":2400.42,"sl":2390,"tp":2420,"p":2400.10,"pl":-3.2,"sw":0,"m":770077,"c":"J:abc","at":1765700002}],"ord":[]}')::jsonb);
  assert (select c.status = 'done' and c.ticket = 555 and c.fill_price = 2400.42 and c.retcode = 10009 from public.terminal_commands c where c.id = cid::uuid), 'filled: ticket and price recorded';
end $$;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ declare st jsonb; cid uuid; n int := 0; begin
  st := public.terminal_state('XAUUSD', 'H1');
  assert jsonb_array_length(st -> 'positions') = 1 and (st -> 'positions' -> 0 ->> 'ticket')::bigint = 555 and st -> 'commands' -> 0 ->> 'status' = 'done', 'the page shows the fill and the open trade';
  begin perform public.terminal_modify(555, 2401, null); exception when others then if sqlerrm like 'The stop is on the wrong side of the price%' then n := n + 1; end if; end;
  begin perform public.terminal_modify(555, null, 2399); exception when others then if sqlerrm like 'The target is on the wrong side of the price%' then n := n + 1; end if; end;
  assert n = 2, 'a stop or target on the wrong side of the price is refused with a plain reason';
  n := 0;
  cid := public.terminal_modify(555, 2395, null);
  insert into _term values ('cmd2', cid::text);
  begin perform public.terminal_modify(555, 2396, null); exception when others then if sqlerrm like 'A change to this trade is still in progress%' then n := n + 1; end if; end;
  begin perform public.terminal_close(555); exception when others then if sqlerrm like 'A change to this trade is still in progress%' then n := n + 1; end if; end;
  begin perform public.terminal_close(999); exception when others then if sqlerrm like 'That trade is no longer open%' then n := n + 1; end if; end;
  assert n = 3, 'one change at a time per trade, and only on trades that exist';
end $$;
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); cid text := (select t.k from _term t where t.who = 'cmd2'); r text; begin
  assert (select count(*) = 1 from public.terminal_commands c where c.kind = 'modify'), 'and the refused changes never became commands';
  r := public.terminal_sync(k, '{}');
  assert r like '%;c|' || cid || '|modify|XAUUSD|buy||0|0|2395|0|555|%', format('the stop change is handed over: %s', r);
  r := public.terminal_sync(k, ('{"res":[{"id":"' || cid || '","ok":false,"rc":10016,"msg":"Invalid stops","ticket":555,"price":0,"vol":0}]}')::jsonb);
  assert (select c.status = 'rejected' and c.message = 'Invalid stops' and c.retcode = 10016 from public.terminal_commands c where c.id = cid::uuid), 'a refusal is shown with the broker''s reason';
end $$;
-- never late: an order MT5 did not take in time is dead, and an unanswered one says so
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into _term select 'cmd3', public.terminal_order('XAUUSD', 'buy', 'limit', 0.20, 2380, 2370, 2400)::text;
insert into _term select 'cmd4', public.terminal_close(555, 0.05)::text;
reset role;
update public.terminal_commands set expires_at = now() - interval '1 second' where id = (select t.k::uuid from _term t where t.who = 'cmd3');
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); c3 uuid := (select t.k::uuid from _term t where t.who = 'cmd3'); c4 uuid := (select t.k::uuid from _term t where t.who = 'cmd4'); r text; begin
  r := public.terminal_sync(k, '{}');
  assert r not like '%' || c3 || '%' and (select status = 'expired' and message like 'MT5 did not pick it up%' from public.terminal_commands where id = c3), 'a late order is never handed over';
  assert r like '%;c|' || c4 || '|close|XAUUSD|buy||0.05|0|0|0|555|%', format('a partial close carries its size: %s', r);
  update public.terminal_commands set sent_at = now() - interval '40 seconds' where id = c4;
  r := public.terminal_sync(k, '{}');
  assert (select status = 'expired' and message like 'No answer from MT5%' from public.terminal_commands where id = c4), 'no answer is reported as no answer';
  r := public.terminal_sync(k, ('{"res":[{"id":"' || c4 || '","ok":true,"rc":10009,"msg":"Request completed","ticket":555,"price":2401.00,"vol":0.05}]}')::jsonb);
  assert (select status = 'done' and fill_volume = 0.05 from public.terminal_commands where id = c4), 'a late answer still tells the truth';
end $$;
-- trade history: the EA uploads closed trades in batches, the page reads its own back, and no money is kept
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); r text; begin
  r := public.terminal_sync(k, '{"hist":[
    {"d":9001,"pos":555,"s":"XAUUSD","sd":"buy","v":0.05,"o":2400.42,"c":2401.00,"ot":1765700002,"ct":1765700600,"cm":1765700600123,"sl":2390,"tp":2420,"r":"expert","m":770077,"cmt":"J:abc","dg":2},
    {"d":9002,"pos":556,"s":"XAUUSD","sd":"sell","v":0.10,"o":2410.00,"c":2415.50,"ot":1765701000,"ct":1765702000,"cm":1765702000456,"sl":2415.5,"tp":0,"r":"sl","m":0,"cmt":"","dg":2},
    {"d":9003,"pos":557,"s":"bad symbol","sd":"buy","v":0.10,"o":1,"c":1,"ot":1,"ct":1,"cm":1,"r":"manual","dg":2},
    {"d":9004,"pos":558,"s":"XAUUSD","sd":"hold","v":0.10,"o":1,"c":1,"ot":1,"ct":1,"cm":1,"r":"manual","dg":2}]}');
  assert r like '%;h|1765702000456', format('the answer names the newest trade J holds, so the EA sends only what came after: %s', r);
  assert (select count(*) = 2 from public.terminal_trades), 'two trades stored; a bad symbol and a bad side are dropped';
  assert (select reason = 'sl' and tp is null and account_login = '5001' from public.terminal_trades where deal = 9002), 'a stop-out by the stop is kept as such, on its account';
  r := public.terminal_sync(k, '{"hist":[{"d":9002,"pos":556,"s":"XAUUSD","sd":"sell","v":0.10,"o":2410.00,"c":2415.60,"ot":1765701000,"ct":1765702000,"cm":1765702000456,"sl":2415.5,"tp":0,"r":"sl","m":0,"cmt":"","dg":2}]}');
  assert (select count(*) = 2 and bool_or(price_close = 2415.60) from public.terminal_trades), 'the same deal sent twice is one row';
  assert public.terminal_sync('jx_wrongwrongwrongwrongwrong', '{"hist":[{"d":1,"s":"XAUUSD","sd":"buy","v":1,"o":1,"c":1,"ct":1,"cm":1}]}') = 'err|key'
     and (select count(*) = 2 from public.terminal_trades), 'an unknown key stores nothing';
end $$;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ declare h jsonb; ok boolean := false; begin
  h := public.terminal_history();
  assert jsonb_array_length(h) = 2 and (h -> 0 ->> 'deal')::bigint = 9002 and (h -> 1 ->> 'price_open')::numeric = 2400.42, format('the page reads its trades, newest first: %s', h);
  assert not (h -> 0 ? 'link_id') and not (h -> 0 ? 'profit'), 'without the link, and with no money in it';
  assert jsonb_array_length(public.terminal_history(1)) = 1 and (public.terminal_history(50, 1765702000456) -> 0 ->> 'deal')::bigint = 9001, 'older ones are asked for by close time';
  begin perform 1 from public.terminal_trades; exception when insufficient_privilege then ok := true; end;
  assert ok, 'the table itself is closed to the app';
  ok := false;
  begin perform public.terminal_sync_core('x', '{}'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'and the inner sync cannot be called from outside';
end $$;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin
  assert public.terminal_history() = '[]'::jsonb, 'another member, who reads the house feed, sees none of the owner''s trades';
end $$;
reset role;
-- MT5 moved to another account: its history starts empty, the first account's trades stay stored but are not shown
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); r text; begin
  r := public.terminal_sync(k, '{"acct":{"login":"6002"}}');
  assert r like '%;h|0', format('a new account is asked for its history from the start: %s', r);
  r := public.terminal_sync(k, '{"acct":{"login":"5001"}}');
  assert r like '%;h|1765702000456', 'and back on the first account J knows where it was';
end $$;
-- candles: asked once, served, then read
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare st jsonb; cd jsonb; n int := 0; begin
  st := public.terminal_state('XAUUSD', 'H1');
  assert (st ->> 'linked')::boolean and not (st ->> 'own')::boolean and st ? 'symbols' and not st ? 'positions' and not st ? 'account' and not st ? 'commands',
    'a member without their own MT5 sees prices only: never the owner''s account, trades or orders';
  begin perform public.terminal_order('XAUUSD', 'buy', 'market', 0.10); exception when others then if sqlerrm like 'Link your MT5 first%' then n := n + 1; end if; end;
  begin perform public.terminal_close(555); exception when others then if sqlerrm like 'Link your MT5 first%' then n := n + 1; end if; end;
  begin perform public.terminal_modify(555, 2000, null); exception when others then if sqlerrm like 'Link your MT5 first%' then n := n + 1; end if; end;
  begin perform public.terminal_save_settings('{"trading_enabled":false}'); exception when insufficient_privilege then n := n + 1; end;
  assert n = 4, format('and cannot touch the owner''s MT5 (%s of 4)', n);
  cd := public.terminal_candles('XAUUSD', 'H1', 300);
  assert (cd ->> 'pending')::boolean and jsonb_array_length(cd -> 'bars') = 0, 'candles are asked from MT5';
end $$;
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); r text; begin
  r := public.terminal_sync(k, '{}');
  assert r like '%;b|XAUUSD|H1|300%', format('MT5 is asked for the candles: %s', r);
  r := public.terminal_sync(k, '{"bars":[{"s":"XAUUSD","tf":"H1","full":true,"r":[[1765692000,2395,2399,2394,2398,120],[1765695600,2398,2402,2397,2401,150],[1765699200,2401,2403,2399,2400.1,40]]}]}');
  assert r not like '%;b|XAUUSD|H1%', 'once served it is not asked again';
  r := public.terminal_sync(k, '{"bars":[{"s":"XAUUSD","tf":"H1","r":[[1765699200,2401,2404,2399,2403.5,55]]}]}');
end $$;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare cd jsonb; st jsonb; begin
  cd := public.terminal_candles('XAUUSD', 'H1', 300);
  assert not (cd ->> 'pending')::boolean and jsonb_array_length(cd -> 'bars') = 3 and (cd -> 'bars' -> 2 ->> 4)::numeric = 2403.5 and (cd -> 'bars' -> 0 ->> 0)::bigint = 1765692000,
    'candles come back oldest first, the live one updated in place';
  st := public.terminal_state('XAUUSD', 'H1');
  assert jsonb_array_length(st -> 'tail') = 3 and (st -> 'tail' -> 2 ->> 2)::numeric = 2404, 'and the open chart gets its last bars with every poll';
end $$;
-- once MT5 has sent its Market Watch, a chart can be asked for only if the symbol is in it
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); r text; begin
  r := public.terminal_sync(k, '{"mw":["XAUUSD","EURUSD","bad|name;x"]}');
  assert (select market_watch = array['XAUUSD','EURUSD'] from public.terminal_links where is_house), 'the Market Watch is stored, odd names dropped';
end $$;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare st jsonb; n int := 0; begin
  begin perform public.terminal_candles('BTCUSD', 'H1', 300); exception when others then if sqlerrm like 'BTCUSD is not in the Market Watch%' then n := n + 1; end if; end;
  assert n = 1, 'a member cannot make the linked MT5 load a symbol it does not list';
  st := public.terminal_state('BTCUSD', 'H1');
  assert jsonb_array_length(st -> 'tail') = 0, 'and an unlisted chart is not opened';
  perform public.terminal_candles('EURUSD', 'H1', 300);
end $$;
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); r text; begin
  r := public.terminal_sync(k, '{}');
  assert r not like '%BTCUSD%' and r like '%;b|EURUSD|H1|300%', format('only the listed chart reaches MT5: %s', r);
  r := public.terminal_sync(k, '{"bars":[{"s":"EURUSD","tf":"H1","full":true,"r":[[1765692000,1.1,1.2,1.0,1.1,5]]}]}');
end $$;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
-- a second member links their own MT5: two accounts that can never reach each other
insert into _term select 'sub', public.terminal_new_key();
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'sub'); r text; begin
  assert (select not is_house from public.terminal_links where user_id = '22222222-2222-2222-2222-222222222222'), 'a member''s link is not the house feed';
  r := public.terminal_sync(k, '{"v":"1.00","acct":{"login":"9002","server":"Other-Server","cur":"EUR","bal":500,"eq":500,"trade":true},"pos":[],"ord":[]}');
  assert r like 'cfg|%', 'their EA is accepted';
end $$;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare st jsonb; n int := 0; begin
  st := public.terminal_state();
  assert (st ->> 'own')::boolean and st -> 'account' ->> 'server' = 'Other-Server' and jsonb_array_length(st -> 'positions') = 0 and jsonb_array_length(st -> 'commands') = 0,
    'they see their own account and none of the owner''s trades or orders';
  begin perform public.terminal_close(555); exception when others then if sqlerrm like 'That trade is no longer open%' then n := n + 1; end if; end;
  begin perform public.terminal_modify(555, 2000, null); exception when others then if sqlerrm like 'That trade is no longer open%' then n := n + 1; end if; end;
  assert n = 2, 'the owner''s ticket does not exist for them';
end $$;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.admin_set_channel('22222222-2222-2222-2222-222222222222', 'terminal', false);
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'sub'); begin
  assert public.terminal_sync(k, '{}') = 'err|access', 'switching the terminal off for a member stops their EA at once';
  update public.terminal_links set last_sync = now() - interval '20 seconds' where user_id = '11111111-1111-1111-1111-111111111111';
end $$;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ declare ok boolean := false; begin
  begin perform public.terminal_close(555); exception when others then ok := sqlerrm like 'MT5 is offline%'; end;
  assert ok and not (public.terminal_state() ->> 'online')::boolean, 'ten seconds of silence from MT5 and J takes no more orders';
  ok := false;
  begin perform 1 from public.terminal_links; exception when insufficient_privilege then ok := true; end;
  assert ok, 'the tables themselves are closed to the app';
  ok := false;
  begin insert into public.terminal_commands (link_id, user_id, kind, expires_at) select id, user_id, 'close', now() from public.terminal_links; exception when insufficient_privilege then ok := true; end;
  assert ok, 'nobody can write a command except through the checked functions';
end $$;
reset role;
-- ---------- terminal: the broker's whole symbol list, with MT5's folders (EA 1.13) ----------
create temp table _mw (mw text[], seen timestamptz);
insert into _mw select market_watch, last_sync from public.terminal_links where user_id = '11111111-1111-1111-1111-111111111111';
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); begin
  perform public.terminal_sync(k, jsonb_build_object('v', '1.13', 'pos', '[]'::jsonb, 'ord', '[]'::jsonb,
    'mw', (select jsonb_agg('S' || g) from generate_series(1, 2500) g) || '["BTCUSD", "ETHUSD"]'::jsonb,
    'mwp', (select jsonb_agg('Stocks/US'::text) from generate_series(1, 2500)) || '["Crypto", "<b>"]'::jsonb));
  assert (select cardinality(market_watch) = 2502 and market_watch[2501] = 'BTCUSD' and market_paths[2501] = 'Crypto' and market_paths[1] = 'Stocks/US'
            and market_paths[2502] = '' from public.terminal_links where user_id = '11111111-1111-1111-1111-111111111111'),
    'past 2000 symbols the whole list is kept, each with its folder; a folder that is not plain text is dropped';
end $$;
grant select on _mw to authenticated;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ declare m jsonb := public.terminal_market_list(); begin
  assert jsonb_array_length(m -> 's') = 2502 and m -> 's' ->> 2500 = 'BTCUSD' and m -> 'p' ->> 2500 = 'Crypto', 'the picker gets names and folders side by side';
end $$;
reset role;
update public.terminal_links set market_watch = (select mw from _mw), market_paths = '{}', last_sync = (select seen from _mw)
 where user_id = '11111111-1111-1111-1111-111111111111';

-- ---------- terminal: a Bybit account beside MT5 (J_Bybit EA) ----------
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ declare v jsonb := public.terminal_venues(); begin
  assert v ->> 'venue' = 'mt5' and (v -> 'mt5' ->> 'own')::boolean and not (v -> 'bybit' ->> 'own')::boolean, 'the page starts on MT5; no Bybit link yet';
  perform public.terminal_use('bybit');
  assert not (public.terminal_state() ->> 'linked')::boolean, 'on Bybit with no Bybit link and no Bybit house feed there is nothing to show';
end $$;
insert into _term select 'bybit', public.terminal_new_key();
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'bybit'); r text; begin
  assert (select count(*) from public.terminal_links where user_id = '11111111-1111-1111-1111-111111111111') = 2, 'one link per account: MT5 and Bybit';
  assert (select is_house from public.terminal_links where user_id = '11111111-1111-1111-1111-111111111111' and venue = 'bybit'), 'the first admin Bybit link is the Bybit house feed';
  r := public.terminal_sync(k, '{"v":"1.00","acct":{"login":"bybit-uta","server":"Bybit","company":"Bybit","cur":"USDT","bal":2000,"eq":2000,"free":2000,"lev":10,"trade":true,"hedge":false},
    "mw":["BTCUSDT","ETHUSDT"],"mwp":["Crypto/Perpetuals","Crypto/Perpetuals"],
    "sym":[{"s":"BTCUSDT","dg":1,"pt":0.1,"ts":0.1,"tv":0.1,"cs":1,"vmin":0.001,"vmax":100,"vstep":0.001,"sl":0}],
    "q":[{"s":"BTCUSDT","b":60000.0,"a":60000.1,"t":1765700000}],
    "pos":[{"t":7001,"s":"BTCUSDT","d":"buy","v":0.002,"o":59000,"sl":58000,"tp":63000,"p":60000,"pl":0,"sw":0,"m":0,"c":"","at":1765690000,"lq":52000.5}],"ord":[]}');
  assert r like 'cfg|%;v|1000;h|%', format('a Bybit link is told its order value limit: %s', r);
  assert (select liq from public.terminal_positions where ticket = 7001) = 52000.5, 'the liquidation price is kept';
end $$;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ declare st jsonb; n int := 0; cid uuid; begin
  st := public.terminal_state('BTCUSDT', 'H1');
  assert (st ->> 'online')::boolean and st -> 'account' ->> 'company' = 'Bybit' and (st -> 'positions' -> 0 ->> 'liq')::numeric = 52000.5, 'the page sees the Bybit account and its liquidation price';
  assert public.terminal_market_list() -> 'p' ->> 0 = 'Crypto/Perpetuals', 'and Bybit''s contracts';
  begin perform public.terminal_order('BTCUSDT', 'buy', 'market', 0.002); exception when others then if sqlerrm like 'Trading from J is switched off%' then n := n + 1; end if; end;
  perform public.terminal_save_settings('{"trading_enabled":true,"max_value":500}');
  begin perform public.terminal_order('BTCUSDT', 'buy', 'market', 0.01); exception when others then if sqlerrm like 'Above your limit of 500 USDT%' then n := n + 1; end if; end;
  begin perform public.terminal_order('BTCUSDT', 'buy', 'market', 0.0015); exception when others then if sqlerrm like 'Size must move in steps of 0.001%' then n := n + 1; end if; end;
  begin perform public.terminal_leverage('BTCUSDT', 0.5); exception when others then if sqlerrm like 'Leverage goes from 1%' then n := n + 1; end if; end;
  assert n = 4, format('Bybit orders are checked in coins and USDT value (%s of 4)', n);
  cid := public.terminal_order('BTCUSDT', 'buy', 'market', 0.005, null, 59000, 62000);
  assert cid is not null and public.terminal_leverage('BTCUSDT', 10) is not null, 'a Bybit order and a leverage change are queued';
  perform public.terminal_use('mt5');
  assert public.terminal_state() -> 'account' ->> 'server' = 'Demo-Server', 'back on MT5 the page sees the MT5 account again';
  n := 0;
  begin perform public.terminal_leverage('XAUUSD', 10); exception when others then if sqlerrm like 'Leverage is set in MT5%' then n := 1; end if; end;
  assert n = 1, 'no leverage command for MT5';
end $$;
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'bybit'); r text; begin
  r := public.terminal_sync(k, '{"v":"1.00","pos":[],"ord":[]}');
  assert r like '%;c|%|market|BTCUSDT|buy|market|0.005|0|59000|62000|0|%' and r like '%;c|%|leverage|BTCUSDT|||10|%', format('the J_Bybit EA receives the order and the leverage change: %s', r);
  assert (select count(*) from public.terminal_commands c join public.terminal_links l on l.id = c.link_id where l.venue = 'mt5' and c.symbol = 'BTCUSDT') = 0, 'nothing of it reaches the MT5 link';
end $$;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.terminal_use('bybit'); select public.terminal_unlink(); select public.terminal_use('mt5');
reset role;
do $$ begin
  assert (select count(*) from public.terminal_links where user_id = '11111111-1111-1111-1111-111111111111') = 1, 'unlinking Bybit leaves the MT5 link';
end $$;

-- ---------- terminal workspace: several charts, drawings, alerts ----------
-- a netting account, and an account switch
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); r text; begin
  r := public.terminal_sync(k, '{"acct":{"hedge":false,"trade":true},"q":[{"s":"XAUUSD","b":2400.00,"a":2400.30,"t":1765700090}],
    "pos":[{"t":777,"s":"XAUUSD","d":"buy","v":2.45,"o":2400,"sl":0,"tp":0,"p":2400,"pl":0,"sw":0,"m":0,"c":"","at":1765700000}],"ord":[]}');
end $$;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ declare ok boolean := false; lim numeric; begin
  select (public.terminal_state() -> 'settings' ->> 'max_lot')::numeric * (public.terminal_state() -> 'settings' ->> 'max_positions')::numeric into lim;
  begin perform public.terminal_order('XAUUSD', 'buy', 'market', lim - 2.45 + 0.01, null, null, null); exception when others then ok := sqlerrm like 'This would take the XAUUSD position above your limits%' or sqlerrm like 'Above your limit%'; end;
  assert ok, 'on a netting account the position cannot be stacked past the limits';
  insert into _term values ('cmd9', public.terminal_order('XAUUSD', 'sell', 'market', 0.01, null, null, null)::text);
end $$;
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); cid text := (select t.k from _term t where t.who = 'cmd9'); login text; r text; begin
  select account_login into login from public.terminal_links where is_house;
  r := public.terminal_sync(k, format('{"acct":{"login":"%s"},"pos":[],"ord":[]}', coalesce(login, '1') || '9')::jsonb);
  assert r not like '%;c|%' and (select status = 'expired' and message like 'MT5 was switched to another account%' from public.terminal_commands where id = cid::uuid),
    format('an order queued for one account never lands on another: %s', r);
  r := public.terminal_sync(k, format('{"acct":{"login":"%s","hedge":true},"pos":[],"ord":[]}', coalesce(login, '1'))::jsonb);
end $$;
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); r text; begin
  r := public.terminal_sync(k, '{"q":[{"s":"XAUUSD","b":2400.00,"a":2400.30,"t":1765700100}]}');
  delete from public.terminal_watchers;
end $$;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ declare j jsonb; n int := 0; begin
  perform public.terminal_alert_add('XAUUSD', 2405, '  Break of the high ', true);
  perform public.terminal_alert_add('XAUUSD', 2390);
  begin perform public.terminal_alert_add('XAUUSD', 2400.00); exception when others then if sqlerrm like 'The price is already there%' then n := n + 1; end if; end;
  begin perform public.terminal_alert_add('BTCUSD', 5); exception when others then if sqlerrm like 'unknown symbol%' then n := n + 1; end if; end;
  begin perform public.terminal_alert_add('EURUSD', 1.2); exception when others then if sqlerrm like 'No recent price for EURUSD%' then n := n + 1; end if; end;
  assert n = 3, 'an alert needs a listed symbol, a known price, and a level the price is not sitting on';
  j := public.terminal_alerts();
  assert jsonb_array_length(j -> 'alerts') = 2 and (j ->> 'can_members')::boolean
     and (select count(*) from jsonb_array_elements(j -> 'alerts') x where (x ->> 'side' = 'above' and x ->> 'audience' = 'members' and x ->> 'note' = 'Break of the high')
                                                                    or (x ->> 'side' = 'below' and x ->> 'audience' = 'me')) = 2,
    format('the side comes from where the price is now: %s', j);
  perform public.terminal_save_drawings('XAUUSD', '[{"k":"line"}]');
  assert public.terminal_drawings('XAUUSD') -> 0 ->> 'k' = 'line' and public.terminal_drawings('EURUSD') = '[]'::jsonb, 'drawings are kept per symbol';
  n := 0;
  begin perform public.terminal_save_drawings('XAUUSD', '{}'); exception when others then if sqlerrm like 'drawings must be a list%' then n := n + 1; end if; end;
  assert n = 1, 'and only a list is stored';
  perform public.terminal_pattern_watch_set(array['H4', 'M1', 'H1'], true);
  assert public.terminal_alerts() -> 'pattern_tfs' = '["H1", "H4"]'::jsonb, 'pattern alerts take fifteen minutes and up';
  j := public.terminal_tails('[{"s":"XAUUSD","tf":"H1"},{"s":"EURUSD","tf":"H1"},{"s":"BTCUSD","tf":"H1"},{"s":"bad|x","tf":"H1"}]');
  assert j ? 'XAUUSD|H1' and j ? 'EURUSD|H1' and not j ? 'BTCUSD|H1' and jsonb_array_length(j -> 'XAUUSD|H1') = 3, format('several charts in one call, listed symbols only: %s', j);
end $$;
reset role;
do $$ declare k text := (select t.k from _term t where t.who = 'admin'); admin uuid := '11111111-1111-1111-1111-111111111111'; r text; lid uuid; j jsonb; begin
  select id into lid from public.terminal_links where user_id = admin;
  r := public.terminal_sync(k, '{}');
  assert r like 'cfg|1|500|%' and r like '%;f|EURUSD|H1%' and r like '%;f|XAUUSD|H1%', format('every open chart is fed, not just one: %s', r);
  delete from public.terminal_watchers;
  r := public.terminal_sync(k, '{"q":[{"s":"XAUUSD","b":2404.90,"a":2405.20,"t":1765700101}]}');
  assert split_part(r, ';', 1) like 'cfg|0|3000|%|1' and r like '%;w|%XAUUSD%', format('with an alert waiting, prices are wanted even when no page is open: %s', r);
  assert not exists (select 1 from public.terminal_notices), 'not there yet: nothing sent';
  r := public.terminal_sync(k, '{"q":[{"s":"XAUUSD","b":2405.10,"a":2405.40,"t":1765700102}]}');
  assert (select count(*) = 1 and bool_and(title like 'XAUUSD is up at 2405%' and body like 'Break of the high. Price now 2405.1%' and audience = 'members' and kind = 'price') from public.terminal_notices),
    format('the level is reached: one notice (%s)', (select jsonb_agg(to_jsonb(n)) from public.terminal_notices n));
  assert (select status = 'fired' and fired_price = 2405.10 from public.terminal_alerts where price = 2405), 'the alert is marked as fired with the price';
  r := public.terminal_sync(k, '{"q":[{"s":"XAUUSD","b":2405.60,"a":2405.90,"t":1765700103}]}');
  assert (select count(*) = 1 from public.terminal_notices) and (select status = 'active' from public.terminal_alerts where price = 2390), 'it fires once, and the other alert keeps waiting';
  assert (select array_agg(u) = array[admin] from public.terminal_notice_recipients((select id from public.terminal_notices limit 1)) u), 'nobody has the Alerts switch yet: only the admin gets it';
  assert (select count(*) from public.terminal_notices_claim(10)) = 1 and (select count(*) from public.terminal_notices_claim(10)) = 0, 'a notice is handed to the sender once';
  -- pattern alerts
  j := public.terminal_scan_jobs();
  assert jsonb_array_length(j) = 1 and j -> 0 ->> 'link_id' = lid::text and not (j -> 0 ->> 'primed')::boolean and j -> 0 -> 'tfs' = '["H1", "H4"]'::jsonb, format('one member has pattern alerts on: %s', j);
  j := public.terminal_scan_bars(lid, 'XAUUSD', 'H1');
  assert (j ->> 'fresh')::boolean and jsonb_array_length(j -> 'bars') = 3, format('the scanner reads the candles J has: %s', j);
  assert not (public.terminal_scan_bars(lid, 'BTCUSD', 'H1') ->> 'fresh')::boolean, 'and never an unlisted symbol';
  assert public.terminal_scan_report(admin, '[{"key":"XAUUSD|H1|hs|1","symbol":"XAUUSD","tf":"H1","title":"old","body":"b"}]', true) = 0, 'what is already on the charts at the first scan is not news';
  assert (select primed_at is not null from public.terminal_pattern_watch where user_id = admin), 'and from then on new shapes are told';
  assert public.terminal_scan_report(admin, '[{"key":"XAUUSD|H1|hs|1","symbol":"XAUUSD","tf":"H1","title":"old","body":"b"},{"key":"XAUUSD|H1|tri|2","symbol":"XAUUSD","tf":"H1","title":"XAUUSD H1: ascending triangle","body":"Forming"}]') = 1
     and public.terminal_scan_report(admin, '[{"key":"XAUUSD|H1|tri|2","symbol":"XAUUSD","tf":"H1","title":"x","body":"y"}]') = 0, 'a new shape is told once';
  assert (select count(*) = 1 and bool_and(audience = 'members' and title = 'XAUUSD H1: ascending triangle') from public.terminal_notices where kind = 'pattern'), 'as a notice for the members';
end $$;
-- a member: gets the members' notices only while their Alerts switch is on, and cannot set alerts without the terminal
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare ok boolean := false; begin
  assert jsonb_array_length(public.terminal_notices_list()) = 0, 'without the Alerts switch a member sees no notices';
  begin perform public.terminal_alert_add('XAUUSD', 2500); exception when others then ok := sqlerrm like 'no terminal access%'; end;
  assert ok, 'and cannot set an alert without the terminal';
  ok := false;
  begin perform public.terminal_history(); exception when others then ok := sqlerrm like 'no terminal access%'; end;
  assert ok, 'nor read a trade history';
end $$;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.admin_set_channel('22222222-2222-2222-2222-222222222222', 'alerts', true);
select public.admin_set_channel('22222222-2222-2222-2222-222222222222', 'terminal', true);
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare ok boolean := false; mine uuid; begin
  assert jsonb_array_length(public.terminal_notices_list()) = 2, 'with it they see what was sent to members';
  begin perform public.terminal_alert_add('XAUUSD', 2500, null, true); exception when others then ok := sqlerrm like 'Only an admin can send an alert to members%'; end;
  assert ok, 'a member cannot broadcast';
  assert public.terminal_drawings('XAUUSD') = '[]'::jsonb and jsonb_array_length(public.terminal_alerts() -> 'alerts') = 0, 'and sees nobody else''s drawings or alerts';
  ok := false;
  begin perform 1 from public.terminal_alerts; exception when insufficient_privilege then ok := true; end;
  assert ok, 'the alert tables are closed to the app';
end $$;
reset role;
do $$ begin
  assert (select count(*) = 2 from public.terminal_notice_recipients((select min(id) from public.terminal_notices)) u), 'now the member with the switch is a recipient too';
end $$;
-- ---------------------------------------------------------------------------------------------------------------
-- guests: invite link, claim, what a guest can and cannot read, progress, bans
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare ok boolean := false; begin
  begin perform public.admin_guest_invite('Nope'); exception when others then ok := sqlerrm = 'admin only'; end;
  assert ok, 'a member cannot make guest links';
  ok := false;
  begin perform public.guest_me(); exception when others then ok := sqlerrm = 'not a guest'; end;
  assert ok, 'a member is not a guest';
end $$;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.admin_guest_invite('Ti Jak') ->> 'code' as guest_code \gset
select public.admin_guest_video_save(null, 'Leson 1', 'https://vz-test.b-cdn.net/abc/playlist.m3u8') as guest_video \gset
do $$ declare ok boolean := false; begin
  assert jsonb_array_length(public.admin_guests() -> 'invites') = 1, 'the new link is waiting';
  begin perform public.admin_guest_video_save(null, 'Bad', 'http://x.test/a.m3u8'); exception when others then ok := sqlerrm like 'paste the video%'; end;
  assert ok, 'only https video links';
end $$;
reset role;
select set_config('t.guest_code', :'guest_code', false) \g /dev/null
do $$ begin
  assert current_setting('t.guest_code') ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$', 'an 8-character code without look-alike letters';
end $$;
-- the server takes the code (typed in lower case with a dash) once, makes the user and finishes the claim
select (public.guest_take_invite(lower(substr(:'guest_code', 1, 4)) || '-' || lower(substr(:'guest_code', 5)))).id as guest_invite \gset
do $$ begin
  assert (public.guest_take_invite(current_setting('t.guest_code'))).id is null, 'a code works once';
end $$;
insert into auth.users (id, email) values ('99999999-9999-9999-9999-999999999999', 'g-test@guests.invalid');
select public.guest_finish_claim(:'guest_invite', '99999999-9999-9999-9999-999999999999', 'ios', true);
do $$ begin
  assert (select role = 'guest' and status = 'guest' and name = 'Ti Jak' from public.profiles where id = '99999999-9999-9999-9999-999999999999'), 'the profile is a guest';
  assert (select access_until between now() + interval '71 hours' and now() + interval '73 hours' and platform = 'ios' and installed from public.guests where user_id = '99999999-9999-9999-9999-999999999999'), '3 days from the claim';
  assert not exists (select 1 from public.channel_users('usdjpy') u where u = '99999999-9999-9999-9999-999999999999'), 'a guest gets no signals';
  assert not public.has_channel('99999999-9999-9999-9999-999999999999', 'usdjpy') and not public.has_channel('99999999-9999-9999-9999-999999999999', 'gold'), 'and no channel, whatever the defaults';
end $$;
-- a closed signal and a test signal: the guest sees the first, in pips, without its levels
update public.signals set status = 'closed', outcome = 'win', result_pips = 52.5, close_reason = 'tp', closed_at = now() - interval '1 hour' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
set role authenticated; set request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
do $$ declare me jsonb := public.guest_me(); r jsonb := public.guest_results(); ok boolean := false; begin
  assert me ->> 'name' = 'Ti Jak' and (me ->> 'expired')::boolean = false and (me ->> 'devices')::int = 0, 'the guest reads their own state';
  assert jsonb_array_length(me -> 'videos') = 1, 'and the videos';
  assert jsonb_array_length(r) = 1 and (r -> 0 ->> 'pips')::numeric = 52.5 and r -> 0 ->> 'outcome' = 'win', 'the closed signal is a result';
  assert not (r -> 0 ? 'entry') and not (r -> 0 ? 'sl') and not (r -> 0 ? 'tp'), 'without entry, stop or target';
  assert (select count(*) from public.signals) = 0 and (select count(*) from public.receipts) = 0, 'no signal or receipt through the tables';
  assert (select count(*) from public.settings) = 0, 'no members'' settings';
  assert (select count(*) from public.profiles) = 1, 'only their own profile';
  assert coalesce(cardinality(public.my_channels()), 0) = 0, 'no channels';
  begin perform public.terminal_state(); exception when others then ok := sqlerrm like 'no terminal access%'; end;
  assert ok, 'no terminal';
  ok := false;
  assert (public.guest_week(date_trunc('week', now() at time zone 'America/New_York')::date) ->> 'wins')::int = 1, 'the week counts the win';
  begin perform public.admin_guests(); exception when others then ok := sqlerrm = 'admin only'; end;
  assert ok, 'a guest is not an admin';
  ok := false;
  begin perform 1 from public.guest_invites; exception when insufficient_privilege then ok := true; end;
  assert ok, 'the guest tables are closed to the app';
  ok := false;
  begin perform public.guest_take_invite('AAAA2222'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'only the server takes codes';
  ok := false;
  begin perform public.profile_accept_invite(); exception when others then ok := true; end;
  assert ok or (select status from public.profiles where id = '99999999-9999-9999-9999-999999999999') = 'guest', 'accepting a member invite does not make a guest a member';
end $$;
select public.guest_seen('android_web', true);
-- watching: a jump to the end is not finishing; playing most of it is
do $$ declare vid uuid := (select (public.guest_me() -> 'videos' -> 0 ->> 'id')::uuid); begin
  perform public.guest_progress_save(vid, 10, 7200);
  assert not (public.guest_progress_save(vid, 7100, 7200) ->> 'finished')::boolean, 'a jump to the end is not watching';
end $$;
reset role;
update public.guest_progress set watched_sec = 6000, position_sec = 6800, updated_at = now() - interval '1 minute' where user_id = '99999999-9999-9999-9999-999999999999';
set role authenticated; set request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
do $$ declare vid uuid := (select (public.guest_me() -> 'videos' -> 0 ->> 'id')::uuid); ok boolean := false; begin
  assert (public.guest_progress_save(vid, 6860, 7200) ->> 'finished')::boolean, 'played most of it and reached the end: finished';
  perform public.guest_report_capture('screenshot');
  assert (public.guest_me() ->> 'banned')::boolean and jsonb_array_length(public.guest_me() -> 'videos') = 0, 'a screenshot bans and hides the videos';
  assert jsonb_array_length(public.guest_results()) = 0, 'and the results';
  begin perform public.guest_progress_save(vid, 6900, 7200); exception when others then ok := sqlerrm = 'access ended'; end;
  assert ok, 'a banned guest cannot play';
end $$;
-- the admin lifts the ban, adds days, and makes a new link for a new phone
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.admin_guest_ban('99999999-9999-9999-9999-999999999999', false);
select public.admin_guest_extend('99999999-9999-9999-9999-999999999999', 3);
select public.admin_guest_invite(null, '99999999-9999-9999-9999-999999999999') ->> 'code' as guest_code2 \gset
do $$ declare g jsonb := public.admin_guests() -> 'guests' -> 0; begin
  assert g ->> 'banned_at' is null and (g ->> 'access_until')::timestamptz > now() + interval '5 days', 'unbanned with 3 more days';
  assert jsonb_array_length(g -> 'progress') = 1 and g -> 'progress' -> 0 ->> 'finished_at' is not null, 'the admin sees what they watched';
  assert (public.admin_guests() -> 'invites' -> 0 ->> 'name') = 'Ti Jak', 'a new link carries the guest''s name';
end $$;
reset role;
select (public.guest_take_invite(:'guest_code2')).id as guest_invite2 \gset
insert into auth.sessions (user_id) values ('99999999-9999-9999-9999-999999999999');
select public.guest_finish_claim(:'guest_invite2', '99999999-9999-9999-9999-999999999999', 'android_app', true);
do $$ begin
  assert not exists (select 1 from auth.sessions where user_id = '99999999-9999-9999-9999-999999999999'), 'the old phone is signed out';
  assert (select platform from public.guests where user_id = '99999999-9999-9999-9999-999999999999') = 'android_app', 'the new phone is recorded';
  assert (select count(*) from public.guests) = 1, 'still one guest';
end $$;
-- clips: only the service role touches them; a clip lasts 1 to 90 seconds
reset role;
insert into public.guest_videos (id, title, hls_url) values ('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', 'Clip source', 'https://example.com/v/playlist.m3u8');
insert into public.guest_clips (video_id, start_s, end_s) values ('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', 600, 690);
do $$ begin
  begin insert into public.guest_clips (video_id, start_s, end_s) values ('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', 600, 695); raise exception 'a 95 s clip was accepted'; exception when check_violation then null; end;
  begin insert into public.guest_clips (video_id, start_s, end_s) values ('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', 600, 600.5); raise exception 'a half-second clip was accepted'; exception when check_violation then null; end;
  begin insert into public.guest_clips (video_id, start_s, end_s, shape) values ('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', 0, 10, 'round'); raise exception 'an unknown shape was accepted'; exception when check_violation then null; end;
  assert (select shape = 'vertical' and status = 'waiting' and expires_at > now() + interval '6 days' from public.guest_clips limit 1), 'a new clip is vertical, waiting, kept 7 days';
  insert into public.guest_clips (video_id, start_s, end_s, crop_x, crop_y, crop_w, crop_h) values ('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', 0, 10, 0.4, 0.3, 0.3, 0.7);
  begin insert into public.guest_clips (video_id, start_s, end_s, crop_x, crop_y, crop_w, crop_h) values ('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', 0, 10, 0.8, 0, 0.3, 1); raise exception 'a crop past the right edge was accepted'; exception when check_violation then null; end;
  begin insert into public.guest_clips (video_id, start_s, end_s, crop_x, crop_y, crop_w, crop_h) values ('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', 0, 10, 0, 0, 0.05, 1); raise exception 'a sliver crop was accepted'; exception when check_violation then null; end;
  begin insert into public.guest_clips (video_id, start_s, end_s, crop_x) values ('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', 0, 10, 0.2); raise exception 'half a crop was accepted'; exception when check_violation then null; end;
end $$;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ begin
  begin perform 1 from public.guest_clips; raise exception 'the app read clips directly'; exception when insufficient_privilege then null; end;
end $$;
reset role;
-- ---------- auto trading of a strategy (Gold Breakout) through J_Terminal ----------
create temp table _auto (n text primary key, id uuid);
grant all on _auto to authenticated;
do $$ declare k text := (select t.k from _term t where t.who = 'sub'); r text; begin
  assert public.terminal_version_at_least('1.14', '1.14') and public.terminal_version_at_least('1.20', '1.14') and public.terminal_version_at_least('2.0', '1.14'), 'new versions pass';
  assert not public.terminal_version_at_least('1.9', '1.14') and not public.terminal_version_at_least('1.13', '1.14') and not public.terminal_version_at_least(null, '1.14')
     and not public.terminal_version_at_least('beta', '1.14'), 'old or unreadable versions do not';
  r := public.terminal_sync(k, '{"v":"1.13","acct":{"login":"9002","server":"Other-Server","cur":"USD","bal":5000,"eq":5000,"trade":true,"hedge":true},
    "mw":["EURUSDm","XAUUSDm"],"sym":[{"s":"XAUUSDm","dg":2,"pt":0.01,"ts":0.01,"tv":1,"cs":100,"vmin":0.01,"vmax":100,"vstep":0.01,"sl":0}],
    "q":[{"s":"XAUUSDm","b":3600.00,"a":3600.30,"t":1765700000}],"pos":[],"ord":[]}');
  assert r like 'cfg|%', 'the member''s MT5 is online';
  update public.terminal_settings set trading_enabled = true where link_id = (select id from public.terminal_links where user_id = '22222222-2222-2222-2222-222222222222' and venue = 'mt5');
  assert public.terminal_broker_symbol((select id from public.terminal_links where user_id = '22222222-2222-2222-2222-222222222222' and venue = 'mt5'), 'XAUUSD') = 'XAUUSDm', 'the member''s broker name for gold';
  assert (select (value #>> '{}')::boolean from public.settings where key = 'autotrade_paused'), 'auto trading starts paused for everyone';
  assert (select default_enabled = false and kind = 'autotrade' from public.signal_channels where key = 'autotrade'), 'the admin allowance is off by default';
end $$;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare st jsonb; g jsonb; ok boolean := false; begin
  st := public.autotrade_state();
  g := st -> 'strategies' -> 0;
  assert (st ->> 'paused')::boolean and g ->> 'key' = 'gold_breakout' and not (g ->> 'enabled')::boolean and (g ->> 'risk_pct')::numeric = 0.5, 'Gold Breakout listed, off, risk 0.5%';
  assert g ->> 'blocker' = 'An admin has not allowed auto trading for you.', format('not allowed: %s', g ->> 'blocker');
  assert g -> 'symbol' ->> 'symbol' = 'XAUUSDm' and (g -> 'symbol' ->> 'bid')::numeric = 3600, 'with the member''s gold price for the smallest account';
  begin perform public.autotrade_set('gold_breakout', true, 0.5); exception when others then ok := sqlerrm = 'An admin has not allowed auto trading for you.'; end;
  assert ok, 'cannot turn it on without the allowance';
  ok := false;
  begin perform 1 from public.strategy_autotrade; exception when insufficient_privilege then ok := true; end;
  assert ok, 'the choices table is closed to the app';
  ok := false;
  begin perform public.autotrade_queue(gen_random_uuid()); exception when insufficient_privilege then ok := true; end;
  assert ok, 'members cannot queue auto trades';
end $$;
reset role;
insert into public.user_channels (user_id, channel_key, enabled) values ('22222222-2222-2222-2222-222222222222', 'autotrade', true)
on conflict (user_id, channel_key) do update set enabled = true;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare ok int := 0; begin
  assert public.autotrade_state() -> 'strategies' -> 0 ->> 'blocker' = 'You don''t get Gold Breakout signals.', 'allowed, but no Gold Breakout channel';
  begin perform public.autotrade_set('gold_breakout', false, 3); exception when others then if sqlerrm like 'Risk per trade must be between 0.25% and 2%%' then ok := ok + 1; end if; end;
  begin perform public.autotrade_set('gold_breakout', false, 0.1); exception when others then if sqlerrm like 'Risk per trade must be between%' then ok := ok + 1; end if; end;
  begin perform public.autotrade_set('gold', true, 1); exception when others then if sqlerrm = 'That strategy cannot be auto-traded.' then ok := ok + 1; end if; end;
  assert ok = 3, format('risk outside 0.25-2%% and strategies without a rule are refused (%s of 3)', ok);
  perform public.autotrade_set('gold_breakout', false, 1);   -- a choice can be saved while it is off
end $$;
reset role;
insert into public.user_channels (user_id, channel_key, enabled) values ('22222222-2222-2222-2222-222222222222', 'gold_breakout', true)
on conflict (user_id, channel_key) do update set enabled = true;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin
  assert public.autotrade_state() -> 'strategies' -> 0 ->> 'blocker' = 'Update J_Terminal in your MT5 to version 1.14 or later.', 'an old J_Terminal blocks it';
end $$;
reset role;
do $$ begin perform public.terminal_sync((select t.k from _term t where t.who = 'sub'), '{"v":"1.14"}'); end $$;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare g jsonb; begin
  g := public.autotrade_state() -> 'strategies' -> 0;
  assert g ->> 'blocker' is null and (g ->> 'risk_pct')::numeric = 1, 'available now, with the saved risk';
  perform public.autotrade_set('gold_breakout', true, 1);
  assert (public.autotrade_state() -> 'strategies' -> 0 ->> 'enabled')::boolean, 'turned on';
end $$;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
do $$ begin
  assert not (public.autotrade_state() -> 'strategies' -> 0 ->> 'enabled')::boolean, 'another member does not see that choice';
end $$;
reset role;
-- a Gold Breakout signal from the tied source
do $$ declare src uuid; sid uuid; n int; begin
  select id into src from public.ea_sources where name = 'Gold Breakout EA';
  update public.terminal_links set last_sync = now() where user_id = '22222222-2222-2222-2222-222222222222' and venue = 'mt5';
  insert into public.signals (ea_source_id, symbol, base_symbol, direction, order_type, entry, pip_size, sent_at) values (src, 'XAUUSD', 'XAUUSD', 'buy', 'market', 3600, 0.1, now()) returning id into sid;
  perform public.signal_create_receipts(sid);
  insert into _auto values ('sig', sid);
  assert public.autotrade_queue(sid) = 0, 'paused: nothing is queued';
  update public.settings set value = 'false'::jsonb where key = 'autotrade_paused';
  assert public.autotrade_queue(sid) = 1, 'unpaused: one auto order for the member';
  assert public.autotrade_queue(sid) = 0 and (select count(*) from public.terminal_commands where signal_id = sid) = 1, 'never twice for one signal';
  assert (select symbol = 'XAUUSDm' and side = 'buy' and status = 'queued' and (auto ->> 'risk')::numeric = 1 and (auto ->> 'sl')::numeric = 0.005
             and (auto ->> 'trail_dist')::numeric = 0.001 and auto ->> 'label' = 'Gold Breakout' from public.terminal_commands where signal_id = sid), 'the order carries the member''s symbol, risk and the rule';
end $$;
-- every failing condition queues nothing
do $$ declare src uuid := (select id from public.ea_sources where name = 'Gold Breakout EA'); lid uuid := (select id from public.terminal_links where user_id = '22222222-2222-2222-2222-222222222222' and venue = 'mt5');
             sid uuid; why text; begin
  foreach why in array array['trading off', 'offline', 'no channel', 'not allowed', 'opted out', 'stale signal', 'test signal', 'old ea', 'untied source'] loop
    update public.terminal_settings set trading_enabled = (why <> 'trading off') where link_id = lid;
    update public.terminal_links set last_sync = case when why = 'offline' then now() - interval '30 seconds' else now() end,
           ea_version = case when why = 'old ea' then '1.13' else '1.14' end where id = lid;
    update public.user_channels set enabled = (why <> 'no channel') where user_id = '22222222-2222-2222-2222-222222222222' and channel_key = 'gold_breakout';
    update public.user_channels set enabled = (why <> 'not allowed') where user_id = '22222222-2222-2222-2222-222222222222' and channel_key = 'autotrade';
    update public.strategy_autotrade set enabled = (why <> 'opted out') where user_id = '22222222-2222-2222-2222-222222222222';
    insert into public.signals (ea_source_id, symbol, base_symbol, direction, order_type, entry, pip_size, sent_at, is_test)
    values (case when why = 'untied source' then null else src end, 'XAUUSD', 'XAUUSD', 'sell', 'market', 3610, 0.1,
            case when why = 'stale signal' then now() - interval '2 minutes' else now() end, why = 'test signal') returning id into sid;
    perform public.signal_create_receipts(sid);
    assert public.autotrade_queue(sid) = 0, format('%s: nothing queued', why);
  end loop;
  update public.terminal_settings set trading_enabled = true where link_id = lid;
  update public.terminal_links set last_sync = now(), ea_version = '1.14' where id = lid;
  update public.user_channels set enabled = true where user_id = '22222222-2222-2222-2222-222222222222' and channel_key in ('gold_breakout', 'autotrade');
  update public.strategy_autotrade set enabled = true where user_id = '22222222-2222-2222-2222-222222222222';
end $$;
-- handed to J_Terminal 1.14 as its own record; an old EA gets a refusal instead
do $$ declare k text := (select t.k from _term t where t.who = 'sub'); sid uuid := (select id from _auto where n = 'sig'); cid uuid; r text; t bigint; src uuid; s2 uuid; begin
  select id, (auto ->> 't')::bigint into cid, t from public.terminal_commands where signal_id = sid;
  r := public.terminal_sync(k, '{"v":"1.14"}');
  assert r like '%;a|' || cid || '|XAUUSDm|buy|1.00|3600|' || t || '|0.001|0.005|0.01|0.005|0.001|Gold Breakout|%', format('the auto record: %s', r);
  assert array_length(string_to_array(split_part(substr(r, strpos(r, ';a|') + 1), ';', 1), '|'), 1) = 14, 'always 14 fields, so the EA reads each in its place';
  assert r not like '%;c|' || cid || '%', 'not also as an ordinary command';
  assert (select status from public.terminal_commands where id = cid) = 'sent', 'marked sent';
  -- filled: the member is told in pips
  r := public.terminal_sync(k, ('{"v":"1.14","res":[{"id":"' || cid || '","ok":true,"rc":10009,"msg":"Request completed","ticket":8801,"price":3601.20,"vol":0.02}]}')::jsonb);
  assert (select count(*) from public.terminal_notices where kind = 'auto' and user_id = '22222222-2222-2222-2222-222222222222') = 1, 'one notice for the result';
  assert (select title = 'Gold Breakout, auto: BUY XAUUSDm opened'
             and body = '0.02 lots at 3601.20. Stop 3583.19 (−180.1 pips), target 3637.21 (+360.1 pips). The stop trails from +180.1 pips, 36 pips behind.'
          from public.terminal_notices where kind = 'auto'), format('the opened notice: %s', (select title || ' / ' || body from public.terminal_notices where kind = 'auto'));
  -- a second signal, skipped by the EA: told why
  select id into src from public.ea_sources where name = 'Gold Breakout EA';
  insert into public.signals (ea_source_id, symbol, base_symbol, direction, order_type, entry, pip_size, sent_at) values (src, 'XAUUSD', 'XAUUSD', 'sell', 'market', 3620, 0.1, now()) returning id into s2;
  perform public.signal_create_receipts(s2);
  assert public.autotrade_queue(s2) = 1;
  select id into cid from public.terminal_commands where signal_id = s2;
  r := public.terminal_sync(k, '{"v":"1.14"}');
  r := public.terminal_sync(k, ('{"v":"1.14","res":[{"id":"' || cid || '","ok":false,"rc":0,"msg":"Account too small for 1% risk on this trade.","ticket":0,"price":0,"vol":0}]}')::jsonb);
  assert (select body from public.terminal_notices where kind = 'auto' and title = 'Gold Breakout, auto: skipped') = 'Skipped: Account too small for 1% risk on this trade.', 'the skip says why';
  assert (select count(*) from public.terminal_notices where kind = 'auto') = 2, 'exactly one notice per result';
  -- an old EA: the queued auto order is refused before anything is handed over
  insert into public.signals (ea_source_id, symbol, base_symbol, direction, order_type, entry, pip_size, sent_at) values (src, 'XAUUSD', 'XAUUSD', 'buy', 'market', 3630, 0.1, now()) returning id into s2;
  perform public.signal_create_receipts(s2);
  assert public.autotrade_queue(s2) = 1;
  select id into cid from public.terminal_commands where signal_id = s2;
  r := public.terminal_sync(k, '{"v":"1.13"}');
  assert r not like '%;a|%' and r not like '%' || cid || '%', format('an old EA never receives an auto order: %s', r);
  assert (select status = 'rejected' and message like 'Update J_Terminal to 1.14%' from public.terminal_commands where id = cid), 'it is refused with the reason';
  assert (select count(*) from public.terminal_notices where kind = 'auto') = 3, 'and the member is told';
end $$;
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare c jsonb; begin
  select x into c from jsonb_array_elements(public.terminal_state() -> 'commands') x where x ->> 'kind' = 'auto' and x ->> 'status' = 'done';
  assert c -> 'auto' ->> 'label' = 'Gold Breakout' and (c ->> 'ticket')::bigint = 8801, 'the page sees the auto trade with its strategy and ticket';
  assert public.terminal_auto_tickets() = '{"8801":{"label":"Gold Breakout","tag":"teal"}}'::jsonb, format('auto trades by ticket, opened ones only: %s', public.terminal_auto_tickets());
end $$;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
do $$ declare ok boolean := false; begin
  begin ok := public.terminal_auto_tickets() ->> '8801' is null; exception when others then ok := sqlerrm = 'no terminal access'; end;
  assert ok, 'another member never sees them';
end $$;
reset role;
rollback;
select 'ALL ASSERTIONS PASSED' as result;
