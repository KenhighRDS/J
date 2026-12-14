import { test } from "node:test";
import assert from "node:assert/strict";
import { trailStop, XAU_RULE } from "../src/lib/terminal/trail.ts";
import type { TrailInput } from "../src/lib/terminal/types.ts";

// Gold-like numbers chosen so the boundaries are exact in binary: ATR 4 with the EA's rule gives
// trail distance 2 x 4 = 8, start distance 1 x 4 = 4, step 0.25 x 4 = 1.
const buy = (over: Partial<TrailInput> = {}): TrailInput => ({ side: "buy", open: 2000, price: 2004, sl: null, atr: 4, minDist: 0, tick: 0.25, ...over });
const sell = (over: Partial<TrailInput> = {}): TrailInput => ({ side: "sell", open: 2000, price: 1996, sl: null, atr: 4, minDist: 0, tick: 0.25, ...over });

test("trail: the EA's gold rule", () => {
  assert.deepEqual(XAU_RULE, { atrMult: 2, startAtr: 1, stepAtr: 0.25 });
});

test("trail: nothing moves until the position is one start distance in profit", () => {
  assert.equal(trailStop(buy({ price: 2003.75 }), XAU_RULE), null);    // 3.75 < 4
  assert.equal(trailStop(buy({ price: 1990 }), XAU_RULE), null);       // losing
  assert.equal(trailStop(sell({ price: 1996.25 }), XAU_RULE), null);
  assert.equal(trailStop(sell({ price: 2010 }), XAU_RULE), null);
  assert.equal(trailStop(buy({ price: 2003.75, sl: 1990 }), XAU_RULE), null);   // an existing stop changes nothing here
});

test("trail: first move with no stop", () => {
  assert.equal(trailStop(buy({ price: 2004 }), XAU_RULE), 1996);       // exactly at the start distance: 2004 - 8
  assert.equal(trailStop(buy({ price: 2004, sl: 0 }), XAU_RULE), 1996);   // 0 means no stop, as in MT5
  assert.equal(trailStop(buy({ price: 2010 }), XAU_RULE), 2002);
  assert.equal(trailStop(sell({ price: 1996 }), XAU_RULE), 2004);      // 1996 + 8
  assert.equal(trailStop(sell({ price: 1996, sl: 0 }), XAU_RULE), 2004);
  assert.equal(trailStop(sell({ price: 1990 }), XAU_RULE), 1998);
});

test("trail: a move smaller than one step is refused", () => {
  // buy, stop 1996, step 1: the candidate has to reach 1997
  assert.equal(trailStop(buy({ price: 2004.75, sl: 1996 }), XAU_RULE), null);   // candidate 1996.75
  assert.equal(trailStop(buy({ price: 2005, sl: 1996 }), XAU_RULE), 1997);      // exactly one step
  assert.equal(trailStop(buy({ price: 2007.5, sl: 1996 }), XAU_RULE), 1999.5);
  // sell, stop 2004: the candidate has to come down to 2003
  assert.equal(trailStop(sell({ price: 1995.25, sl: 2004 }), XAU_RULE), null);  // candidate 2003.25
  assert.equal(trailStop(sell({ price: 1995, sl: 2004 }), XAU_RULE), 2003);
  assert.equal(trailStop(sell({ price: 1992.5, sl: 2004 }), XAU_RULE), 2000.5);
  // the same stop is never sent again
  assert.equal(trailStop(buy({ price: 2004, sl: 1996 }), XAU_RULE), null);
  assert.equal(trailStop(sell({ price: 1996, sl: 2004 }), XAU_RULE), null);
});

test("trail: the stop never loosens", () => {
  // price came back after the stop was trailed up to 2001: candidate 1998 is below it
  assert.equal(trailStop(buy({ price: 2006, sl: 2001 }), XAU_RULE), null);
  assert.equal(trailStop(sell({ price: 1994, sl: 1999 }), XAU_RULE), null);     // candidate 2002 is above 1999
  // ATR doubled (trail distance 16): the wider candidate is refused too
  assert.equal(trailStop(buy({ price: 2012, sl: 2001, atr: 8 }), XAU_RULE), null);       // candidate 1996
  assert.equal(trailStop(sell({ price: 1988, sl: 1999, atr: 8 }), XAU_RULE), null);      // candidate 2004
  // over a whole run of prices the stop only ever goes one way
  let sl: number | null = null;
  for (const price of [2004, 2006, 2005, 2009, 2003, 2012, 2008, 2020, 2001]) {
    const next = trailStop(buy({ price, sl }), XAU_RULE);
    if (next !== null) {
      if (sl !== null) assert.ok(next >= sl + 1, `buy stop moved by less than a step: ${sl} -> ${next}`);
      sl = next;
    }
  }
  assert.equal(sl, 2012);   // 2020 - 8
  sl = null;
  for (const price of [1996, 1994, 1995, 1991, 1997, 1988, 1992, 1980, 1999]) {
    const next = trailStop(sell({ price, sl }), XAU_RULE);
    if (next !== null) {
      if (sl !== null) assert.ok(next <= sl - 1, `sell stop moved by less than a step: ${sl} -> ${next}`);
      sl = next;
    }
  }
  assert.equal(sl, 1988);   // 1980 + 8
});

test("trail: the broker's minimum stop distance is respected", () => {
  // ATR 0.25 -> 2 x ATR = 0.5, but the broker wants 2.0 (+ one tick): trail distance 2.25
  const tight = { atr: 0.25, minDist: 2, tick: 0.25 };
  assert.equal(trailStop(buy({ ...tight, price: 2001 }), XAU_RULE), 1998.75);
  assert.equal(trailStop(sell({ ...tight, price: 1999 }), XAU_RULE), 2001.25);
  // when 2 x ATR is the larger one it wins
  assert.equal(trailStop(buy({ atr: 4, minDist: 2, price: 2004 }), XAU_RULE), 1996);
  // the step is never smaller than one tick: ATR 0.25 x 0.25 = 0.0625 < tick 0.25
  assert.equal(trailStop(buy({ ...tight, price: 2001, sl: 1998.75 }), XAU_RULE), null);
  assert.equal(trailStop(buy({ ...tight, price: 2001.25, sl: 1998.75 }), XAU_RULE), 1999);
  assert.equal(trailStop(sell({ ...tight, price: 1998.75, sl: 2001.25 }), XAU_RULE), 2001);
});

test("trail: the stop is rounded to the nearest tick", () => {
  // tick 0.05, ATR 1.03 -> trail distance 2.06
  // buy: 2003.33 - 2.06 = 2001.27 -> 40025.4 ticks -> 40025 -> 2001.25
  assert.equal(trailStop(buy({ price: 2003.33, atr: 1.03, tick: 0.05 }), XAU_RULE), 2001.25);
  // buy: 2003.39 - 2.06 = 2001.33 -> 40026.6 ticks -> 40027 -> 2001.35 (nearest, not down)
  assert.equal(trailStop(buy({ price: 2003.39, atr: 1.03, tick: 0.05 }), XAU_RULE), 2001.35);
  // sell: 1996.67 + 2.06 = 1998.73 -> 39974.6 ticks -> 39975 -> 1998.75
  assert.equal(trailStop(sell({ price: 1996.67, atr: 1.03, tick: 0.05 }), XAU_RULE), 1998.75);
  // tick 0.01: 2004.37 - 2 x 4.123 = 1996.124 -> 1996.12, with no floating-point dust left
  assert.equal(trailStop(buy({ price: 2004.37, atr: 4.123, tick: 0.01 }), XAU_RULE), 1996.12);
  // a 5-digit forex quote: 1.10000 open, ATR 0.00100 -> trail 0.002; 1.10153 - 0.002 = 1.09953
  assert.equal(trailStop({ side: "buy", open: 1.1, price: 1.10153, sl: null, atr: 0.001, minDist: 0, tick: 0.00001 }, XAU_RULE), 1.09953);
  // a whole-number tick
  assert.equal(trailStop({ side: "buy", open: 40000, price: 40507, sl: null, atr: 200, minDist: 0, tick: 5 }, XAU_RULE), 40105);   // 40107 -> 40105
});

test("trail: no ATR or unusable input means no stop", () => {
  assert.equal(trailStop(buy({ atr: 0 }), XAU_RULE), null);
  assert.equal(trailStop(buy({ atr: -1 }), XAU_RULE), null);
  assert.equal(trailStop(sell({ atr: 0 }), XAU_RULE), null);
  assert.equal(trailStop(buy({ atr: Number.NaN }), XAU_RULE), null);
  assert.equal(trailStop(buy({ price: Number.NaN }), XAU_RULE), null);
  assert.equal(trailStop(buy({ tick: 0 }), XAU_RULE), null);
});

test("trail: other rules", () => {
  // trail 1 x ATR, start after 2 x ATR, step 0.5 x ATR
  const rule = { atrMult: 1, startAtr: 2, stepAtr: 0.5 };
  assert.equal(trailStop(buy({ price: 2007.75 }), rule), null);                  // needs 8 in profit
  assert.equal(trailStop(buy({ price: 2008 }), rule), 2004);
  assert.equal(trailStop(buy({ price: 2009.75, sl: 2004 }), rule), null);        // candidate 2005.75 < 2004 + 2
  assert.equal(trailStop(buy({ price: 2010, sl: 2004 }), rule), 2006);
});
