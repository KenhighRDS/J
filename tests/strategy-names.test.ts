import { test } from "node:test";
import assert from "node:assert/strict";
import { nameOf, namedTitle } from "../supabase/functions/_shared/strategy.ts";

const breakout = { base_symbol: "XAUUSD", strategy: "Gold Breakout", direction: "buy" };
const retrace = { base_symbol: "XAUUSD", strategy: "Gold Retrace", direction: "sell" };
const jpy = { base_symbol: "USDJPY", strategy: null, direction: "buy" };

test("a signal is named by its strategy, else by its symbol", () => {
  assert.equal(nameOf(breakout), "Gold Breakout");
  assert.equal(nameOf(retrace), "Gold Retrace");
  assert.equal(nameOf(jpy), "USDJPY");
});

test("every follow-up title of a strategy says which one", () => {
  assert.equal(namedTitle(breakout, "Trail SL to 3612.40"), "Gold Breakout BUY: trail SL to 3612.40");
  assert.equal(namedTitle(retrace, "Move SL to breakeven"), "Gold Retrace SELL: move SL to breakeven");
  assert.equal(namedTitle(breakout, "Gold Breakout BUY triggered"), "Gold Breakout BUY triggered", "already named: unchanged");
  assert.equal(namedTitle(jpy, "Trail SL to 151.20"), "Trail SL to 151.20", "no strategy: unchanged");
  assert.notEqual(namedTitle(breakout, "Partial close"), namedTitle(retrace, "Partial close"), "the two gold strategies never read alike");
});

test("auto trades are queued for a stored signal, never for a test, and a failure never throws", async () => {
  const { queueAutoTrades } = await import("../supabase/functions/_shared/strategy.ts");
  const calls: [string, Record<string, unknown>][] = [];
  const ok = { rpc: (fn: string, args: Record<string, unknown>) => { calls.push([fn, args]); return Promise.resolve({ data: 2, error: null }); } };
  assert.equal(await queueAutoTrades(ok, "sig-1", false), 2);
  assert.deepEqual(calls, [["autotrade_queue", { p_signal: "sig-1" }]]);
  assert.equal(await queueAutoTrades(ok, "sig-2", true), 0);
  assert.equal(calls.length, 1, "a test signal is never sent to the queue");
  const bad = { rpc: () => Promise.resolve({ data: null, error: { message: "boom" } }) };
  const err = console.error; console.error = () => {};
  try { assert.equal(await queueAutoTrades(bad, "sig-3", false), 0); } finally { console.error = err; }
});
