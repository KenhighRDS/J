import { test } from "node:test";
import assert from "node:assert/strict";
import { readHit, readPanelMsg } from "../src/lib/terminal/panels.ts";

const hit = { symbol: "XAUUSD", tf: "H1", closedBars: 300, pattern: { kind: "rectangle", points: [{ i: 1, t: 100, p: 2400 }, { i: 9, t: 900, p: 2410 }], lines: [] } };
const trade = { deal: 7, symbol: "EURUSD", side: "buy", closed_at: 1700000000, opened_at: 1699990000 };

test("windows: presence messages pass, with nothing extra carried along", () => {
  assert.deepEqual(readPanelMsg({ t: "ping", extra: 1 }), { t: "ping" });
  assert.deepEqual(readPanelMsg({ t: "here" }), { t: "here" });
  assert.deepEqual(readPanelMsg({ t: "bye" }), { t: "bye" });
});

test("windows: a pick, a found shape, a closed trade and the marks switch pass when complete", () => {
  assert.deepEqual(readPanelMsg({ t: "pick", symbol: "US30" }), { t: "pick", symbol: "US30" });
  assert.deepEqual(readPanelMsg({ t: "hit", hit }), { t: "hit", hit });
  assert.deepEqual(readPanelMsg({ t: "trade", trade }), { t: "trade", trade });
  assert.deepEqual(readPanelMsg({ t: "marks", on: false }), { t: "marks", on: false });
});

test("windows: opening a panel can carry a price for a new alert, and a broken price is left out", () => {
  assert.deepEqual(readPanelMsg({ t: "tab", tab: "alerts", seed: { symbol: "XAUUSD", price: 2400.5, n: 9 } }), { t: "tab", tab: "alerts", seed: { symbol: "XAUUSD", price: 2400.5 } });
  assert.deepEqual(readPanelMsg({ t: "tab", tab: "settings", seed: { symbol: "XAUUSD", price: "x" } }), { t: "tab", tab: "settings" });
});

test("windows: anything else is ignored", () => {
  for (const bad of [null, undefined, 3, "ping", [], {}, { t: "open" }, { t: "pick" }, { t: "pick", symbol: "" }, { t: "marks", on: "yes" }, { t: "tab" },
    { t: "hit", hit: { ...hit, pattern: { kind: "rectangle", points: [{ t: "a", p: 1 }], lines: [] } } }, { t: "hit", hit: { symbol: "XAUUSD", tf: "H1" } }, { t: "hit", hit: { ...hit, tf: 5 } },
    { t: "trade", trade: { symbol: "EURUSD", deal: "7", closed_at: 1 } }, { t: "trade", trade: { ...trade, closed_at: NaN } }]) {
    assert.equal(readPanelMsg(bad), null, JSON.stringify(bad));
  }
});

test("windows: a found shape survives the trip through a new window's address, and a damaged one is dropped", () => {
  const full = { ...hit, pattern: { ...hit.pattern, lines: [{ from: { i: 1, t: 100, p: 2400 }, to: { i: 9, t: 900, p: 2401 }, role: "support" }] } };
  const q = new URLSearchParams({ hit: JSON.stringify(full) }).toString();
  assert.deepEqual(readHit(JSON.parse(new URLSearchParams(q).get("hit") ?? "null")), full);
  assert.equal(readHit(null), null);
  assert.equal(readHit({ ...full, pattern: { ...full.pattern, lines: [{ from: { t: 100, p: 2400 }, to: null }] } }), null);
  assert.equal(readHit({ ...full, pattern: { ...full.pattern, points: [{ t: 100 }] } }), null);
});
