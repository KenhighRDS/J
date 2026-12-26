import { test } from "node:test";
import assert from "node:assert/strict";
import { barTimeOf, closeReason, closedPips, closedMove, findSymbols, fmtMove, moveFor, positionFigures, symbolGroups, type MarketList, fmtBrokerTime, focusRange, historyTotals, indexOfTime, timeOfIndex, versionAtLeast, type ClosedTrade } from "../src/lib/terminal/math.ts";
import { FOCUS, FX_PAIRS, LINK_CODE_MAX, entryProblem, focusSymbols, fmtPips, linkCode, levelProblem, lotsForRisk, mergeTail, pipsFor, presetSymbols, moneyFor, rMultiple, snapLots, snapPrice, statusView, toBars, type Command, type SymbolInfo } from "../src/lib/terminal/math.ts";
import { accessLine, hasForex, homeFor } from "../src/lib/channels.ts";

const xau: SymbolInfo = { s: "XAUUSD", digits: 2, point: 0.01, tick_size: 0.01, tick_value: 1, contract: 100, vol_min: 0.01, vol_max: 100, vol_step: 0.01, stops: 0, bid: 2400.0, ask: 2400.3, qt: 1, live: true };
const cmd = (p: Partial<Command>): Command => ({ id: "c1", kind: "market", symbol: "XAUUSD", side: "buy", order_type: "market", volume: 0.1, price: null, sl: null, tp: null, ticket: null,
  status: "queued", created_at: "2026-12-14T10:00:00.000Z", expires_at: "2026-12-14T10:00:08.000Z", sent_at: null, done_at: null, retcode: null, message: null, fill_price: null, fill_volume: null, ...p });

test("connection code: built with the short key so MT5 does not cut it", () => {
  const url = "https://abcdefghijklmnopqrst.supabase.co", key = `jx_${"a".repeat(48)}`, long = `eyJ${"x".repeat(205)}`, short = `sb_publishable_${"y".repeat(31)}`;
  assert.equal(linkCode(url, [short, long], key), `${url}|${short}|${key}`);
  assert.equal(linkCode(url, [long, short], key), `${url}|${short}|${key}`);            // whatever the order, the short one
  assert.equal(linkCode(url, ["", long], key), `${url}|${long}|${key}`);                // no short key configured: the long one, and the page warns
  assert.ok(linkCode(url, [short, long], key).length <= LINK_CODE_MAX);
  assert.ok(linkCode(url, ["", long], key).length > LINK_CODE_MAX);                     // 301 characters: this is the code MT5 cut
});

test("pips: a distance in the symbol's own pip, signed, to one decimal", () => {
  assert.equal(pipsFor(xau, 2.5), 25);                                   // gold: one pip is 0.10
  assert.equal(pipsFor(xau, -1.23), -12.3);
  assert.equal(pipsFor({ s: "EURUSD", digits: 5 }, 0.00123), 12.3);      // five digits: one pip is ten points
  assert.equal(pipsFor({ s: "EURUSD.m", digits: 4 }, -0.0020), -20);
  assert.equal(pipsFor({ s: "USDJPY", digits: 3 }, 0.456), 45.6);        // yen pairs: one pip is 0.01
  assert.equal(pipsFor({ s: "GER40", digits: 1 }, 35.5), 35.5);          // an index: one pip is one point
  assert.equal(pipsFor(undefined, 1), null);                             // MT5 has not sent the symbol: say nothing
  assert.equal(pipsFor(xau, null), null);
  assert.equal(fmtPips(25), "+25.0 pips");
  assert.equal(fmtPips(-12.3), "-12.3 pips");
  assert.equal(fmtPips(0), "0.0 pips");
  assert.equal(fmtPips(null), "");
});

test("money at risk: distance in ticks times tick value times lots", () => {
  assert.equal(moneyFor(xau, 10, 0.1), 100);                 // 10.00 = 1000 ticks x 1.00 x 0.1 lot
  assert.equal(moneyFor(xau, -10, 0.1), 100);                // a distance has no sign
  assert.equal(moneyFor({ tick_size: 0.001, tick_value: 0.65 }, 0.4, 0.5), 130);   // USDJPY: 400 ticks x 0.65 x 0.5
  assert.equal(moneyFor(undefined, 10, 0.1), null);          // no specs from MT5 yet: say nothing rather than guess
  assert.equal(moneyFor({ tick_size: 0, tick_value: 1 }, 10, 0.1), null);
});

test("reward to risk needs a stop that is a loss and a target that is a gain", () => {
  assert.equal(rMultiple("buy", 2400, 2390, 2420), 2);
  assert.equal(rMultiple("sell", 2400, 2410, 2385), 1.5);
  assert.equal(rMultiple("buy", 2400, null, 2420), null);
  assert.equal(rMultiple("buy", 2400, 2405, 2420), null);    // stop above a buy's entry is not a risk figure
});

test("lots stay on the broker's grid and under the member's limit", () => {
  assert.equal(snapLots(0.1 + 0.2, xau), 0.3);               // no 0.30000000000000004
  assert.equal(snapLots(0.105, xau), 0.11);
  assert.equal(snapLots(0, xau), 0.01);
  assert.equal(snapLots(5, xau, 0.5), 0.5);
  assert.equal(snapLots(0.37, { vol_min: 0.1, vol_max: 50, vol_step: 0.1 }), 0.4);
  assert.equal(snapLots(Number.NaN, xau), 0.01);
  assert.equal(snapPrice(2400.123, xau), 2400.12);
  assert.equal(snapPrice(155.2504, { tick_size: 0.001, digits: 3 }), 155.25);
});

test("an order that cannot be sent says why, the same reasons the server gives", () => {
  const base = { side: "buy" as const, type: "market" as const, lots: 0.1, price: null, sl: null, tp: null, sym: xau, maxLot: 0.5 };
  assert.equal(entryProblem(base), null);
  assert.match(entryProblem({ ...base, sym: undefined })!, /Waiting for MT5/);
  assert.match(entryProblem({ ...base, sym: { ...xau, live: false } })!, /No live price/);
  assert.match(entryProblem({ ...base, lots: 0.6 })!, /limit of 0.5/);
  assert.match(entryProblem({ ...base, sl: 2401 })!, /stop must be below/);
  assert.match(entryProblem({ ...base, side: "sell", tp: 2401 })!, /target must be below/);
  assert.match(entryProblem({ ...base, type: "limit", price: 2405 })!, /buy limit waits below/);
  assert.match(entryProblem({ ...base, type: "stop", price: 2395 })!, /buy stop waits above/);
  assert.equal(entryProblem({ ...base, type: "limit", price: 2390, sl: 2380, tp: 2410 }), null);
  assert.match(entryProblem({ ...base, type: "limit", price: 2390, sl: 2395 })!, /stop must be below/);   // judged against the order price, not the market
});

test("the status strip: waiting, at MT5, then the answer in words", () => {
  assert.deepEqual([statusView(cmd({})).step, statusView(cmd({})).label], [0, "Waiting for MT5"]);
  assert.deepEqual([statusView(cmd({ status: "sent" })).step, statusView(cmd({ status: "sent" })).label], [1, "Sent to MT5"]);
  const filled = statusView(cmd({ status: "done", done_at: "2026-12-14T10:00:00.900Z", fill_price: 2400.42, ticket: 555 }), 2);
  assert.deepEqual([filled.tone, filled.label, filled.detail], ["ok", "Filled", "Buy 0.1 XAUUSD at 2400.42, ticket #555 in 0.9 s"]);
  const rej = statusView(cmd({ status: "rejected", message: "Invalid stops" }));
  assert.deepEqual([rej.tone, rej.label, rej.detail], ["bad", "Rejected", "Invalid stops"]);
  assert.equal(statusView(cmd({ status: "expired", message: "No answer from MT5. Check your positions before trying again." })).label, "No result");   // never called a failure or a fill
  assert.equal(statusView(cmd({ kind: "close", ticket: 555, status: "done", fill_volume: 0.05, fill_price: 2401 }), 2).detail, "#555 0.05 lots at 2401.00");
  assert.equal(statusView(cmd({ kind: "modify", ticket: 555, sl: 2395, status: "done" }), 2).detail, "#555 stop 2395.00");
});

test("the live bars replace the last candle and add a new one, and never rewrite history", () => {
  const loaded = toBars([[100, 1, 2, 0.5, 1.5, 10], [200, 1.5, 2.5, 1, 2, 10]]);
  assert.deepEqual(mergeTail(loaded, toBars([[200, 1.5, 3, 1, 2.8, 12]])).map((b) => [b.t, b.h, b.c]), [[100, 2, 1.5], [200, 3, 2.8]]);
  assert.deepEqual(mergeTail(loaded, toBars([[200, 1.5, 3, 1, 2.8, 12], [300, 2.8, 2.9, 2.7, 2.75, 3]])).map((b) => b.t), [100, 200, 300]);
  assert.equal(mergeTail(loaded, []), loaded);
  assert.deepEqual(mergeTail(loaded, toBars([[50, 9, 9, 9, 9, 1]])).map((b) => b.t), [100, 200]);   // older than anything loaded: ignored
  assert.equal(loaded.length, 2);                            // the loaded array itself is untouched
});

test("access that runs out: what the admin reads, and the terminal in the menu rules", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");
  assert.match(accessLine(true, "2027-01-14T12:00:00Z", false, now)!, /^Until 14 Jan 2027, 31 days left$/);
  assert.match(accessLine(true, "2026-12-15T06:00:00Z", false, now)!, /last day$/);
  assert.match(accessLine(false, "2026-12-01T12:00:00Z", true, now)!, /^Ran out on 1 Dec 2026$/);
  assert.equal(accessLine(false, null, false, now), null);   // switched off
  assert.equal(accessLine(true, null, false, now), null);    // never ends (admins)
  assert.equal(hasForex(["terminal"]), false);               // the terminal is not a signal
  assert.equal(hasForex(["kntrade", "terminal", "crypto"]), false);
  assert.equal(homeFor(["terminal"], true), "/terminal");
  assert.equal(homeFor(["terminal"], false), "/settings");   // the Android app has no terminal
  assert.equal(homeFor(["wann", "terminal"], true), "/wann");
});

test("a stop or target on the wrong side of the price is caught before it is sent", () => {
  assert.equal(levelProblem("buy", 2400, 2390, 2420), null);
  assert.match(levelProblem("buy", 2400, 2400, null)!, /stop must be below/);
  assert.match(levelProblem("buy", 2400, null, 2399)!, /target must be above/);
  assert.equal(levelProblem("sell", 2400, 2410, 2380), null);
  assert.match(levelProblem("sell", 2400, 2399, null)!, /stop must be above/);
  assert.match(levelProblem("sell", 2400, null, 2400)!, /target must be below/);
  assert.equal(levelProblem("buy", 2400, 2395, null), null);      // a stop above the entry is fine once price has moved on
  assert.equal(levelProblem("buy", null, 2500, 10), null);        // price unknown: MT5 decides
  assert.equal(levelProblem("buy", 2400, null, null), null);      // taking a stop off is always allowed
});

test("risk in percent gives the lot size, rounded down so the risk is never above what was asked", () => {
  // XAUUSD: 1.00 of price = 100 per lot. A 10.00 stop is 1000 per lot. 1% of 10,000 = 100 -> 0.10 lots.
  assert.deepEqual(lotsForRisk({ balance: 10_000, pct: 1, entry: 2400, sl: 2390, sym: xau }), { lots: 0.1, risk: 100, why: null });
  // 12.50 stop = 1250 per lot -> 0.08 exactly; 13.00 stop = 1300 per lot -> 0.0769 -> 0.07 (down), risking 91
  assert.equal(lotsForRisk({ balance: 10_000, pct: 1, entry: 2400, sl: 2387.5, sym: xau }).lots, 0.08);
  assert.deepEqual(lotsForRisk({ balance: 10_000, pct: 1, entry: 2400, sl: 2387, sym: xau }), { lots: 0.07, risk: 91, why: null });
  assert.equal(lotsForRisk({ balance: 10_000, pct: 1, entry: 2400, sl: 2413, sym: xau }).lots, 0.07);                 // a sell: the distance has no sign
  assert.match(lotsForRisk({ balance: 10_000, pct: 1, entry: 2400, sl: null, sym: xau }).why!, /Set a stop/);
  assert.match(lotsForRisk({ balance: 200, pct: 0.5, entry: 2400, sl: 2380, sym: xau }).why!, /smallest lot \(0\.01\) already risks 10\.00% of the balance/);
  assert.match(lotsForRisk({ balance: 10_000, pct: 2, entry: 2400, sl: 2390, sym: xau, maxLot: 0.1 }).why!, /needs 0\.2 lots, above your limit of 0\.1/);
  assert.match(lotsForRisk({ balance: null, pct: 1, entry: 2400, sl: 2390, sym: xau }).why!, /balance/);
  assert.match(lotsForRisk({ balance: 10_000, pct: 25, entry: 2400, sl: 2390, sym: xau }).why!, /10%/);
  assert.match(lotsForRisk({ balance: 10_000, pct: 1, entry: 2400, sl: 2400, sym: xau }).why!, /at the entry/);
});

test("the FX, gold and oil preset follows the broker's own names", () => {
  assert.equal(FX_PAIRS.length, 28);
  assert.deepEqual(FX_PAIRS.slice(0, 7).sort(), ["AUDUSD", "EURUSD", "GBPUSD", "NZDUSD", "USDCAD", "USDCHF", "USDJPY"]);
  const plain = presetSymbols(["EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "XTIUSD", "US30", "BTCUSD", "EURUSDX"]);
  assert.deepEqual(plain, ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "XTIUSD"]);
  // two families on one server: the ending most pairs share wins, and each instrument is listed once
  const twins = presetSymbols(["EURUSD", "EURUSD.s", "GBPUSD.s", "USDJPY.s", "AUDCAD.s", "XAUUSD.s", "XAUUSD", "USOIL.s", "UKOIL", "NAS100.s"]);
  assert.deepEqual(twins, ["EURUSD.s", "GBPUSD.s", "USDJPY.s", "AUDCAD.s", "XAUUSD.s", "USOIL.s", "UKOIL"]);
  assert.deepEqual(presetSymbols(["EURUSDm", "XAUUSDm", "GOLD", "BRENT", "EURUSDmicro"]), ["EURUSDm", "XAUUSDm", "BRENT"]);
  assert.deepEqual(presetSymbols(["US500", "DE40"]), []);
});

// ---- trade history: pips only ----
{
  const trade = (o: Partial<ClosedTrade>): ClosedTrade => ({ deal: 1, position_id: 1, symbol: "EURUSD", side: "buy", volume: 0.1, price_open: 1.1, price_close: 1.1, opened_at: 1000, closed_at: 2000, closed_msc: 2000000,
    sl: null, tp: null, reason: null, magic: 0, comment: null, digits: 5, ...o });

  test("a closed trade's result is the distance from open to close in pips, signed by its side", () => {
    assert.equal(closedPips(trade({ price_open: 1.1, price_close: 1.1025 })), 25);
    assert.equal(closedPips(trade({ side: "sell", price_open: 1.1, price_close: 1.1025 })), -25);
    assert.equal(closedPips(trade({ symbol: "XAUUSD", digits: 2, price_open: 2400, price_close: 2412.5 })), 125);
    assert.equal(closedPips(trade({ symbol: "USDJPY.s", digits: 3, side: "sell", price_open: 155.2, price_close: 154.9 })), 30);
    assert.equal(closedPips(trade({ digits: null, price_open: 1.1, price_close: 1.0990 })), -10, "no digits on record: a five-digit quote is assumed");
  });

  test("the totals count wins and losses in pips and leave a flat trade out of both", () => {
    const list = [trade({ price_close: 1.102 }), trade({ price_close: 1.0985 }), trade({ price_close: 1.1 }), trade({ side: "sell", price_close: 1.097 })];
    assert.deepEqual(historyTotals(list), { trades: 4, wins: 2, losses: 1, pips: 35 });
    assert.deepEqual(historyTotals([]), { trades: 0, wins: 0, losses: 0, pips: 0 });
  });

  test("how a trade closed is said in plain words, and a close sent from J is told apart from another EA's", () => {
    assert.equal(closeReason({ reason: "sl", magic: 0 }), "Stop hit");
    assert.equal(closeReason({ reason: "tp", magic: 0 }), "Target hit");
    assert.equal(closeReason({ reason: "expert", magic: 770077 }), "Closed from J");
    assert.equal(closeReason({ reason: "expert", magic: 20251 }), "Closed by an EA");
    assert.equal(closeReason({ reason: "manual", magic: 0 }), "Closed in MT5");
    assert.equal(closeReason({ reason: null, magic: null }), "Closed");
  });

  test("EA versions compare as numbers, part by part", () => {
    assert.equal(versionAtLeast("1.12", "1.12"), true);
    assert.equal(versionAtLeast("1.11", "1.12"), false);
    assert.equal(versionAtLeast("1.9", "1.12"), false, "1.9 is older than 1.12");
    assert.equal(versionAtLeast("2.0", "1.12"), true);
    assert.equal(versionAtLeast("1.12.1", "1.12"), true);
    assert.equal(versionAtLeast(null, "1.12"), false);
    assert.equal(versionAtLeast("beta", "1.12"), false);
  });

  test("a broker time is shown as the broker's clock reads, whatever the reader's time zone", () => {
    assert.equal(fmtBrokerTime(Date.UTC(2026, 11, 14, 16, 49, 38) / 1000), "14 Dec 16:49");
    assert.equal(fmtBrokerTime(Date.UTC(2026, 0, 5, 3, 7) / 1000), "5 Jan 03:07");
    assert.equal(fmtBrokerTime(null), ""); assert.equal(fmtBrokerTime(0), "");
  });
}

// ---- where a moment sits among the candles ----
{
  // hourly bars with a weekend gap after the third
  const bars = [0, 3600, 7200, 180000, 183600].map((t) => ({ t, o: 1, h: 1, l: 1, c: 1, v: 1 }));

  test("a time maps to a bar index and back, across a gap and past both ends", () => {
    assert.equal(indexOfTime(bars, 3600), 1);
    assert.equal(indexOfTime(bars, 5400), 1.5);
    assert.equal(indexOfTime(bars, 93600), 2.5, "halfway through the weekend is halfway between the two bars around it");
    assert.equal(indexOfTime(bars, -3600), -1);
    assert.equal(indexOfTime(bars, 187200), 5);
    for (const i of [-2, 0, 0.25, 2.5, 4, 6.5]) assert.ok(Math.abs(indexOfTime(bars, timeOfIndex(bars, i)) - i) < 1e-9, `index ${i} survives the round trip`);
  });

  test("a moment belongs to the bar it falls in; before the first bar it belongs to none", () => {
    assert.equal(barTimeOf(bars, 3600), 3600);
    assert.equal(barTimeOf(bars, 7199), 3600);
    assert.equal(barTimeOf(bars, 100000), 7200, "a moment in the gap belongs to the last bar before it");
    assert.equal(barTimeOf(bars, 999999), 183600, "a moment after the last bar belongs to it");
    assert.equal(barTimeOf(bars, -1), null);
    assert.equal(barTimeOf(bars, null), null);
    assert.equal(barTimeOf([], 5), null);
  });

  test("a stretch to show gets room around it, and keeps the newest bar in sight when it ends near it", () => {
    const many = Array.from({ length: 600 }, (_, i) => ({ t: i * 3600, o: 1, h: 1, l: 1, c: 1, v: 1 }));
    const old = focusRange(many, 100 * 3600, 150 * 3600)!;
    assert.ok(old.from < 100 && old.from >= 70 && old.to > 150 && old.to <= 180, `an old stretch is framed on its own: ${JSON.stringify(old)}`);
    const recent = focusRange(many, 500 * 3600, 580 * 3600)!;
    assert.ok(recent.from < 500 && recent.to === 607, `a recent one runs on to the newest bar: ${JSON.stringify(recent)}`);
    const tiny = focusRange(many, 300 * 3600, 300 * 3600)!;
    assert.ok(tiny.to - tiny.from >= 20, "a single moment still gets a readable stretch of bars");
    assert.equal(focusRange(many, -9000, -5000), null, "before the first bar: nothing to show");
    assert.equal(focusRange([], 1, 2), null);
  });
}

test("symbol picker: MT5's folders group the broker's list, and search finds names first", () => {
  const list: MarketList = { names: ["EURUSD", "BTCUSD", "ETHUSD", "AAPL", "XBTEUR"], folders: ["Forex/Majors", "Crypto", "Crypto", "Stocks/US", ""] };
  assert.deepEqual(symbolGroups(list), [{ name: "Crypto", count: 2 }, { name: "Forex", count: 1 }, { name: "Stocks", count: 1 }]);
  assert.deepEqual(findSymbols(list, "", "Crypto").map((x) => x.s), ["BTCUSD", "ETHUSD"]);
  assert.deepEqual(findSymbols(list, "crypto", "").map((x) => x.s), ["BTCUSD", "ETHUSD"], "a folder name finds its symbols");
  assert.deepEqual(findSymbols(list, "eur", "").map((x) => x.s), ["EURUSD", "XBTEUR"], "names that start with the search come first");
  assert.deepEqual(symbolGroups({ names: ["EURUSD"], folders: [] }), [], "an older EA sends no folders: no groups");
});

test("position box: target, stop and result in pips, and reward over risk", () => {
  const long = positionFigures("buy", 1.1, 1.098, 1.105, 1.1012, 0.0001);
  assert.deepEqual(long, { target: 50, stop: 20, result: 12, ratio: long.ratio });
  assert.ok(Math.abs((long.ratio ?? 0) - 2.5) < 1e-9);
  const short = positionFigures("sell", 2400, 2410, 2380, 2404, 0.1);
  assert.equal(short.target, 200); assert.equal(short.stop, 100); assert.equal(short.result, -40); assert.ok(Math.abs((short.ratio ?? 0) - 2) < 1e-9);
  const locked = positionFigures("buy", 1.1, 1.101, null, null, 0.0001);
  assert.deepEqual(locked, { target: null, stop: -10, result: null, ratio: null }, "a stop moved into profit is no risk: no ratio");
});

test("Bybit shows moves in percent of the price, never pips or money", () => {
  assert.equal(moveFor("pct", undefined, 60000, 1104), 1.84);
  assert.equal(fmtMove("pct", -0.5), "-0.50%");
  assert.equal(fmtMove("pips", 12), "+12.0 pips", "MT5 keeps pips");
  const f = positionFigures("sell", 3000, 3060, 2880, 2970, 0, "pct");
  assert.deepEqual([f.target, f.stop, f.result], [4, 2, 1]);
  const t = { side: "buy", price_open: 100, price_close: 103, symbol: "SOLUSDT", digits: 3 } as unknown as ClosedTrade;
  assert.equal(closedMove("pct", t), 3);
  assert.equal(historyTotals([t, t], "pct").pips, 6);
});

test("a Bybit close is named for Bybit", () => {
  assert.equal(closeReason({ reason: "stopout", magic: 0 }, undefined, "pct"), "Liquidated");
  assert.equal(closeReason({ reason: "manual", magic: 0 }, undefined, "pct"), "Closed on Bybit");
  assert.equal(closeReason({ reason: "manual", magic: 0 }), "Closed in MT5");
});

test("the focus list finds the six markets under each broker's names", () => {
  assert.equal(FOCUS.length, 6);
  assert.deepEqual(focusSymbols(["EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "US500", "NAS100", "US30", "GER40", "BTCUSD", "XAGUSD"]),
    ["XAUUSD", "EURUSD", "USDJPY", "NAS100", "US30", "GER40"], "plain names, in the list's order; US500, GBPUSD, silver and BTC stay off");
  assert.deepEqual(focusSymbols(["EURUSDm", "USDJPYm", "GBPUSDm", "XAUUSDm", "USTECm", "US30m", "DE40m"]),
    ["XAUUSDm", "EURUSDm", "USDJPYm", "USTECm", "US30m", "DE40m"], "a broker's ending and its own index names");
  assert.deepEqual(focusSymbols(["EURUSD.s", "USDJPY.s", "GOLD", "US100.cash", "US30.cash", "GER40.cash"]),
    ["GOLD", "EURUSD.s", "USDJPY.s", "US100.cash", "US30.cash", "GER40.cash"], "GOLD, and indices with their own ending");
  assert.deepEqual(focusSymbols(["EURUSD", "EURUSD.pro", "USDJPY", "XAUUSD"]), ["XAUUSD", "EURUSD", "USDJPY"], "one of each, what the broker lacks is left out");
  assert.deepEqual(focusSymbols(["BTCUSDT", "ETHUSDT"]), [], "a Bybit list has none of them");
});

// ---- a pattern found on a larger timeframe, placed on smaller candles ----
import { candlesToReach, placePattern, TF_SECONDS } from "../src/lib/terminal/math.ts";

const H4 = TF_SECONDS.H4, M15 = TF_SECONDS.M15;
/** 16 M15 candles per H4 candle; in H4 candle k the highest high sits in its candle `top(k)` and the lowest low in `bottom(k)` */
const m15 = (h4Count: number, top: (k: number) => number, bottom: (k: number) => number) =>
  Array.from({ length: h4Count * 16 }, (_, j) => {
    const k = Math.floor(j / 16), r = j % 16;
    return { t: k * H4 + r * M15, o: 100, h: r === top(k) ? 110 : 101, l: r === bottom(k) ? 90 : 99, c: 100, v: 1 };
  });

test("placePattern: on its own timeframe the points and lines stay where they were found", () => {
  const bars = Array.from({ length: 10 }, (_, i) => ({ t: i * H4, o: 1, h: 2, l: 0, c: 1, v: 1 }));
  const pattern = { points: [{ i: 2, t: 2 * H4, p: 2 }, { i: 4, t: 4 * H4, p: 0 }, { i: 6, t: 6 * H4, p: 2 }], lines: [{ from: { i: 2, t: 2 * H4, p: 2 }, to: { i: 6, t: 6 * H4, p: 2.4 }, role: "resistance" as const }] };
  const out = placePattern(pattern, bars, H4, H4)!;
  assert.deepEqual(out.points.map((p) => [p.t / H4, p.high]), [[2, true], [4, false], [6, true]]);
  const l = out.lines[0];
  assert.deepEqual([l.from, l.to, l.end!.t], [{ t: 2 * H4, p: 2 }, { t: 6 * H4, p: 2.4 }, 9 * H4]);
  assert.ok(Math.abs(l.end!.p - 2.7) < 1e-9, "0.1 per candle for 3 more candles");
});

test("placePattern: on M15 each swing sits on the candle that made it, and lines run on along the segment drawn", () => {
  const bars = m15(10, (k) => (k * 3) % 16, (k) => (k * 5 + 2) % 16);
  const pattern = { points: [{ i: 2, t: 2 * H4, p: 110 }, { i: 4, t: 4 * H4, p: 90 }, { i: 6, t: 6 * H4, p: 110 }], lines: [{ from: { i: 4, t: 4 * H4, p: 90 }, to: { i: 6, t: 6 * H4, p: 94 }, role: "neckline" as const }] };
  const out = placePattern(pattern, bars, H4, M15)!;
  assert.deepEqual(out.points.map((p) => p.t), [2 * H4 + 6 * M15, 4 * H4 + 6 * M15, 6 * H4 + 2 * M15]);
  assert.deepEqual(out.points.map((p) => p.p), [110, 90, 110], "prices as found");
  const l = out.lines[0], last = bars[bars.length - 1];
  assert.equal(l.from.t, 4 * H4 + 6 * M15);   // the trough's own M15 candle (a line end that is a low follows the low)
  assert.equal(l.end!.t, last.t);
  // the extension continues the segment between the two M15 candles, so the line does not bend at its second point
  const ia = bars.findIndex((b) => b.t === l.from.t), ib = bars.findIndex((b) => b.t === l.to.t);
  assert.ok(Math.abs(l.end!.p - (94 + (4 / (ib - ia)) * (bars.length - 1 - ib))) < 1e-9);
});

test("placePattern: what lies before the first candle is left out; a line from there starts at the first candle", () => {
  const bars = m15(10, () => 0, () => 8).slice(16 * 5);   // only the last 5 H4 candles' worth
  const pattern = { points: [{ i: 2, t: 2 * H4, p: 110 }, { i: 6, t: 6 * H4, p: 110 }], lines: [{ from: { i: 2, t: 2 * H4, p: 110 }, to: { i: 6, t: 6 * H4, p: 106 }, role: "resistance" as const }] };
  const out = placePattern(pattern, bars, H4, M15)!;
  assert.deepEqual(out.points.map((p) => p.n), [1]);
  const l = out.lines[0];
  assert.equal(l.from.t, bars[0].t);
  const ib = bars.findIndex((b) => b.t === l.to.t);
  assert.ok(Math.abs(l.from.p - (106 + (1 / 16) * ib)) < 1e-9, "the line runs back on the same slope");
});

test("placePattern: never on a larger timeframe, nor without candles", () => {
  const bars = m15(2, () => 0, () => 1);
  assert.equal(placePattern({ points: [], lines: [] }, bars, M15, H4), null);
  assert.equal(placePattern({ points: [{ i: 0, t: 0, p: 1 }], lines: [] }, [], H4, M15), null);
});

test("candlesToReach: enough candles to reach back, in steps of 300, from 600 to 1,500", () => {
  assert.equal(candlesToReach(0, 100 * M15, M15), 600);
  assert.equal(candlesToReach(0, 400 * M15, M15), 900);   // 400 * 1.6 + 60 = 700, up to 900
  assert.equal(candlesToReach(0, 5000 * M15, M15), 1500);
  assert.equal(candlesToReach(10, 5, M15), 600);
});

test("placePattern: a stored side wins over the guess from neighbours", () => {
  const bars = m15(4, () => 3, () => 9);
  // two lows in a row (a rectangle's touches do not alternate): the second is lower than nothing, yet still a low
  const pattern = { points: [{ i: 1, t: 1 * H4, p: 90, high: false }, { i: 2, t: 2 * H4, p: 90.5, high: false }], lines: [] };
  const out = placePattern(pattern, bars, H4, M15)!;
  assert.deepEqual(out.points.map((p) => [p.high, (p.t % H4) / M15]), [[false, 9], [false, 9]]);
});

test("placePattern: a triangle's two sides stop where they meet instead of crossing", () => {
  const bars = Array.from({ length: 40 }, (_, i) => ({ t: i * H4, o: 1, h: 2, l: 0, c: 1, v: 1 }));
  const pattern = { points: [], lines: [
    { from: { i: 0, t: 0, p: 10 }, to: { i: 10, t: 10 * H4, p: 10 }, role: "resistance" as const },
    { from: { i: 0, t: 0, p: 0 }, to: { i: 10, t: 10 * H4, p: 5 }, role: "support" as const },
  ] };
  const out = placePattern(pattern, bars, H4, H4)!;
  // the support rises 0.5 a bar and meets 10 at bar 20
  assert.deepEqual(out.lines.map((l) => l.end!.t / H4), [20, 20]);
  assert.ok(Math.abs(out.lines[1].end!.p - 10) < 1e-9);
});

test("placePattern: the breakout candle, on its own timeframe and on smaller candles", () => {
  const h4 = Array.from({ length: 10 }, (_, i) => ({ t: i * H4, o: 1, h: 2, l: 0, c: 1, v: 1 }));
  const shape = { points: [{ i: 2, t: 2 * H4, p: 2, high: true }], lines: [], confirmedT: 6 * H4, breakout: "down" as const };
  assert.deepEqual(placePattern(shape, h4, H4, H4)!.breakout, { t: 6 * H4, up: false });
  // on M15 the arrow goes on the last M15 candle of that H4 candle: its close is the one that broke out
  assert.deepEqual(placePattern(shape, m15(10, () => 0, () => 1), H4, M15)!.breakout, { t: 6 * H4 + 15 * M15, up: false });
  assert.equal(placePattern({ ...shape, confirmedT: undefined }, h4, H4, H4)!.breakout, null);
});

test("placePattern: a double top carried to M15 keeps its tops on highs and its valley on a low", () => {
  const bars = m15(4, () => 3, () => 9);
  const pattern = { points: [{ i: 0, t: 0, p: 110, high: true }, { i: 1, t: H4, p: 100, high: false }, { i: 2, t: 2 * H4, p: 110.2, high: true }],
    lines: [{ from: { i: 0, t: 0, p: 100 }, to: { i: 2, t: 2 * H4, p: 100 }, role: "neckline" as const }] };
  const out = placePattern(pattern, bars, H4, M15)!;
  assert.deepEqual(out.points.map((p) => [p.n, p.high, (p.t % H4) / M15]), [[0, true, 3], [1, false, 9], [2, true, 3]]);
  assert.ok(out.lines[0].end && Math.abs(out.lines[0].end.p - 100) < 1e-9, "the valley line stays flat");
});
