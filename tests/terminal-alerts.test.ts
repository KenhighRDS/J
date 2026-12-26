import { test } from "node:test";
import assert from "node:assert/strict";
import { ALERT_TFS, newsFrom } from "../supabase/functions/_shared/terminal/alerts.ts";
import type { Pattern } from "../src/lib/terminal/types.ts";

const shape = (over: Partial<Pattern>): Pattern => ({
  kind: "ascending_triangle", state: "forming", bias: "bullish", points: [{ i: 10, t: 1_700_000_000, p: 1 }], lines: [],
  startIndex: 10, endIndex: 60, knownAt: 63, heightAtr: 2.44, ...over,
} as Pattern);

test("pattern alerts: a shape is news only on the candles right after it became known", () => {
  // 66 closed candles: the last one is index 65. Known at 63 is two candles ago: news. Known at 62 is three ago: not any more.
  assert.equal(newsFrom("XAUUSD", "H1", [shape({ knownAt: 63 })], 66).length, 1);
  assert.equal(newsFrom("XAUUSD", "H1", [shape({ knownAt: 62 })], 66).length, 0);
  assert.equal(newsFrom("XAUUSD", "H1", [shape({ knownAt: 62 })], 66, 4).length, 1);
});

test("pattern alerts: forming and breaking are two events of one shape, each told once", () => {
  const forming = newsFrom("XAUUSD", "H1", [shape({})], 66)[0];
  const broke = newsFrom("XAUUSD", "H1", [shape({ state: "confirmed", breakout: "up", confirmedAt: 65 })], 66)[0];
  assert.equal(forming.title, "XAUUSD H1: ascending triangle");
  assert.match(forming.body, /^Forming, 2\.4 ATR tall/);
  assert.match(broke.body, /^Broke up on a closed candle/);
  assert.notEqual(forming.key, broke.key);
  // the same shape seen again on the next scan (one more closed candle) keeps its key, so it is not sent twice
  assert.equal(newsFrom("XAUUSD", "H1", [shape({})], 66)[0].key, forming.key);
  // another symbol or timeframe is another thing
  assert.notEqual(newsFrom("XAUUSD", "H4", [shape({})], 66)[0].key, forming.key);
  assert.notEqual(newsFrom("EURUSD", "H1", [shape({})], 66)[0].key, forming.key);
});

test("pattern alerts: an old shape that breaks now is news, by the candle it broke on", () => {
  const p = shape({ knownAt: 30, state: "confirmed", breakout: "down", confirmedAt: 64 });
  const got = newsFrom("GBPUSD", "M15", [p], 66);
  assert.equal(got.length, 1);
  assert.match(got[0].body, /^Broke down/);
  assert.equal(newsFrom("GBPUSD", "M15", [p], 70).length, 0);
});

test("pattern alerts run on fifteen minutes and slower", () => {
  assert.deepEqual([...ALERT_TFS], ["M15", "M30", "H1", "H4", "D1", "W1"]);
});

test("an auto trade's notice opens the Terminal; price and pattern notices open Alerts", async () => {
  const { noticeRoute } = await import("../supabase/functions/_shared/terminal/alerts.ts");
  assert.equal(noticeRoute("auto"), "/terminal");
  assert.equal(noticeRoute("price"), "/alerts");
  assert.equal(noticeRoute("pattern"), "/alerts");
});
