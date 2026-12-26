import { test } from "node:test";
import assert from "node:assert/strict";
import { autoLots, driftOk, levelsFromFill, minAccount, trailStop } from "../src/lib/terminal/autotrade.ts";

// XAUUSD with 100 oz per lot: a tick of 0.01 is worth 1.00 per lot
const gold = { tickSize: 0.01, tickValue: 1, volMin: 0.01, volStep: 0.01, volMax: 100, maxLot: 5 };
const rule = { sl: 0.005, tp: 0.01, trail_start: 0.005, trail_dist: 0.001, drift: 0.001 };

test("normal size: 5,000 at 1% with an 18.00 stop is 0.02 lots", () => {
  assert.deepEqual(autoLots({ ...gold, equity: 5000, riskPct: 1, price: 3600, slFrac: 0.005 }), { lots: 0.02 });
});

test("too small: 1,000 at 0.5% while the smallest lot loses 18", () => {
  assert.deepEqual(autoLots({ ...gold, equity: 1000, riskPct: 0.5, price: 3600, slFrac: 0.005 }), { skip: "Account too small for 0.5% risk on this trade." });
});

test("up to twice the risk is still traded with the smallest lot; the largest order caps it", () => {
  assert.deepEqual(autoLots({ ...gold, equity: 1000, riskPct: 1, price: 3600, slFrac: 0.005 }), { lots: 0.01 });   // 18 risked for 10: within 2x
  assert.deepEqual(autoLots({ ...gold, equity: 1_000_000, riskPct: 2, price: 3600, slFrac: 0.005, maxLot: 0.5 }), { lots: 0.5 });
  assert.deepEqual(autoLots({ ...gold, equity: 5000, riskPct: 1, price: 3600, slFrac: 0.005, maxLot: 0.005 }), { skip: "Your largest order is below the smallest lot." });
});

test("drift: within 0.1% of the signal's entry, not beyond", () => {
  assert.ok(driftOk(3600, 3603.6, 0.001));
  assert.ok(!driftOk(3600, 3603.7, 0.001));
  assert.ok(driftOk(3600, 3596.4, 0.001));
});

test("stop and target from the member's own fill", () => {
  const { sl, tp } = levelsFromFill("buy", 3601.2, rule);
  assert.equal(sl.toFixed(2), "3583.19");
  assert.equal(tp.toFixed(2), "3637.21");
});

test("trailing steps: 3601.20 -> best 3619.21 -> stop 3615.61, then only tighter", () => {
  assert.equal(trailStop("buy", 3601.2, 3619.0, 3583.19, rule), null, "not yet 0.5% ahead");
  const s1 = trailStop("buy", 3601.2, 3619.21, 3583.19, rule);
  assert.equal(s1?.toFixed(2), "3615.61");
  assert.equal(trailStop("buy", 3601.2, 3619.21, 3615.61, rule), null, "same best price: no change");
  assert.equal(trailStop("buy", 3601.2, 3625.0, 3615.61, rule)?.toFixed(2), "3621.40");
  // a sell mirrors it: 3600.00 -> best 3582.00 -> stop 3585.60
  assert.equal(trailStop("sell", 3600, 3582, 3618, rule)?.toFixed(2), "3585.60");
  assert.equal(trailStop("sell", 3600, 3583, 3585.6, rule), null, "never loosened");
});

test("smallest account at 3600 for 0.5% risk: 3,600 exactly, 1,800 still trades", () => {
  const m = minAccount(3600, 0.005, 0.01, 1, 0.01, 0.5)!;
  assert.equal(Math.round(m.exact), 3600);
  assert.equal(Math.round(m.trades), 1800);
});

test("Activity names the strategy: opened in pips, or skipped with the reason", async () => {
  const { statusView, autoLabel } = await import("../src/lib/terminal/math.ts");
  const base = { id: "a1", kind: "auto" as const, symbol: "XAUUSDm", side: "buy" as const, order_type: "market" as const, volume: 0, price: 3600, sl: null, tp: null, ticket: null,
    created_at: "2026-12-26T10:00:00Z", expires_at: "2026-12-26T10:00:20Z", sent_at: null, done_at: null, retcode: null, message: null, fill_price: null, fill_volume: null,
    auto: { label: "Gold Breakout", risk: 1, sl: 0.005, tp: 0.01, trail_start: 0.005, trail_dist: 0.001 } };
  assert.equal(autoLabel(base), "Gold Breakout, auto");
  assert.equal(autoLabel({ ...base, kind: "market" }), null);
  const opened = statusView({ ...base, status: "done", ticket: 8801, fill_price: 3601.2, fill_volume: 0.02 }, 2, "MT5", 0.1);
  assert.equal(opened.label, "Opened");
  assert.equal(opened.detail, "Gold Breakout, auto: Buy XAUUSDm 0.02 at 3601.20, ticket #8801. Stop 180.1 pips away, trailing from +180.1 pips, 36 behind");
  const skipped = statusView({ ...base, status: "rejected", message: "Account too small for 0.5% risk on this trade." }, 2);
  assert.deepEqual([skipped.label, skipped.tone, skipped.detail], ["Skipped", "bad", "Gold Breakout, auto: Buy XAUUSDm. Account too small for 0.5% risk on this trade."]);
  assert.equal(statusView({ ...base, status: "queued" }).label, "Waiting for MT5");
});
