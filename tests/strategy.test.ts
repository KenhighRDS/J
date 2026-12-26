import { test } from "node:test";
import assert from "node:assert/strict";
import { groupOf, resultsByStrategy, strategyOf, trailNote } from "../src/lib/strategy.ts";

const sig = (o: Record<string, unknown>) => ({ channel_key: null, strategy: null, base_symbol: "XAUUSD", status: "closed", result_pips: 0, is_test: false, ...o }) as never;

test("strategy of a signal: named strategies get their tag, symbol-only signals none", () => {
  assert.deepEqual(strategyOf(sig({ channel_key: "gold_breakout", strategy: "Gold Breakout" })), { key: "gold_breakout", name: "Gold Breakout", tag: "teal" });
  assert.deepEqual(strategyOf(sig({ channel_key: "gold", strategy: "Gold Retrace" })), { key: "gold", name: "Gold Retrace", tag: "amber" });
  assert.equal(strategyOf(sig({ channel_key: "usdjpy", base_symbol: "USDJPY" })), null);
});

test("the filter groups by strategy, else by symbol", () => {
  assert.deepEqual(groupOf(sig({ channel_key: "gold_breakout", strategy: "Gold Breakout" })), { key: "gold_breakout", name: "Gold Breakout" });
  assert.deepEqual(groupOf(sig({ base_symbol: "USDJPY" })), { key: "sym:USDJPY", name: "USDJPY" });
});

test("results per strategy in pips: the two gold strategies are never added together; tests and open trades left out", () => {
  const list = [
    sig({ channel_key: "gold_breakout", strategy: "Gold Breakout", result_pips: 180 }),
    sig({ channel_key: "gold_breakout", strategy: "Gold Breakout", result_pips: -90.4 }),
    sig({ channel_key: "gold", strategy: "Gold Retrace", result_pips: 40 }),
    sig({ channel_key: "gold", strategy: "Gold Retrace", result_pips: 500, is_test: true }),
    sig({ channel_key: "gold", strategy: "Gold Retrace", status: "live", result_pips: null }),
    sig({ base_symbol: "USDJPY", result_pips: -24 }),
  ];
  assert.deepEqual(resultsByStrategy(list), [
    { key: "gold_breakout", name: "Gold Breakout", pips: 89.6, trades: 2 },
    { key: "gold", name: "Gold Retrace", pips: 40, trades: 1 },
    { key: "sym:USDJPY", name: "USDJPY", pips: -24, trades: 1 },
  ]);
});

test("trailing note in pips: a buy at 3600.00 with 0.1 pips trails from +180 pips at 36 behind", () => {
  assert.deepEqual(trailNote(3600, 0.1), { startPips: 180, behindPips: 36 });
});

test("the Gold Retrace rename note: once per device, only for gold members", async () => {
  const { renameNoteDue, markRenameNoteSeen, sourceChannelArgs } = await import("../src/lib/strategy.ts");
  const mem = new Map<string, string>(); const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  assert.equal(renameNoteDue(["usdjpy"], store), false, "no gold: no note");
  assert.equal(renameNoteDue(["gold"], store), true);
  markRenameNoteSeen(store);
  assert.equal(renameNoteDue(["gold"], store), false, "seen: gone");
  assert.deepEqual(sourceChannelArgs("s1", "gold_breakout"), { p_id: "s1", p_channel: "gold_breakout" }, "admin picker sends the chosen key");
  assert.deepEqual(sourceChannelArgs("s1", ""), { p_id: "s1", p_channel: null }, "back to the symbol channel");
});

test("tag colours stay readable on the black background (WCAG AA for small text)", async () => {
  const { TAG_HEX } = await import("../src/lib/strategy.ts");
  const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  // the tag sits on a 12% wash of its own colour over black: still far darker than the text
  for (const hex of Object.values(TAG_HEX)) {
    const wash = "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.12).toString(16).padStart(2, "0")).join("");
    const ratio = (lum(hex) + 0.05) / (lum(wash) + 0.05);
    assert.ok(ratio >= 4.5, `${hex} on ${wash}: ${ratio.toFixed(2)}`);
  }
});
