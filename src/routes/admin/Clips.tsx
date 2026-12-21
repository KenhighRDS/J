// Admin › Clips: cut a 1–90 second piece of a guest video into a reel/story MP4 (vertical Fit, square or wide) with the
// J logo top-left. The cut runs on GitHub Actions; this page marks the range, previews the framing and lists the clips.
import { useCallback, useEffect, useRef, useState } from "react";
import type Hls from "hls.js";
import { Card, Empty, Notice, Spinner } from "../../components/ui";
import { supabase } from "../../lib/supabase";
import { nativeHls } from "../../lib/hls";
import {
  clipSource, deleteClip, fillBox, listClips, makeClip, parseStamp, rangeProblem, stamp, MAX_CLIP_SEC, MIN_CROP, SHAPE_INFO,
  type ClipRow, type Crop, type Shape,
} from "../../lib/clips";

interface VideoItem { id: string; title: string; active: boolean }
const SHAPES = Object.keys(SHAPE_INFO) as Shape[];
const STATUS: Record<ClipRow["status"], string> = { waiting: "Waiting", making: "Making", ready: "Ready", failed: "Failed" };

export function AdminClips({ preview }: { preview?: { videos: VideoItem[]; clips: ClipRow[]; canMake: boolean } }) {
  const [videos, setVideos] = useState<VideoItem[] | null>(preview?.videos ?? null);
  const [videoId, setVideoId] = useState<string>("");
  const [clips, setClips] = useState<ClipRow[] | null>(preview?.clips ?? null);
  const [canMake, setCanMake] = useState(preview?.canMake ?? true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (preview) return;
    try { const r = await listClips(); setClips(r.clips); setCanMake(r.can_make); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not load the clips" }); }
  }, [preview]);

  useEffect(() => {
    if (preview) return;
    void supabase.rpc("admin_guest_videos").then(({ data, error }) => {
      if (error) { setMsg({ ok: false, text: error.message }); return; }
      const list = (data ?? []) as VideoItem[];
      setVideos(list);
      setVideoId((cur) => cur || list[0]?.id || "");
    });
    void reload();
  }, [preview, reload]);
  useEffect(() => { if (preview && !videoId && preview.videos[0]) setVideoId(preview.videos[0].id); }, [preview, videoId]);

  // while a clip is being made, check every 5 seconds
  const unfinished = clips?.some((c) => c.status === "waiting" || c.status === "making") ?? false;
  useEffect(() => {
    if (!unfinished || preview) return;
    const t = window.setInterval(() => void reload(), 5000);
    return () => window.clearInterval(t);
  }, [unfinished, preview, reload]);

  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key); setMsg(null);
    try { await fn(); if (ok) setMsg({ ok: true, text: ok }); await reload(); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Failed" }); }
    setBusy(null);
  };

  if (!videos) return <div className="grid place-items-center py-16"><Spinner /></div>;
  if (!videos.length) return <Empty title="No videos yet" body="Add a guest video in Guests › Videos, then come back to cut clips from it." />;

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
      <Cutter key={videoId} videos={videos} videoId={videoId} onVideo={setVideoId} canMake={canMake} busy={busy === "make"} preview={!!preview}
        onMake={(start, end, shape, crop) => act("make", () => makeClip(videoId, start, end, shape, crop), "Clip started. It is usually ready in 1 to 3 minutes.")} />
      <section aria-labelledby="clips-title" className="space-y-3">
        <h2 id="clips-title" className="text-[17px] font-semibold">Clips</h2>
        {msg && <Notice tone={msg.ok ? "ok" : "warn"}>{msg.text}</Notice>}
        {!canMake && <Notice tone="warn">Clips are not set up yet. Save a GitHub token as the Supabase secret GITHUB_DISPATCH_TOKEN (see docs/clips.md).</Notice>}
        {!clips ? <div className="grid place-items-center py-10"><Spinner /></div>
          : !clips.length ? <p className="text-[14px] text-muted">No clips yet. Mark a start and an end on the video, pick a shape, then press Make clip.</p>
          : <ul className="space-y-2">{clips.map((c) => (
              <ClipItem key={c.id} c={c} busy={busy === c.id}
                onDelete={() => act(c.id, () => deleteClip(c.id))}
                onRetry={() => act(c.id, async () => { await makeClip(c.video_id, c.start, c.end, c.shape, c.crop); await deleteClip(c.id); }, "Clip started again.")} />
            ))}</ul>}
        <p className="text-[13px] text-muted">Clips are removed 7 days after they are made.</p>
      </section>
    </div>
  );
}

function Cutter({ videos, videoId, onVideo, canMake, busy, preview, onMake }: {
  videos: VideoItem[]; videoId: string; onVideo: (id: string) => void; canMake: boolean; busy: boolean; preview: boolean;
  onMake: (start: number, end: number, shape: Shape, crop: Crop | null) => void;
}) {
  const el = useRef<HTMLVideoElement | null>(null);
  const hls = useRef<Hls | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [dur, setDur] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [start, setStart] = useState<number | null>(null);
  const [end, setEnd] = useState<number | null>(null);
  const [shape, setShape] = useState<Shape>("vertical");
  const [loop, setLoop] = useState(false);
  const [crop, setCrop] = useState<Crop | null>(null);
  const frame = () => ({ w: el.current?.videoWidth || 1920, h: el.current?.videoHeight || 1080 });
  const ratio = SHAPE_INFO[shape].w / SHAPE_INFO[shape].h;
  const fillScreen = () => { const f = frame(); setCrop((c) => fillBox(c ?? { x: 0, y: 0, w: 1, h: 1 }, ratio, f.w, f.h)); };

  // load the video
  useEffect(() => {
    if (preview || !videoId) { setState("ready"); return; }
    let gone = false;
    (async () => {
      try {
        const src = await clipSource(videoId);
        const v = el.current;
        if (gone || !v) return;
        if (src.duration) setDur(src.duration);
        if (nativeHls(v)) { v.src = src.url; }
        else {
          const { default: HlsJs } = await import("hls.js");
          if (!HlsJs.isSupported()) throw new Error("This browser can't play the video.");
          const h = new HlsJs({ maxBufferLength: 20 });
          h.on(HlsJs.Events.ERROR, (_e, data) => { if (data.fatal) { setState("error"); setError("The video couldn't load. Pick it again in a moment."); } });
          h.loadSource(src.url); h.attachMedia(v); hls.current = h;
        }
        setState("ready");
      } catch (e) { if (!gone) { setState("error"); setError(e instanceof Error ? e.message : "The video couldn't load."); } }
    })();
    return () => { gone = true; hls.current?.destroy(); hls.current = null; };
  }, [videoId, preview]);

  const seek = useCallback((t: number) => {
    const v = el.current; if (!v) return;
    const max = dur ?? v.duration ?? 0;
    v.currentTime = Math.max(0, Math.min(Number.isFinite(max) && max > 0 ? max : t, t));
    setNow(v.currentTime);
  }, [dur]);
  const toggle = useCallback(() => { const v = el.current; if (!v) return; if (v.paused) void v.play(); else v.pause(); }, []);
  const markStart = useCallback(() => { const t = round(el.current?.currentTime ?? 0); setStart(t); setEnd((e) => (e != null && e > t && e - t <= MAX_CLIP_SEC ? e : Math.min(t + 15, dur ?? t + 15))); }, [dur]);
  const markEnd = useCallback(() => { const t = round(el.current?.currentTime ?? 0); setEnd(t); setStart((s) => (s != null && s < t ? s : Math.max(0, t - 15))); }, []);
  const playLoop = useCallback(() => {
    if (start == null || end == null) return;
    setLoop((on) => { const v = el.current; if (!on && v) { v.currentTime = start; void v.play(); } else v?.pause(); return !on; });
  }, [start, end]);

  // keep the loop inside the marks
  const onTime = () => {
    const v = el.current; if (!v) return;
    setNow(v.currentTime);
    if (loop && start != null && end != null && (v.currentTime >= end || v.currentTime < start - 0.3)) v.currentTime = start;
  };

  // keys: Space play/pause, I start, O end, P loop, arrows 1 s (Shift 0.1 s)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, [contenteditable=true]") || e.metaKey || e.ctrlKey || e.altKey)) return;
      const v = el.current; if (!v) return;
      const k = e.key.toLowerCase();
      if (k === " " && !t?.closest("button")) { e.preventDefault(); toggle(); }
      else if (k === "i") markStart();
      else if (k === "o") markEnd();
      else if (k === "p") playLoop();
      else if (k === "arrowleft" || k === "arrowright") { e.preventDefault(); seek(v.currentTime + (k === "arrowleft" ? -1 : 1) * (e.shiftKey ? 0.1 : 1)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, markStart, markEnd, playLoop, seek]);

  const length = start != null && end != null ? end - start : null;
  const problem = start == null || end == null ? "Mark a start and an end." : rangeProblem(start, end, dur);
  const over = length != null && length > MAX_CLIP_SEC;
  const total = dur ?? 0;

  return (
    <Card className="min-w-0 space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="clip-video" className="text-[14px] text-muted">Video</label>
        <select id="clip-video" value={videoId} onChange={(e) => onVideo(e.target.value)}
          className="focus-ring h-10 min-w-0 flex-1 rounded-[12px] border border-border bg-surface-2 px-3 text-[15px]">
          {videos.map((v) => <option key={v.id} value={v.id}>{v.title}{v.active ? "" : " (hidden from guests)"}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 space-y-3">
          <div className="relative overflow-hidden rounded-[14px] bg-black">
            <video ref={el} className="aspect-video w-full bg-black" playsInline controls={false}
              onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d) && d > 0) setDur(d); }}
              onTimeUpdate={onTime} onSeeked={onTime} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onClick={toggle} />
            {crop && <CropBox video={el} crop={crop} onChange={setCrop} />}
            {state === "loading" && <div className="absolute inset-0 grid place-items-center"><Spinner /></div>}
            {state === "error" && <div className="absolute inset-0 grid place-items-center p-6 text-center text-[14px] text-muted">{error}</div>}
          </div>
          <Timeline total={total} now={now} start={start} end={end} onSeek={seek} />
          <div className="flex flex-wrap items-center gap-2">
            <Small onClick={toggle} aria-label={playing ? "Pause (Space)" : "Play (Space)"}>{playing ? "Pause" : "Play"}</Small>
            <Small onClick={() => seek(now - 1)} aria-label="Back 1 second (Left arrow)">−1 s</Small>
            <Small onClick={() => seek(now + 1)} aria-label="Forward 1 second (Right arrow)">+1 s</Small>
            <span className="tabular ml-auto text-[14px] text-muted">{stamp(now)}{total ? ` / ${stamp(total)}` : ""}</span>
          </div>
        </div>
        <ShapePreview video={el} shape={shape} crop={crop} now={now} />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Mark label="Start" hotkey="I" value={start} onSet={markStart} onChange={(t) => { setStart(t); }} onJump={() => start != null && seek(start)} />
        <Mark label="End" hotkey="O" value={end} onSet={markEnd} onChange={(t) => { setEnd(t); }} onJump={() => end != null && seek(end)} />
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[13px] text-muted">Clip length</p>
          <p className={`tabular text-[28px] font-semibold leading-tight ${over ? "text-sell" : ""}`} aria-live="polite">
            {length != null && length > 0 ? stamp(length) : "0:00.0"}<span className="text-[16px] font-normal text-muted"> / 1:30</span>
          </p>
        </div>
        <fieldset className="space-y-1.5">
          <legend className="text-[13px] text-muted">Shape</legend>
          <div className="inline-flex flex-wrap rounded-[12px] border border-border p-1">
            {SHAPES.map((s) => (
              <label key={s} className={`focus-within:ring-2 focus-within:ring-white/60 flex cursor-pointer items-center gap-2 rounded-[9px] px-3 py-1.5 text-[14px] ${shape === s ? "bg-surface-2 text-text" : "text-muted"}`}>
                <input type="radio" name="clip-shape" value={s} checked={shape === s} onChange={() => setShape(s)} className="sr-only" />
                <ShapeGlyph shape={s} />{SHAPE_INFO[s].label} <span className="text-muted">{SHAPE_INFO[s].ratio}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="text-[13px] text-muted">Picture</legend>
          <div className="inline-flex flex-wrap rounded-[12px] border border-border p-1">
            {([["whole", "Whole picture"], ["part", "Part of it"]] as const).map(([k, label]) => (
              <label key={k} className={`focus-within:ring-2 focus-within:ring-white/60 flex cursor-pointer items-center rounded-[9px] px-3 py-1.5 text-[14px] ${(k === "part") === !!crop ? "bg-surface-2 text-text" : "text-muted"}`}>
                <input type="radio" name="clip-picture" value={k} checked={(k === "part") === !!crop} className="sr-only"
                  onChange={() => { if (k === "whole") setCrop(null); else fillScreen(); }} />{label}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      {crop && (
        <div className="flex flex-wrap items-center gap-2 rounded-[14px] border border-border p-3">
          <p className="mr-auto min-w-[12rem] flex-1 text-[14px] text-muted">Drag the box on the video to move it, drag a corner to resize it. Only the inside goes in the clip.</p>
          <Small onClick={fillScreen}>Fill the screen</Small>
          <Small tone="quiet" onClick={() => setCrop(null)}>Whole picture</Small>
        </div>
      )}

      {problem && start != null && end != null && <p className="text-[14px] text-sell" role="status">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={playLoop} disabled={start == null || end == null || !!problem}
          className="focus-ring inline-flex h-12 items-center rounded-[14px] border border-border px-5 text-[15px] disabled:opacity-40">
          {loop ? "Stop preview" : "Preview loop"} <kbd className="ml-2 text-[12px] text-muted">P</kbd>
        </button>
        <button type="button" disabled={!!problem || !canMake || busy} onClick={() => start != null && end != null && onMake(start, end, shape, crop)}
          className="focus-ring chrome-bg inline-flex h-12 items-center rounded-[14px] px-6 text-[15px] font-medium text-black transition active:scale-[0.98] disabled:opacity-40">
          {busy ? <Spinner /> : "Make clip"}
        </button>
      </div>
      <p className="text-[13px] text-muted">Keys: Space plays or pauses, I sets the start, O sets the end, P previews the loop, the arrow keys move 1 second (with Shift, 0.1 second).</p>
    </Card>
  );
}

/** The whole video as a bar: the marked piece, the playhead; click or drag to seek. */
function Timeline({ total, now, start, end, onSeek }: { total: number; now: number; start: number | null; end: number | null; onSeek: (t: number) => void }) {
  const bar = useRef<HTMLDivElement | null>(null);
  const pct = (t: number) => (total > 0 ? `${Math.max(0, Math.min(100, (t / total) * 100))}%` : "0%");
  const at = (x: number) => { const r = bar.current?.getBoundingClientRect(); if (r && total) onSeek(((x - r.left) / r.width) * total); };
  return (
    <div ref={bar} role="slider" tabIndex={-1} aria-label="Position in the video" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(now)} aria-valuetext={stamp(now)}
      className="relative h-9 cursor-pointer touch-none select-none"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); at(e.clientX); }}
      onPointerMove={(e) => { if (e.buttons === 1) at(e.clientX); }}>
      <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-surface-2" />
      {start != null && end != null && end > start && (
        <div className="chrome-bg absolute top-1/2 h-3 -translate-y-1/2 rounded-[3px] opacity-80" style={{ left: pct(start), width: `max(3px, calc(${pct(end)} - ${pct(start)}))` }} />
      )}
      <div className="absolute top-0 h-full w-0.5 -translate-x-1/2 rounded-full bg-text" style={{ left: pct(now) }} />
    </div>
  );
}

function Mark({ label, hotkey, value, onSet, onChange, onJump }: { label: string; hotkey: string; value: number | null; onSet: () => void; onChange: (t: number) => void; onJump: () => void }) {
  const [text, setText] = useState(value == null ? "" : stamp(value));
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(value == null ? "" : stamp(value)); setBad(false); }, [value]);
  const id = `mark-${label.toLowerCase()}`;
  const commit = () => { if (!text.trim()) return; const t = parseStamp(text); if (t == null) { setBad(true); return; } onChange(round(t)); };
  return (
    <div className="rounded-[14px] border border-border p-3">
      <label htmlFor={id} className="text-[13px] text-muted">{label}</label>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <input id={id} value={text} inputMode="decimal" placeholder="m:ss.s" aria-invalid={bad}
          onChange={(e) => { setText(e.target.value); setBad(false); }} onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") { commit(); (e.target as HTMLInputElement).blur(); } }}
          className={`focus-ring tabular h-10 w-28 min-w-0 rounded-[10px] border bg-surface-2 px-2.5 text-[16px] ${bad ? "border-sell" : "border-border"}`} />
        <Small onClick={onSet}>Set to now <kbd className="ml-1.5 text-[12px] text-muted">{hotkey}</kbd></Small>
        <Small tone="quiet" onClick={onJump} disabled={value == null}>Go</Small>
      </div>
      <div className="mt-2 flex gap-1.5">
        {([-1, -0.1, 0.1, 1] as const).map((d) => (
          <Small key={d} tone="quiet" disabled={value == null} onClick={() => value != null && onChange(round(Math.max(0, value + d)))} aria-label={`${label} ${d > 0 ? "plus" : "minus"} ${Math.abs(d)} second`}>
            {d > 0 ? "+" : "−"}{Math.abs(d)}
          </Small>
        ))}
      </div>
    </div>
  );
}

/** How the clip will be framed: the current frame drawn the way the cut will draw it, with the logo. */
function ShapePreview({ video, shape, crop, now }: { video: React.RefObject<HTMLVideoElement | null>; shape: Shape; crop: Crop | null; now: number }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const logo = useRef<HTMLImageElement | null>(null);
  const info = SHAPE_INFO[shape];
  const H = 240, W = Math.round((H * info.w) / info.h);
  const [ready, setReady] = useState(0);
  useEffect(() => {   // draw as soon as the first frame is there, and after each seek
    const v = video.current; if (!v) return;
    const bump = () => setReady((n) => n + 1);
    v.addEventListener("loadeddata", bump); v.addEventListener("seeked", bump);
    return () => { v.removeEventListener("loadeddata", bump); v.removeEventListener("seeked", bump); };
  }, [video]);
  useEffect(() => {
    const c = canvas.current, v = video.current, ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
    if (!v || v.readyState < 2 || !v.videoWidth) return;
    // the part of the frame that goes in the clip (all of it, or the crop box)
    const part = crop ?? { x: 0, y: 0, w: 1, h: 1 };
    const sx = part.x * v.videoWidth, sy = part.y * v.videoHeight, vw = part.w * v.videoWidth, vh = part.h * v.videoHeight;
    try {
      if (shape !== "wide" || crop) {
        const cover = Math.max(W / vw, H / vh);
        ctx.save(); ctx.filter = "blur(8px) brightness(0.88) saturate(0.9)";
        ctx.drawImage(v, sx, sy, vw, vh, (W - vw * cover) / 2, (H - vh * cover) / 2, vw * cover, vh * cover); ctx.restore();
      }
      const fit = Math.min(W / vw, H / vh);
      ctx.drawImage(v, sx, sy, vw, vh, (W - vw * fit) / 2, (H - vh * fit) / 2, vw * fit, vh * fit);
      const l = logo.current, scale = W / info.w;
      if (l?.complete) { const lw = (shape === "wide" ? 80 : shape === "square" ? 64 : 72) * scale, m = (shape === "square" ? 40 : 48) * scale; ctx.drawImage(l, m, m, lw, (lw * l.naturalHeight) / l.naturalWidth); }
    } catch { /* a frame that cannot be drawn yet */ }
  }, [video, shape, crop, now, ready, W, H, info.w]);
  return (
    <figure className="flex flex-col items-center gap-2 xl:w-[180px]">
      <img ref={logo} src="/icons/clip-logo.png" alt="" hidden />
      <canvas ref={canvas} width={W} height={H} className="rounded-[10px] border border-border bg-black" style={{ width: Math.round(W * Math.min(1, 170 / W)), height: Math.round(H * Math.min(1, 170 / W)) }}
        role="img" aria-label={`${info.label} ${info.ratio} framing of the current frame`} />
      <figcaption className="text-center text-[12px] text-muted">{info.label} {info.ratio}<br />{info.w}×{info.h}</figcaption>
    </figure>
  );
}

/** The crop box over the player: drag inside to move, drag a corner to resize. Fractions of the picture, so it lines
 *  up with the picture even when the player letterboxes it. */
function CropBox({ video, crop, onChange }: { video: React.RefObject<HTMLVideoElement | null>; crop: Crop; onChange: (c: Crop) => void }) {
  const drag = useRef<{ mode: "move" | "nw" | "ne" | "sw" | "se"; x: number; y: number; c: Crop } | null>(null);
  const [rect, setRect] = useState({ left: 0, top: 0, width: 0, height: 0 });
  useEffect(() => {   // where the picture sits inside the player
    const v = video.current; if (!v) return;
    const place = () => {
      const ew = v.clientWidth, eh = v.clientHeight, ar = (v.videoWidth || 16) / (v.videoHeight || 9);
      const [w, h] = ew / eh > ar ? [eh * ar, eh] : [ew, ew / ar];
      setRect({ left: (ew - w) / 2, top: (eh - h) / 2, width: w, height: h });
    };
    place();
    const ro = new ResizeObserver(place); ro.observe(v);
    v.addEventListener("loadedmetadata", place);
    return () => { ro.disconnect(); v.removeEventListener("loadedmetadata", place); };
  }, [video]);
  const start = (mode: "move" | "nw" | "ne" | "sw" | "se") => (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, x: e.clientX, y: e.clientY, c: crop };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || !rect.width) return;
    const dx = (e.clientX - d.x) / rect.width, dy = (e.clientY - d.y) / rect.height;
    let { x, y, w, h } = d.c;
    if (d.mode === "move") { x = clamp(x + dx, 0, 1 - w); y = clamp(y + dy, 0, 1 - h); }
    else {
      if (d.mode.includes("w")) { const nx = clamp(x + dx, 0, x + w - MIN_CROP); w += x - nx; x = nx; }
      if (d.mode.includes("e")) w = clamp(w + dx, MIN_CROP, 1 - x);
      if (d.mode.includes("n")) { const ny = clamp(y + dy, 0, y + h - MIN_CROP); h += y - ny; y = ny; }
      if (d.mode.includes("s")) h = clamp(h + dy, MIN_CROP, 1 - y);
    }
    onChange({ x, y, w, h });
  };
  const end = () => { drag.current = null; };
  const pct = (n: number) => `${n * 100}%`;
  return (
    <div className="pointer-events-none absolute overflow-hidden" style={rect}>
      <div role="group" aria-label="Crop box" onPointerDown={start("move")} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
        className="pointer-events-auto absolute cursor-move touch-none border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
        style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }}>
        {(["nw", "ne", "sw", "se"] as const).map((k) => (
          <span key={k} onPointerDown={start(k)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
            className={`absolute h-4 w-4 touch-none rounded-[3px] border-2 border-black bg-white ${k[0] === "n" ? "-top-2" : "-bottom-2"} ${k[1] === "w" ? "-left-2" : "-right-2"} ${k === "nw" || k === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"}`} />
        ))}
      </div>
    </div>
  );
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function ClipItem({ c, busy, onDelete, onRetry }: { c: ClipRow; busy: boolean; onDelete: () => void; onRetry: () => void }) {
  const tone = c.status === "ready" ? "text-buy" : c.status === "failed" ? "text-sell" : "text-muted";
  return (
    <li className="rounded-[14px] border border-border bg-surface p-3">
      <div className="flex items-start gap-3">
        <ShapeGlyph shape={c.shape} big />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-medium">{c.title}</p>
          <p className="tabular text-[13px] text-muted">{stamp(c.start)} to {stamp(c.end)}, {SHAPE_INFO[c.shape].label.toLowerCase()} {SHAPE_INFO[c.shape].ratio}{c.crop ? ", cropped" : ""}</p>
          <p className={`text-[13px] ${tone}`}>
            {(c.status === "waiting" || c.status === "making") && <Spinner className="mr-1.5 inline-block h-3 w-3 align-[-1px]" />}
            {STATUS[c.status]}{c.status === "ready" && c.size ? `, ${(c.size / 1048576).toFixed(1)} MB` : ""}
            {c.status === "ready" && <span className="text-muted">, removed {new Date(c.expires_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>}
          </p>
          {c.status === "failed" && c.error && <p className="mt-1 break-words text-[13px] text-muted">{c.error}</p>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {c.status === "ready" && c.download && (
          <a href={c.download} download={c.file_name} className="focus-ring chrome-bg inline-flex h-9 items-center rounded-[12px] px-3.5 text-[14px] font-medium text-black">Download</a>
        )}
        {c.status === "failed" && <Small onClick={onRetry} busy={busy}>Try again</Small>}
        <Small tone="danger" onClick={onDelete} busy={busy}>Delete</Small>
      </div>
    </li>
  );
}

function ShapeGlyph({ shape, big }: { shape: Shape; big?: boolean }) {
  const { w, h } = SHAPE_INFO[shape];
  const box = big ? 28 : 14, s = box / Math.max(w, h);
  return (
    <span aria-hidden className="inline-grid shrink-0 place-items-center" style={{ width: box, height: box }}>
      <span className="rounded-[2px] border-[1.5px] border-current" style={{ width: Math.round(w * s), height: Math.round(h * s) }} />
    </span>
  );
}

function Small({ children, tone = "ghost", busy, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "ghost" | "quiet" | "danger"; busy?: boolean }) {
  const look = { ghost: "border border-border text-text", quiet: "text-muted hover:text-text", danger: "border border-sell/50 text-sell" }[tone];
  return <button type="button" disabled={busy || rest.disabled} className={`focus-ring inline-flex h-9 items-center justify-center rounded-[12px] px-3 text-[14px] transition active:scale-[0.98] disabled:opacity-40 ${look}`} {...rest}>{busy ? "…" : children}</button>;
}

const round = (t: number) => Math.round(t * 10) / 10;
