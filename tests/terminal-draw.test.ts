import { test } from "node:test";
import assert from "node:assert/strict";
import { DRAW_COLORS, gripAt, grips, hit, paint, reshape, shift, simplify, tidy, type Drawing, type ToXY } from "../src/lib/terminal/draw.ts";

// a pretend chart: one second is one pixel across, one unit of price is one pixel down
const toXY: ToXY = (t, p) => ({ x: t, y: p });
const white = DRAW_COLORS[0];
const d = (k: Drawing["k"], pts: [number, number][], text?: string): Drawing => ({ id: `${k}-1`, k, c: white, pts: pts.map(([t, p]) => ({ t, p })), ...(text ? { text } : {}) });

test("simplify: points on a straight run are dropped, both ends stay", () => {
  const run = Array.from({ length: 50 }, (_, i) => ({ x: i, y: 0 }));
  assert.deepEqual(simplify(run, 1), [{ x: 0, y: 0 }, { x: 49, y: 0 }]);
});

test("simplify: a corner further than eps from the line is kept, wobble within eps is not", () => {
  const corner = [{ x: 0, y: 0 }, { x: 5, y: 0.4 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 10, y: 10 }];
  assert.deepEqual(simplify(corner, 1), [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
  assert.equal(simplify(corner, 0.1).length, 4);                       // now the 0.4 wobble counts
});

test("simplify: short input and a zero eps come back whole, as a copy", () => {
  const two = [{ x: 1, y: 2 }, { x: 3, y: 4 }];
  const out = simplify(two, 5);
  assert.deepEqual(out, two); assert.notEqual(out, two); assert.notEqual(out[0], two[0]);
  assert.deepEqual(simplify([], 1), []);
  assert.deepEqual(simplify([{ x: 1, y: 1 }], 1), [{ x: 1, y: 1 }]);
  const three = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }];
  assert.equal(simplify(three, 0).length, 3);
});

test("simplify: a closed loop (ends on the same spot) keeps its shape", () => {
  const loop = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }];
  assert.equal(simplify(loop, 1).length, 5);
});

test("hit: a line is found within the tolerance and not beyond it, nor past its ends", () => {
  const line = d("line", [[0, 0], [100, 0]]);
  assert.equal(hit(line, toXY, 50, 5, 8, 500), true);
  assert.equal(hit(line, toXY, 50, 9, 8, 500), false);
  assert.equal(hit(line, toXY, 106, 0, 8, 500), true);
  assert.equal(hit(line, toXY, 120, 0, 8, 500), false);
});

test("hit: a level runs across the whole plot whatever its time", () => {
  const level = d("hline", [[9999, 40]]);
  assert.equal(hit(level, toXY, 3, 44, 8, 500), true);
  assert.equal(hit(level, toXY, 497, 36, 8, 500), true);
  assert.equal(hit(level, toXY, 250, 52, 8, 500), false);
  assert.equal(hit(level, toXY, 560, 40, 8, 500), false);                // over the price scale
});

test("hit: a pen stroke is found along any of its parts; a single dot by its spot", () => {
  const pen = d("pen", [[0, 0], [50, 0], [50, 50]]);
  assert.equal(hit(pen, toXY, 25, 6, 8, 500), true);
  assert.equal(hit(pen, toXY, 56, 30, 8, 500), true);
  assert.equal(hit(pen, toXY, 20, 30, 8, 500), false);
  const dot = d("pen", [[10, 10]]);
  assert.equal(hit(dot, toXY, 14, 14, 8, 500), true);
  assert.equal(hit(dot, toXY, 30, 10, 8, 500), false);
});

test("hit: a box is found by its outline, whichever corners were drawn first", () => {
  const box = d("rect", [[100, 100], [20, 20]]);
  assert.equal(hit(box, toXY, 60, 24, 8, 500), true);                     // top edge
  assert.equal(hit(box, toXY, 104, 60, 8, 500), true);                    // right edge
  assert.equal(hit(box, toXY, 60, 60, 8, 500), false);                    // the middle
  assert.equal(hit(box, toXY, 60, 120, 8, 500), false);                   // below
});

test("hit: text is found over its words", () => {
  const note = d("text", [[100, 100]], "Breakout");
  assert.equal(hit(note, toXY, 120, 100, 8, 500), true);
  assert.equal(hit(note, toXY, 96, 104, 8, 500), true);
  assert.equal(hit(note, toXY, 80, 100, 8, 500), false);                  // left of it
  assert.equal(hit(note, toXY, 120, 125, 8, 500), false);                 // under it
  assert.equal(hit(note, toXY, 300, 100, 8, 500), false);                 // past the last letter
});

test("hit: nothing is found while the chart cannot place the points, or on a drawing short of points", () => {
  assert.equal(hit(d("line", [[0, 0], [100, 0]]), () => null, 50, 0, 8, 500), false);
  assert.equal(hit(d("line", [[0, 0]]), toXY, 0, 0, 8, 500), false);
  assert.equal(hit(d("rect", []), toXY, 0, 0, 8, 500), false);
});

/** A context that writes down what is asked of it. */
function fakeCtx() {
  const calls: string[] = [];
  let depth = 0;
  const state: Record<string, unknown> = { lineWidth: 1, strokeStyle: "#000", fillStyle: "#000", globalAlpha: 1, font: "10px sans-serif", lineJoin: "miter", lineCap: "butt", textBaseline: "alphabetic", textAlign: "start" };
  const saved: Record<string, unknown>[] = [];
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        calls.push(`${key}(${args.map((a) => (typeof a === "number" ? Math.round(a * 100) / 100 : a)).join(",")})`);
        if (key === "save") { depth++; saved.push({ ...target }); }
        if (key === "restore") { depth--; Object.assign(target, saved.pop()); }
      };
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, state, depth: () => depth };
}

test("paint: every kind draws, inside a clip on the plot, and the context comes back as it was", () => {
  const { ctx, calls, state, depth } = fakeCtx();
  const before = { ...state };
  const items: Drawing[] = [
    { ...d("pen", [[10, 10], [20, 30], [40, 20], [60, 50]]), id: "a" },
    { ...d("line", [[10, 80], [90, 60]]), id: "b" },
    { ...d("hline", [[5, 120]]), id: "c" },
    { ...d("rect", [[100, 100], [30, 40]]), id: "e" },
    { ...d("text", [[50, 150]], "Hold above 2400"), id: "f" },
    { ...d("pen", [[70, 70]]), id: "g" },
  ];
  paint(ctx, items, toXY, { scale: 1, w: 300, h: 200 });
  assert.equal(calls[0], "save()");
  assert.deepEqual(calls.slice(1, 4), ["beginPath()", "rect(0,0,300,200)", "clip()"]);
  assert.equal(calls[calls.length - 1], "restore()");
  assert.equal(depth(), 0);
  assert.deepEqual(state, before);
  assert.ok(calls.includes("quadraticCurveTo(20,30,30,25)"), "pen runs through its points");
  assert.ok(calls.includes("moveTo(10,80)") && calls.includes("lineTo(90,60)"), "line");
  assert.ok(calls.includes("moveTo(0,120)") && calls.includes("lineTo(300,120)"), "level spans the plot");
  assert.ok(calls.includes("rect(30,40,70,60)"), "box, corners put in order");
  assert.ok(calls.includes("fillText(Hold above 2400,50,150)"), "text");
  assert.ok(calls.includes(`arc(70,70,2,0,${Math.round(Math.PI * 200) / 100})`), "a dot");
  assert.equal(calls.filter((c) => c === "stroke()").length, 4);
  assert.ok(!calls.some((c) => c.startsWith("clearRect")), "the caller clears");
});

test("paint: scale grows lines and text together; the marked item is stroked twice", () => {
  const widths: number[] = [], fonts: string[] = [];
  const { ctx, calls, state } = fakeCtx();
  const spy = new Proxy(ctx as unknown as Record<string, unknown>, {
    get: (t, k: string) => (k === "stroke" ? () => { widths.push(state.lineWidth as number); (t[k] as () => void)(); } : k === "fillText" ? (...a: unknown[]) => { fonts.push(state.font as string); (t[k] as (...x: unknown[]) => void)(...a); } : t[k]),
    set: (t, k: string, v) => { t[k] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
  paint(spy, [{ ...d("line", [[0, 0], [50, 50]]), id: "x" }, { ...d("text", [[10, 10]], "Hi"), id: "y" }], toXY, { scale: 2, w: 100, h: 100, hot: "x" });
  assert.deepEqual(widths, [16, 4]);                                      // the mark underneath, then the 2px line doubled
  assert.match(fonts[0], /^500 26px "Inter Variable"/);
  assert.equal(calls.filter((c) => c === "stroke()").length, 2);
});

test("paint: skips what the chart cannot place and what is out of sight", () => {
  const a = fakeCtx();
  paint(a.ctx, [d("line", [[0, 0], [50, 50]])], () => null, { scale: 1, w: 100, h: 100 });
  assert.deepEqual(a.calls, ["save()", "beginPath()", "rect(0,0,100,100)", "clip()", "restore()"]);
  const b = fakeCtx();
  paint(b.ctx, [d("line", [[500, 500], [600, 600]]), d("hline", [[0, 900]]), d("text", [[-900, 50]], "gone")], toXY, { scale: 1, w: 100, h: 100 });
  assert.equal(b.calls.length, 5);
});

test("tidy: anything that is not a list gives an empty list", () => {
  for (const junk of [null, undefined, 7, "[]", {}, { length: 2 }]) assert.deepEqual(tidy(junk), []);
});

test("tidy: malformed items are dropped and good ones come back clean", () => {
  const good = { id: "a", k: "line", c: "#2fbf71", pts: [{ t: 1, p: 2 }, { t: 3, p: 4 }] };
  const out = tidy([
    good,
    null, 5, "x", [],
    { ...good, id: "" }, { ...good, id: 9 }, { ...good, id: "x".repeat(65) },
    { ...good, id: "k1", k: "circle" }, { ...good, id: "k2", k: "none" }, { ...good, id: "k3", k: "erase" },
    { ...good, id: "c1", c: "red" }, { ...good, id: "c2", c: "url(javascript:1)" }, { ...good, id: "c3", c: null },
    { ...good, id: "p1", pts: "nope" }, { ...good, id: "p2", pts: [{ t: 1, p: 2 }] }, { ...good, id: "p3", pts: [{ t: 1, p: 2 }, { t: NaN, p: 4 }] },
    { ...good, id: "p4", pts: [{ t: 1, p: 2 }, { t: "3", p: 4 }] }, { ...good, id: "p5", pts: [{ t: 1, p: 2 }, { t: 3, p: Infinity }] }, { ...good, id: "p6", pts: [{ t: 1, p: 2 }, null] },
    { id: "t1", k: "text", c: "#fff", pts: [{ t: 1, p: 2 }] }, { id: "t2", k: "text", c: "#fff", pts: [{ t: 1, p: 2 }], text: "   " }, { id: "t3", k: "text", c: "#fff", pts: [{ t: 1, p: 2 }], text: 12 },
    { ...good },                                                           // the same id again
    { id: "b", k: "rect", c: "#FFF", pts: [{ t: 1, p: 2, z: 9 }, { t: 3, p: 4 }, { t: 5, p: 6 }], text: "not for a box", extra: true },
    { id: "h", k: "hline", c: "#e5484d", pts: [{ t: 0, p: 2400.5 }] },
    { id: "pen", k: "pen", c: "#6fa8ff", pts: [{ t: 1.5, p: 2 }] },
    { id: "t", k: "text", c: "#e8c468", pts: [{ t: 1, p: 2 }], text: "  Watch\n2400\u0007 " },
  ]);
  assert.deepEqual(out, [
    { id: "a", k: "line", c: "#2fbf71", pts: [{ t: 1, p: 2 }, { t: 3, p: 4 }] },
    { id: "b", k: "rect", c: "#FFF", pts: [{ t: 1, p: 2 }, { t: 3, p: 4 }] },
    { id: "h", k: "hline", c: "#e5484d", pts: [{ t: 0, p: 2400.5 }] },
    { id: "pen", k: "pen", c: "#6fa8ff", pts: [{ t: 1.5, p: 2 }] },
    { id: "t", k: "text", c: "#e8c468", pts: [{ t: 1, p: 2 }], text: "Watch 2400" },
  ]);
});

test("tidy: caps the number of items, the points of a pen stroke and the length of text", () => {
  const many = Array.from({ length: 450 }, (_, i) => ({ id: `i${i}`, k: "hline", c: "#fff", pts: [{ t: 0, p: i }] }));
  const kept = tidy(many);
  assert.equal(kept.length, 400);
  assert.equal(kept[0].id, "i50"); assert.equal(kept[399].id, "i449");     // the newest stay
  const long = tidy([{ id: "s", k: "pen", c: "#fff", pts: Array.from({ length: 5001 }, (_, i) => ({ t: i, p: i })) }])[0];
  assert.equal(long.pts.length, 2000);
  assert.deepEqual(long.pts[0], { t: 0, p: 0 }); assert.deepEqual(long.pts[1999], { t: 5000, p: 5000 });
  const text = tidy([{ id: "t", k: "text", c: "#fff", pts: [{ t: 0, p: 0 }], text: "x".repeat(500) }])[0];
  assert.equal(text.text?.length, 120);
});

test("tidy: what it returns survives a second pass unchanged, and is a copy", () => {
  const src = [{ id: "a", k: "pen", c: "#fff", pts: [{ t: 1, p: 2 }, { t: 2, p: 3 }] }];
  const once = tidy(src), twice = tidy(once);
  assert.deepEqual(twice, once);
  assert.notEqual(once[0].pts[0], src[0].pts[0]);
});

// ---- picking a drawing up: grips, reshaping, moving ----
{
  // one second is one pixel across, one unit of price is one pixel up from y = 1000
  const to: ToXY = (t, p) => ({ x: t, y: 1000 - p });
  const from = (x: number, y: number) => ({ t: x, p: 1000 - y });
  const line: Drawing = { id: "l", k: "line", c: "#f5f5f7", pts: [{ t: 100, p: 500 }, { t: 300, p: 600 }] };
  const box: Drawing = { id: "b", k: "rect", c: "#f5f5f7", pts: [{ t: 100, p: 500 }, { t: 300, p: 600 }] };
  const level: Drawing = { id: "h", k: "hline", c: "#f5f5f7", pts: [{ t: 100, p: 500 }] };
  const pen: Drawing = { id: "p", k: "pen", c: "#f5f5f7", pts: [{ t: 10, p: 10 }, { t: 20, p: 30 }, { t: 40, p: 20 }] };
  const text: Drawing = { id: "t", k: "text", c: "#f5f5f7", pts: [{ t: 50, p: 50 }], text: "Supply" };

  test("a line has a grip at each end, a box at each corner, a level in the middle, a stroke and a text none", () => {
    assert.deepEqual(grips(line, to, 800), [{ x: 100, y: 500 }, { x: 300, y: 400 }]);
    assert.deepEqual(grips(box, to, 800), [{ x: 100, y: 500 }, { x: 300, y: 400 }, { x: 300, y: 500 }, { x: 100, y: 400 }]);
    assert.deepEqual(grips(level, to, 800), [{ x: 400, y: 500 }]);
    assert.equal(grips(pen, to, 800).length, 0);
    assert.equal(grips(text, to, 800).length, 0);
    assert.equal(grips(line, () => null, 800).length, 0, "nothing while the chart cannot place it");
  });

  test("the grip under the pointer is found within reach and not beyond it", () => {
    assert.equal(gripAt(line, to, 303, 398, 6, 800), 1);
    assert.equal(gripAt(line, to, 200, 450, 6, 800), -1, "the middle of the line is not a grip");
    assert.equal(gripAt(box, to, 296, 503, 6, 800), 2);
    assert.equal(gripAt(box, to, 330, 520, 6, 800), -1);
  });

  test("dragging an end of a line leaves the other end where it was", () => {
    assert.deepEqual(reshape(line, 0, { t: 50, p: 450 }).pts, [{ t: 50, p: 450 }, { t: 300, p: 600 }]);
    assert.deepEqual(reshape(line, 1, { t: 350, p: 700 }).pts, [{ t: 100, p: 500 }, { t: 350, p: 700 }]);
    assert.equal(reshape(line, 0, { t: 50, p: 450 }).id, "l");
  });

  test("dragging a corner of a box leaves the opposite corner where it was", () => {
    const opposite = (d: Drawing, i: number) => grips(d, to, 800)[[1, 0, 3, 2][i]];
    for (let i = 0; i < 4; i++) {
      const next = reshape(box, i, { t: 222, p: 555 });
      assert.deepEqual(grips(next, to, 800)[i], { x: 222, y: 445 }, `corner ${i} follows the pointer`);
      assert.deepEqual(opposite(next, i), opposite(box, i), `the corner across from ${i} stays`);
    }
  });

  test("a level only changes its price, and a stroke cannot be reshaped", () => {
    assert.deepEqual(reshape(level, 0, { t: 999, p: 520 }).pts, [{ t: 100, p: 520 }]);
    assert.equal(reshape(pen, 0, { t: 1, p: 1 }), pen);
  });

  test("moving a drawing moves every point by the same distance on screen", () => {
    const moved = shift(pen, to, from, 15, -40)!;
    assert.deepEqual(moved.pts, [{ t: 25, p: 50 }, { t: 35, p: 70 }, { t: 55, p: 60 }]);
    assert.equal(moved.id, "p"); assert.equal(pen.pts[0].t, 10, "the original is untouched");
    assert.deepEqual(shift(text, to, from, 0, 10)!.pts, [{ t: 50, p: 40 }]);
    assert.equal(shift(line, () => null, from, 5, 5), null, "not while the chart cannot place it");
    assert.equal(shift(line, to, () => null, 5, 5), null);
  });

  test("a moved or reshaped drawing is still found where it now is, and passes the storage check", () => {
    const moved = shift(line, to, from, 100, 0)!;
    assert.equal(hit(moved, to, 300, 450, 4, 800), true);
    assert.equal(hit(moved, to, 200, 450, 4, 800), false);
    assert.equal(tidy([moved, reshape(box, 2, { t: 400, p: 450 })]).length, 2);
  });

  test("the selected drawing is painted with its grips, and the others without", () => {
    const calls: string[] = [];
    const ctx = new Proxy({}, { get: (_, k) => (typeof k === "string" && /^[a-z]/.test(k) ? (...a: unknown[]) => { calls.push(`${k}:${a.length}`); } : undefined), set: () => true }) as unknown as CanvasRenderingContext2D;
    paint(ctx, [line, pen], to, { scale: 1, w: 800, h: 1000, sel: "l" });
    const arcs = calls.filter((c) => c.startsWith("arc")).length;
    calls.length = 0;
    paint(ctx, [line, pen], to, { scale: 1, w: 800, h: 1000 });
    assert.equal(arcs, 2, "two grips for a line");
    assert.equal(calls.filter((c) => c.startsWith("arc")).length, 0);
  });
}

// ---- rectangle fill, and long and short boxes ----
import { FILL_STEPS, fillOf, positionBox } from "../src/lib/terminal/draw.ts";

test("colours: twelve that read on black, the old five first in their old order", () => {
  assert.equal(DRAW_COLORS.length, 12);
  assert.deepEqual(DRAW_COLORS.slice(0, 5), ["#f5f5f7", "#e8c468", "#2fbf71", "#e5484d", "#6fa8ff"]);
  // contrast against the chart's black: at least 3:1 for each
  const lum = (hex: string) => {
    const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  for (const c of DRAW_COLORS) assert.ok((lum(c) + 0.05) / 0.05 >= 3, c);
  assert.equal(new Set(DRAW_COLORS).size, 12);
});

test("fill: a rectangle without its own fill keeps the old look; with one, it uses it", () => {
  assert.deepEqual(fillOf({ c: "#e8c468" }), { color: "#e8c468", alpha: 0.08 });
  assert.deepEqual(fillOf({ c: "#f5f5f7", f: "#6fa8ff", fo: 0.25 }), { color: "#6fa8ff", alpha: 0.25 });
  assert.deepEqual(FILL_STEPS.map((s) => s.a), [0, 0.1, 0.25, 0.45]);
});

test("fill: a box with no fill is only outlined; one with a fill is filled once", () => {
  const box = (extra: Partial<Drawing>): Drawing => ({ ...d("rect", [[10, 10], [60, 50]]), ...extra });
  const none = fakeCtx(); paint(none.ctx, [box({ f: "#6fa8ff", fo: 0 })], toXY, { scale: 1, w: 300, h: 200 });
  assert.equal(none.calls.filter((c) => c === "fill()").length, 0);
  assert.equal(none.calls.filter((c) => c === "stroke()").length, 1);
  const blue = fakeCtx(); paint(blue.ctx, [box({ f: "#6fa8ff", fo: 0.45 })], toXY, { scale: 1, w: 300, h: 200 });
  assert.equal(blue.calls.filter((c) => c === "fill()").length, 1);
});

test("tidy: keeps a good fill on a rectangle, drops a bad one, and never puts a fill on other kinds", () => {
  const out = tidy([
    { id: "a", k: "rect", c: "#f5f5f7", pts: [{ t: 1, p: 1 }, { t: 2, p: 2 }], f: "#6fa8ff", fo: 0.25 },
    { id: "b", k: "rect", c: "#f5f5f7", pts: [{ t: 1, p: 1 }, { t: 2, p: 2 }], f: "blue", fo: 7 },
    { id: "c", k: "line", c: "#f5f5f7", pts: [{ t: 1, p: 1 }, { t: 2, p: 2 }], f: "#6fa8ff", fo: 0.25 },
  ]);
  assert.equal(out[0].f, "#6fa8ff"); assert.equal(out[0].fo, 0.25);
  assert.equal(out[1].f, undefined); assert.equal(out[1].fo, undefined);
  assert.equal(out[2].f, undefined);
});

// 30 candles of 60 seconds, each 2 high and low around 100
const bars = Array.from({ length: 30 }, (_, i) => ({ t: 1000 + i * 60, o: 100, h: 101, l: 99, c: 100, v: 1 }));

test("long and short: a new box is 1.5 average ranges of risk, twice that of reward, 20 candles wide", () => {
  const long = positionBox("long", { t: 1000 + 20 * 60, p: 100 }, bars)!;
  assert.deepEqual(long, [{ t: 2200, p: 100 }, { t: 3400, p: 106 }, { t: 3400, p: 97 }]);
  const short = positionBox("short", { t: 2200, p: 100 }, bars)!;
  assert.deepEqual(short.map((p) => p.p), [100, 94, 103]);
  assert.equal(positionBox("long", { t: 2200, p: 100 }, []), null);
});

test("long and short: grips on the target, the stop, the right end and the entry; each side stays on its side", () => {
  const box: Drawing = { id: "x", k: "long", c: white, pts: [{ t: 100, p: 100 }, { t: 200, p: 80 }, { t: 200, p: 110 }] };
  // y grows down on this pretend chart: the target (80) is drawn above the entry (100)
  assert.deepEqual(grips(box, toXY, 300), [{ x: 100, y: 80 }, { x: 100, y: 110 }, { x: 200, y: 100 }, { x: 100, y: 100 }]);
  const wrongLong: Drawing = { ...box, pts: [{ t: 100, p: 100 }, { t: 200, p: 120 }, { t: 200, p: 90 }] };
  const up = reshape(wrongLong, 0, { t: 0, p: 130 });
  assert.equal(up.pts[1].p, 130, "a long's target moves up freely");
  const tooLow = reshape(wrongLong, 0, { t: 0, p: 95 });
  assert.ok(tooLow.pts[1].p > 100, "a long's target cannot go below the entry");
  const stop = reshape(wrongLong, 1, { t: 0, p: 104 });
  assert.ok(stop.pts[2].p < 100, "a long's stop cannot go above the entry");
  const right = reshape(wrongLong, 2, { t: 300, p: 0 });
  assert.deepEqual([right.pts[1].t, right.pts[2].t], [300, 300]);
  const left = reshape(wrongLong, 2, { t: 50, p: 0 });
  assert.deepEqual([left.pts[1].t, left.pts[2].t], [200, 200], "the right end stays right of the entry");
  const entry = reshape(wrongLong, 3, { t: 120, p: 105 });
  assert.deepEqual(entry.pts[0], { t: 120, p: 105 });
});

test("long and short: found anywhere inside; painted with both zones and figures; kept by tidy only when sound", () => {
  const box: Drawing = { id: "x", k: "long", c: white, pts: [{ t: 100, p: 100 }, { t: 200, p: 120 }, { t: 200, p: 90 }] };
  assert.ok(hit(box, toXY, 150, 95, 4, 300));
  assert.ok(!hit(box, toXY, 250, 95, 4, 300));
  const { ctx, calls, depth } = fakeCtx();
  paint(ctx, [box], toXY, { scale: 1, w: 300, h: 200, pip: 1 });
  assert.equal(depth(), 0);
  assert.ok(calls.some((c) => c.startsWith("fillText(Target +20.0 pips")), calls.filter((c) => c.startsWith("fillText")).join(" | "));
  assert.ok(calls.some((c) => c.startsWith("fillText(Stop -10.0 pips")));
  assert.ok(calls.some((c) => c.startsWith("fillText(Long   R:R 2.00")));
  const pct = fakeCtx(); paint(pct.ctx, [box], toXY, { scale: 1, w: 300, h: 200, pip: 1, unit: "pct" });
  assert.ok(pct.calls.some((c) => c.startsWith("fillText(Target +20.00%")));
  assert.equal(tidy([box]).length, 1);
  assert.equal(tidy([{ ...box, k: "short" }]).length, 0, "a short with its target above the entry is not sound");
  assert.equal(tidy([{ ...box, pts: box.pts.slice(0, 2) }]).length, 0);
});
