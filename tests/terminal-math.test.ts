import { test } from "node:test";
import assert from "node:assert/strict";
import { FX_PAIRS, LINK_CODE_MAX, entryProblem, fmtPips, linkCode, levelProblem, lotsForRisk, mergeTail, pipsFor, presetSymbols, moneyFor, rMultiple, snapLots, snapPrice, statusView, toBars, type Command, type SymbolInfo } from "../src/lib/terminal/math.ts";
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
