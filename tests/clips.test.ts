import { test } from "node:test";
import assert from "node:assert/strict";
import { rangeProblem, clipFileName, playlistDuration, lowestVariant, mp4Beside, originalBeside, clock } from "../supabase/functions/_shared/clips/clips.ts";

test("a clip lasts 1 to 90 seconds and stays inside the video", () => {
  assert.equal(rangeProblem(600, 690), null);
  assert.equal(rangeProblem(0, 1), null);
  assert.match(rangeProblem(600, 705) ?? "", /1:45, over the 1:30 limit/);
  assert.match(rangeProblem(600, 600.5) ?? "", /at least 1 second/);
  assert.match(rangeProblem(30, 20) ?? "", /after the start/);
  assert.match(rangeProblem(-1, 20) ?? "", /before the video begins/);
  assert.match(rangeProblem(NaN, 20) ?? "", /Mark a start/);
  assert.match(rangeProblem(4660, 4700, 4670) ?? "", /past the end/);
  assert.equal(rangeProblem(4600, 4670.3, 4670), null, "half a second of slack for rounding");
  assert.equal(rangeProblem(600, 690, null), null, "unknown length is not an error");
});

test("clip files are named after the video, the start and the shape", () => {
  assert.equal(clipFileName("he1kyo", 750, "vertical"), "he1kyo-12m30s-vertical.mp4");
  assert.equal(clipFileName("Lesson 2: Kijan pou trade!", 5.9, "square"), "lesson-2-kijan-pou-trade-0m05s-square.mp4");
  assert.equal(clipFileName("Lekòl", 3725, "wide"), "lekol-1h2m05s-wide.mp4");
  assert.equal(clipFileName("???", 0, "wide"), "clip-0m00s-wide.mp4");
  assert.equal(clock(90), "1:30");
});

test("the video's length comes from its smallest rendition", () => {
  const master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\n720p/video.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=426x240\n240p/video.m3u8\n";
  const signed = "https://vz.b-cdn.net/bcdn_token=HS256-x&token_path=%2Fabc%2F&expires=9/abc/playlist.m3u8";
  assert.equal(lowestVariant(master, signed), "https://vz.b-cdn.net/bcdn_token=HS256-x&token_path=%2Fabc%2F&expires=9/abc/240p/video.m3u8");
  assert.equal(lowestVariant("#EXTM3U\n", signed), null);
  assert.equal(playlistDuration("#EXTM3U\n#EXTINF:4.000,\nvideo0.ts\n#EXTINF:4.000,\nvideo1.ts\n#EXTINF:2.52,\nvideo2.ts\n#EXT-X-ENDLIST"), 10.52);
});

test("the MP4 sits next to the playlist", () => {
  assert.equal(mp4Beside("https://vz.b-cdn.net/abc/playlist.m3u8", 1080), "https://vz.b-cdn.net/abc/play_1080p.mp4");
  assert.equal(originalBeside("https://vz.b-cdn.net/abc/playlist.m3u8"), "https://vz.b-cdn.net/abc/original");
});

test("time fields read and write m:ss.s", async () => {
  const { stamp, parseStamp } = await import("../src/lib/clipTime.ts");
  assert.equal(stamp(754.33), "12:34.3");
  assert.equal(stamp(5), "0:05.0");
  assert.equal(stamp(3725), "1:02:05.0");
  assert.equal(parseStamp("12:34.5"), 754.5);
  assert.equal(parseStamp("1:02:05"), 3725);
  assert.equal(parseStamp("95.5"), 95.5);
  assert.equal(parseStamp(" 0:07 "), 7);
  assert.equal(parseStamp("1:75"), null);
  assert.equal(parseStamp("abc"), null);
  assert.equal(parseStamp(""), null);
});

test("a crop box stays inside the picture and is not a sliver", async () => {
  const { cropProblem, cropArg, fillBox } = await import("../supabase/functions/_shared/clips/clips.ts");
  assert.equal(cropProblem(null), null);
  assert.equal(cropProblem({ x: 0.4, y: 0.3, w: 0.3, h: 0.7 }), null);
  assert.match(cropProblem({ x: 0.8, y: 0, w: 0.3, h: 1 }) ?? "", /outside/);
  assert.match(cropProblem({ x: -0.1, y: 0, w: 0.3, h: 1 }) ?? "", /outside/);
  assert.match(cropProblem({ x: 0, y: 0, w: 0.05, h: 1 }) ?? "", /too small/);
  assert.match(cropProblem({ x: 0, y: 0, w: NaN, h: 1 }) ?? "", /not valid/);
  assert.equal(cropArg({ x: 0.4, y: 0.25, w: 1 / 3, h: 0.75 }), "0.4000:0.2500:0.3333:0.7500");
  assert.equal(cropArg(null), "");
});

test("fill the screen snaps the box to the shape, centred inside it", async () => {
  const { fillBox } = await import("../supabase/functions/_shared/clips/clips.ts");
  // whole 1920x1080 frame to 9:16 → a full-height strip 607.5 px wide in the middle
  const v = fillBox({ x: 0, y: 0, w: 1, h: 1 }, 9 / 16, 1920, 1080);
  assert.ok(Math.abs(v.w * 1920 - 607.5) < 0.01 && v.h === 1 && Math.abs(v.x - (1 - v.w) / 2) < 1e-9);
  // a tall box to 1:1 → full width, centred vertically
  const s = fillBox({ x: 0.5, y: 0, w: 0.25, h: 1 }, 1, 1920, 1080);
  assert.ok(Math.abs(s.w - 0.25) < 1e-9 && Math.abs(s.h * 1080 - 480) < 0.01 && Math.abs(s.y - (1 - s.h) / 2) < 1e-9);
});
