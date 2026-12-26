import { test } from "node:test";
import assert from "node:assert/strict";
import { ageOf, countByState, groupHits } from "../src/lib/terminal/scanlist.ts";
import type { Pattern, PatternKind } from "../src/lib/terminal/types.ts";

/** A shape that became known at `known` and, when `broke` is given, broke out at that bar that way. */
const hit = (symbol: string, kind: PatternKind, known: number, broke?: [number, "up" | "down"]) => ({
  symbol, closedBars: 400,
  pattern: { kind, knownAt: known, ...(broke ? { state: "confirmed", confirmedAt: broke[0], breakout: broke[1] } : { state: "forming" }) } as Pattern,
});
const names = (g: ReturnType<typeof groupHits>) => g.map((x) => `${x.symbol}: ${x.rows.map((r) => r.hits.map((h) => h.pattern.kind).join("+")).join(", ")}`);

// the owner's list: three USDJPY shapes, two of them the same breakout
const HITS = [
  hit("GOLD", "descending_triangle", 390, [397, "up"]),
  hit("USDJPY", "inverse_head_shoulders", 385, [389, "up"]),
  hit("USDJPY", "ascending_triangle", 386, [389, "up"]),
  hit("USDJPY", "head_shoulders", 375),
  hit("GBPUSD", "rectangle", 374),
  hit("EURUSD", "inverse_head_shoulders", 385, [391, "up"]),
];

test("scan list: one block per symbol, the most recent event first, and one row per breakout", () => {
  assert.deepEqual(names(groupHits(HITS, "all")), [
    "GOLD: descending_triangle",
    "EURUSD: inverse_head_shoulders",
    "USDJPY: inverse_head_shoulders+ascending_triangle, head_shoulders",
    "GBPUSD: rectangle",
  ]);
  assert.equal(ageOf(HITS[0]), 2);
});

test("scan list: the same bar but the other way, or still forming, is a row of its own", () => {
  const hits = [hit("X", "double_top", 380, [390, "down"]), hit("X", "rectangle", 381, [390, "up"]), hit("X", "double_bottom", 390), hit("X", "bull_flag", 390)];
  assert.deepEqual(names(groupHits(hits, "all")), ["X: double_top, rectangle, double_bottom, bull_flag"]);
});

test("scan list: filters and their counts", () => {
  assert.deepEqual(countByState(HITS), { all: 6, forming: 2, broke: 4 });
  assert.deepEqual(names(groupHits(HITS, "forming")), ["USDJPY: head_shoulders", "GBPUSD: rectangle"]);
  assert.deepEqual(names(groupHits(HITS, "broke")), ["GOLD: descending_triangle", "EURUSD: inverse_head_shoulders", "USDJPY: inverse_head_shoulders+ascending_triangle"]);
  assert.deepEqual(groupHits([], "all"), []);
});
