import { test } from "node:test";
import assert from "node:assert/strict";
import { signBunnyUrl, signedVideoUrl, videoFolder, cleanHlsUrl } from "../supabase/functions/_shared/guest/bunny.ts";
import { plan, slotMinute, nyParts, weekStart, fill, pickMessage, symbolName, RESULT_CAP_PER_DAY, type Guest, type PastPush, type Result, type Message } from "../supabase/functions/_shared/guest/plan.ts";

// vectors from bunny.net's own signer tests (BunnyWay/BunnyCDN.TokenAuthentication, nodejs/token.test.js)
test("bunny token matches bunny.net's vectors", async () => {
  assert.equal(await signBunnyUrl("https://token-tester.b-cdn.net/abc/", "SecurityKey", 1598024587, { directory: true }),
    "https://token-tester.b-cdn.net/bcdn_token=HS256-bTMv4RVOkjx2UXLfVDl-JIygaxfSIQP8UCnCy7CILuY&expires=1598024587/abc/");
  assert.equal(await signBunnyUrl("https://token-tester.b-cdn.net/abc/", "SecurityKey", 1598024587, { directory: true, pathAllowed: "/abc" }),
    "https://token-tester.b-cdn.net/bcdn_token=HS256-uVZvT3SbEoVKYJyDJgbcsDmSFf73cv-uNUVaJiKWpbQ&token_path=%2Fabc&expires=1598024587/abc/");
  assert.equal(await signBunnyUrl("https://token-tester.b-cdn.net/abc/300kb.jpg", "SecurityKey", 1598024587, { pathAllowed: "/abc" }),
    "https://token-tester.b-cdn.net/abc/300kb.jpg?token=HS256-uVZvT3SbEoVKYJyDJgbcsDmSFf73cv-uNUVaJiKWpbQ&token_path=%2Fabc&expires=1598024587");
});

test("a video link covers its whole folder and expires", async () => {
  const hls = "https://vz-abc.b-cdn.net/1111-2222/playlist.m3u8";
  assert.equal(videoFolder(hls), "/1111-2222/");
  const u = await signedVideoUrl(hls, "k", 1000, 3600);
  assert.match(u, /^https:\/\/vz-abc\.b-cdn\.net\/bcdn_token=HS256-[\w-]+&token_path=%2F1111-2222%2F&expires=4600\/1111-2222\/playlist\.m3u8$/);
  const legacy = await signedVideoUrl(hls, "k", 1000, 3600, "sha256");
  assert.ok(!legacy.includes("HS256-") && legacy.includes("expires=4600"));
  await assert.rejects(signBunnyUrl(hls, "", 1));
});

test("new york time, weeks and names", () => {
  assert.deepEqual(nyParts(new Date("2026-12-18T13:05:00Z")), { date: "2026-12-18", hour: 8, minute: 5, weekday: 5 });
  assert.equal(weekStart(new Date("2026-12-18T13:05:00Z")), "2026-12-14");
  assert.equal(weekStart(new Date("2026-12-21T04:00:00Z")), "2026-12-14");   // Sunday 11 pm in New York
  assert.equal(symbolName("XAUUSD"), "Gold");
  assert.equal(symbolName("usdjpy"), "USD/JPY");
  assert.equal(fill("{name} fè {signed} sou {symbol} {nope}", { name: "Ti Jo", signed: "+52.5", symbol: "Gold" }), "Ti Jo fè +52.5 sou Gold");
});

test("each guest gets their own morning and evening minutes, and some days none", () => {
  let skipped = 0;
  for (let d = 1; d <= 28; d++) {
    const date = `2027-02-${String(d).padStart(2, "0")}`;
    const m = slotMinute("u1", date, "morning"), e = slotMinute("u1", date, "evening");
    if (m === null) skipped++; else assert.ok(m >= 420 && m < 540);
    if (e !== null) assert.ok(e >= 1140 && e < 1260);
    assert.equal(slotMinute("u1", date, "morning"), m);
  }
  assert.ok(skipped > 0 && skipped < 14);
  assert.notEqual(slotMinute("u1", "2027-02-03", "evening"), slotMinute("u2", "2027-02-03", "evening"));
});

test("messages do not repeat within two weeks", () => {
  const msgs: Message[] = ["a", "b", "c"].map((id) => ({ id, kind: "win", title: id, body: id, active: true }));
  const now = new Date("2026-12-18T15:00:00Z");
  const hist = (id: string, daysAgo: number): PastPush => ({ slot: id, kind: "win", status: "sent", message_id: id, opened_at: null, created_at: new Date(now.getTime() - daysAgo * 86400e3).toISOString() });
  assert.equal(pickMessage(msgs, "win", [hist("a", 1), hist("b", 3)], now, "x")?.id, "c");
  assert.equal(pickMessage(msgs, "win", [hist("a", 1), hist("b", 3), hist("c", 2)], now, "x")?.id, "b");
  assert.equal(pickMessage(msgs, "loss", [], now, "x"), null);
});

const guest = (over: Partial<Guest> = {}): Guest => ({ user_id: "u1", name: "Ti Jo", claimed_at: "2026-12-14T12:00:00Z", access_until: "2026-12-17T12:00:00Z", banned: false, devices: 1, ...over });
const res = (id: string, outcome: "win" | "loss", pips: number, at: string): Result => ({ id, symbol: "XAUUSD", outcome, pips, closed_at: at });
const sent = (slot: string, kind: string, at: string, extra: Partial<PastPush> = {}): PastPush => ({ slot, kind, status: "sent", message_id: null, opened_at: null, created_at: at, ...extra });

test("no pushes without a device, and none for a banned guest", () => {
  const now = new Date("2026-12-15T15:00:00Z");
  assert.deepEqual(plan(now, guest({ devices: 0 }), [], [], []), []);
  assert.deepEqual(plan(now, guest({ banned: true }), [], [], []), []);
});

test("welcome first, results with pips, capped at three a day", () => {
  const now = new Date("2026-12-15T15:00:00Z");     // 10 am New York, during access
  const first = plan(now, guest(), [], [], []);
  assert.deepEqual(first.map((p) => p.kind), ["welcome"]);
  const hist = [sent("welcome", "welcome", "2026-12-14T12:01:00Z"), sent("sig:x1", "win", "2026-12-15T13:00:00Z"), sent("sig:x2", "loss", "2026-12-15T14:00:00Z")];
  const rs = [res("x1", "win", 40, "2026-12-15T12:59:00Z"), res("x2", "loss", -20, "2026-12-15T13:59:00Z"), res("r3", "win", 52.5, "2026-12-15T14:50:00Z"), res("r4", "loss", -32, "2026-12-15T14:55:00Z"), res("old", "win", 10, "2026-12-14T11:00:00Z")];
  const out = plan(now, guest(), hist, rs, []).filter((p) => p.signal_id);
  assert.deepEqual(out.map((p) => [p.signal_id, p.kind, p.status]), [["r3", "win", "send"], ["r4", "loss", "folded"]]);
  assert.equal(RESULT_CAP_PER_DAY, 3);
  assert.deepEqual(out[0].vars, { name: "Ti Jo", symbol: "Gold", pips: "52.5", signed: "+52.5" });
  assert.equal(out[0].route, "/r/r3");
});

test("results wait for the morning, and results before the claim are not sent", () => {
  const night = new Date("2026-12-16T04:00:00Z");   // 11 pm New York
  const rs = [res("n1", "win", 30, "2026-12-16T03:50:00Z")];
  const hist = [sent("welcome", "welcome", "2026-12-14T12:01:00Z")];
  assert.equal(plan(night, guest(), hist, rs, []).length, 0);
  const morning = new Date("2026-12-16T12:05:00Z"); // 7:05 am
  assert.deepEqual(plan(morning, guest(), hist, rs, []).filter((p) => p.signal_id).map((p) => p.status), ["send"]);
  assert.equal(plan(morning, guest({ claimed_at: "2026-12-16T05:00:00Z" }), hist, rs, []).filter((p) => p.signal_id).length, 0);
});

/** The first New York date in December 2026 (from day 14) whose evening falls on `weekday`, with its minute. */
function eveningOn(weekday: number, user = "u1"): { at: Date; date: string } {
  for (let d = 14; d <= 31; d++) {
    const date = `2026-12-${d}`;
    const m = slotMinute(user, date, "evening");
    if (m === null || new Date(`${date}T12:00:00Z`).getUTCDay() !== weekday) continue;
    return { at: new Date(Date.parse(`${date}T00:00:00-05:00`) + (m + 1) * 60_000), date };
  }
  throw new Error("no evening found");
}

test("friday evening is the weekly recap", () => {
  const { at, date } = eveningOn(5);
  const g = guest({ access_until: "2027-01-31T00:00:00Z" });
  const hist = [sent("welcome", "welcome", "2026-12-14T12:01:00Z", { created_at: new Date(at.getTime() - 5 * 3600e3).toISOString() })];
  const rs = [res("w1", "win", 80, new Date(at.getTime() - 30 * 3600e3).toISOString()), res("w2", "loss", -25, new Date(at.getTime() - 26 * 3600e3).toISOString())];
  const out = plan(at, g, hist, rs, []).filter((p) => p.slot.startsWith("day:"));
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, "weekly_up");
  assert.equal(out[0].route, `/week/${weekStart(at)}`);
  assert.deepEqual([out[0].vars.wins, out[0].vars.losses, out[0].vars.signed], ["1", "1", "+55"]);
  assert.equal(out[0].slot, `day:${date}:evening`);
});

test("an evening after folded results is the day total; an expired guest gets no plain nudges", () => {
  const { at } = eveningOn(2);
  const g = guest({ claimed_at: "2026-12-01T00:00:00Z", access_until: "2027-01-31T00:00:00Z" });
  const early = (h: number) => new Date(at.getTime() - h * 3600e3).toISOString();
  const hist = [sent("welcome", "welcome", early(200)), sent("sig:a", "loss", early(6)), { ...sent("sig:b", "loss", early(5)), status: "folded" }];
  const rs = [res("a", "loss", -20, early(6)), res("b", "loss", -15, early(5))];
  const out = plan(at, g, hist, rs, []).filter((p) => p.slot.startsWith("day:"));
  assert.deepEqual([out[0].kind, out[0].vars.signed], ["day_down", "-35"]);
  const plain = plan(at, guest({ claimed_at: "2026-12-01T00:00:00Z", access_until: "2026-12-05T00:00:00Z" }), [sent("welcome", "welcome", early(200)), sent("expired:2026-12-05T00:00:00Z", "expired", early(100))], [], []);
  assert.deepEqual(plain.map((p) => [p.kind, p.status]), [["evening", "skipped"]]);
});

test("expired push once, stall after 12 hours, finished once", () => {
  const now = new Date("2026-12-17T15:00:00Z");     // 10 am, access ended at 7 am
  const hist = [sent("welcome", "welcome", "2026-12-14T12:01:00Z")];
  assert.ok(plan(now, guest(), hist, [], []).some((p) => p.kind === "expired"));
  assert.ok(!plan(now, guest(), [...hist, sent("expired:2026-12-17T12:00:00Z", "expired", "2026-12-17T14:00:00Z")], [], []).some((p) => p.kind === "expired"));

  const during = new Date("2026-12-16T16:00:00Z"); // 11 am, during access
  const paused = { video_id: "v1", title: "Leson 1", position_sec: 1200, updated_at: "2026-12-15T22:00:00Z", finished_at: null };
  const stall = plan(during, guest(), hist, [], [paused]);
  assert.deepEqual(stall.map((p) => [p.kind, p.route, p.vars.video]), [["stall", "/v/v1", "Leson 1"]]);
  assert.equal(plan(during, guest(), [...hist, sent(stall[0].slot, "stall", "2026-12-16T15:00:00Z")], [], [paused]).length, 0);
  assert.equal(plan(during, guest(), hist, [], [{ ...paused, updated_at: "2026-12-16T10:00:00Z" }]).length, 0);

  const fin = { ...paused, finished_at: "2026-12-16T15:30:00Z" };
  assert.deepEqual(plan(during, guest(), hist, [], [fin]).map((p) => p.kind), ["finished"]);
  assert.equal(plan(during, guest(), [...hist, sent("finished:v1", "finished", "2026-12-16T15:31:00Z")], [], [fin]).length, 0);
});

test("a guest who ignores four nudges in a row gets no morning push", () => {
  let found = false;
  for (let d = 14; d <= 31 && !found; d++) {
    const date = `2026-12-${d}`, m = slotMinute("u1", date, "morning");
    if (m === null) continue;
    found = true;
    const at = new Date(Date.parse(`${date}T00:00:00-05:00`) + (m + 1) * 60_000);
    const g = guest({ claimed_at: "2026-12-01T00:00:00Z", access_until: "2027-01-31T00:00:00Z" });
    const ago = (h: number) => new Date(at.getTime() - h * 3600e3).toISOString();
    const nudges = [10, 22, 34, 46].map((h, i) => sent(`n${i}`, "evening", ago(h)));
    const hist = [sent("welcome", "welcome", ago(300)), ...nudges];
    assert.deepEqual(plan(at, g, hist, [], []).map((p) => p.status), ["skipped"]);
    nudges[1].opened_at = ago(21);
    assert.deepEqual(plan(at, g, hist, [], []).map((p) => p.status), ["send"]);
  }
  assert.ok(found);
});

test("friday's weekly recap is never lost: not on a skipped evening, not after a result push", () => {
  const g = guest({ claimed_at: "2026-11-01T00:00:00Z", access_until: "2027-03-31T00:00:00Z" });
  let checked = 0;
  for (let w = 0; w < 30 && checked < 2; w++) {
    const date = new Date(Date.UTC(2026, 11, 18 + w * 7)).toISOString().slice(0, 10);   // Fridays
    if (slotMinute("u1", date, "evening") !== null) continue;                          // only the skipped evenings
    checked++;
    const start = Date.parse(`${date}T19:00:00-05:00`);
    const sends = [];
    for (let m = 0; m < 120; m += 5) {
      const at = new Date(start + m * 60_000);
      const rs = [res(`w${w}`, "win", 40, new Date(at.getTime() - 30 * 3600e3).toISOString())];
      sends.push(...plan(at, g, [sent("welcome", "welcome", "2026-11-01T00:01:00Z")], rs, []).filter((p) => p.kind === "weekly_up"));
    }
    assert.ok(sends.length > 0, `weekly recap planned on ${date}`);
  }
  assert.equal(checked, 2);

  const { at } = eveningOn(5);
  const rs = [res("w1", "win", 80, new Date(at.getTime() - 30 * 3600e3).toISOString())];
  const justSent = [sent("welcome", "welcome", "2026-11-01T00:01:00Z"), sent("sig:x", "win", new Date(at.getTime() - 10 * 60_000).toISOString())];
  assert.deepEqual(plan(at, g, justSent, rs, []).filter((p) => p.slot.startsWith("day:")), []);           // waits, nothing recorded
  const later = new Date(at.getTime() + 25 * 60_000);
  assert.deepEqual(plan(later, g, justSent, rs, []).filter((p) => p.slot.startsWith("day:")).map((p) => p.kind), ["weekly_up"]);
});

test("a link copied from bunny's dashboard with a token in it is cleaned before signing", async () => {
  const copied = "https://vz-1.b-cdn.net/bcdn_token=abc&expires=1797868806&token_path=%2Fv1%2F/v1/playlist.m3u8";
  assert.equal(cleanHlsUrl(copied), "https://vz-1.b-cdn.net/v1/playlist.m3u8");
  assert.equal(cleanHlsUrl("https://vz-1.b-cdn.net/v1/playlist.m3u8?token=x&expires=1"), "https://vz-1.b-cdn.net/v1/playlist.m3u8");
  const signed = await signedVideoUrl(copied, "k", 1000, 3600);
  assert.match(signed, /^https:\/\/vz-1\.b-cdn\.net\/bcdn_token=HS256-[\w-]+&token_path=%2Fv1%2F&expires=4600\/v1\/playlist\.m3u8$/);
});
