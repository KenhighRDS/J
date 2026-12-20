// The guest video player: HLS from Bunny through a link that expires, resume where they stopped, no download, no
// picture-in-picture, the guest's name drifting faintly over the picture, and on the Android app FLAG_SECURE with
// screenshot / recording detection (an attempt removes the access).
import { useCallback, useEffect, useRef, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import type Hls from "hls.js";
import { Spinner } from "../../components/ui";
import { clock, JSecure, reportCapture, saveProgress, videoLink, videoThumbs, type GuestMe } from "../../lib/guest";
import { isAndroidNative, isIOSDevice, isNative } from "../../lib/platform";
import { useWatchReady } from "./Videos";

const SAVE_EVERY_MS = 15_000;
const HIDE_CONTROLS_MS = 3_000;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Player({ me, reload }: { me: GuestMe; reload: () => Promise<void> }) {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const video = me.videos.find((v) => v.id === id);
  const gate = useWatchReady(me, reload);
  const el = useRef<HTMLVideoElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const hls = useRef<Hls | null>(null);
  const lastSave = useRef({ at: 0, pos: -1 });
  const retried = useRef(false);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(video?.duration ?? 0);
  const [showControls, setShowControls] = useState(true);
  const [mark, setMark] = useState({ x: 12, y: 18 });
  const [poster, setPoster] = useState<string | undefined>();
  useEffect(() => { void videoThumbs().then((t) => setPoster(t[id]?.includes("thumbnail") ? t[id] : undefined)).catch(() => undefined); }, [id]);

  // where the guest is, kept outside the video element so it can still be saved after the player has closed
  const spot = useRef({ pos: 0, dur: null as number | null });
  const save = useCallback((force = false): Promise<void> => {
    const v = el.current;
    if (v && Number.isFinite(v.currentTime) && v.currentTime > 0) spot.current = { pos: v.currentTime, dur: Number.isFinite(v.duration) ? v.duration : spot.current.dur };
    const { pos, dur } = spot.current;
    if (pos < 1) return Promise.resolve();
    const now = Date.now();
    if (!force && now - lastSave.current.at < SAVE_EVERY_MS) return Promise.resolve();
    if (Math.abs(pos - lastSave.current.pos) < 1) return Promise.resolve();
    lastSave.current = { at: now, pos };
    return saveProgress(id, pos, dur).then(() => undefined, () => undefined);
  }, [id]);

  // load (and reload when the signed link runs out), resuming where the guest stopped
  const load = useCallback(async (resumeAt: number) => {
    const v = el.current;
    if (!v) return;
    setStatus("loading");
    try {
      const { url } = await videoLink(id);
      hls.current?.destroy(); hls.current = null;
      const seek = () => { if (resumeAt > 5 && (!v.duration || resumeAt < v.duration - 10)) v.currentTime = resumeAt; };
      v.addEventListener("loadedmetadata", seek, { once: true });
      if (nativeHls(v)) {
        v.src = url;
      } else {
        const { default: HlsJs } = await import("hls.js");
        if (!HlsJs.isSupported()) throw new Error("This browser can't play the video.");
        const h = new HlsJs({ maxBufferLength: 30 });
        h.on(HlsJs.Events.ERROR, (_e, data) => {
          if (!data.fatal) return;
          if (data.type === HlsJs.ErrorTypes.NETWORK_ERROR && !retried.current) { retried.current = true; void load(v.currentTime || resumeAt); return; }
          setStatus("error"); setMessage("The video stopped loading. Check your connection and try again.");
        });
        h.loadSource(url); h.attachMedia(v);
        hls.current = h;
      }
      setStatus("ready");
    } catch (e) {
      setStatus("error"); setMessage(e instanceof Error ? e.message : "The video couldn't load.");
    }
  }, [id]);

  useEffect(() => {
    if (!video || !gate.ready || me.expired) return;
    void load(video.position);
    // on leaving (back button or gesture): save the spot, then refresh the list so it reopens from there
    return () => { const saved = save(true); hls.current?.destroy(); hls.current = null; void saved.then(reload); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, gate.ready]);

  // save on leave / background
  useEffect(() => {
    const away = () => void save(true);
    const onVis = () => { if (document.visibilityState === "hidden") { void save(true); el.current?.pause(); } };
    window.addEventListener("pagehide", away);
    document.addEventListener("visibilitychange", onVis);
    return () => { window.removeEventListener("pagehide", away); document.removeEventListener("visibilitychange", onVis); };
  }, [save]);

  // Android app: no screenshots or recordings while this screen is open; an attempt ends the access
  useEffect(() => {
    if (!isAndroidNative) return;
    let handle: { remove: () => void } | null = null;
    void JSecure.setSecure({ on: true }).catch(() => undefined);
    void JSecure.addListener("capture", (e) => { el.current?.pause(); void reportCapture(e.kind).finally(() => void reload()); }).then((h) => { handle = h; });
    return () => { handle?.remove(); void JSecure.setSecure({ on: false }).catch(() => undefined); };
  }, [reload]);

  // leaving full screen (button, back gesture) hands the screen back to portrait
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) (screen.orientation as ScreenOrientation & { unlock?: () => void }).unlock?.(); };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // the watermark drifts to a new place every few seconds
  useEffect(() => {
    const t = window.setInterval(() => setMark({ x: 6 + Math.random() * 62, y: 10 + Math.random() * 70 }), 9_000);
    return () => window.clearInterval(t);
  }, []);

  // controls fade away while playing
  useEffect(() => {
    if (!playing || !showControls) return;
    const t = window.setTimeout(() => setShowControls(false), HIDE_CONTROLS_MS);
    return () => window.clearTimeout(t);
  }, [playing, showControls, time]);

  if (!video || me.expired) return <Navigate to="/" replace />;
  if (gate.notif !== null && !gate.ready) return <Navigate to="/" replace />;

  const v = el.current;
  const toggle = () => { if (!v) return; if (v.paused) void v.play().catch(() => undefined); else v.pause(); setShowControls(true); };
  const jump = (s: number) => { if (v) { v.currentTime = Math.max(0, Math.min((v.duration || 0) - 1, v.currentTime + s)); setShowControls(true); } };
  const canFullscreen = !isNative && !isIOSDevice && typeof document !== "undefined" && document.fullscreenEnabled;
  const fullscreen = async () => {
    if (document.fullscreenElement) { await document.exitFullscreen().catch(() => undefined); return; }
    await wrap.current?.requestFullscreen().catch(() => undefined);
    await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.("landscape").catch(() => undefined);
  };

  return (
    <div ref={wrap} className="fixed inset-0 z-40 flex flex-col bg-black text-text no-select" onContextMenu={(e) => e.preventDefault()}>
      <div className="relative flex-1 overflow-hidden" onClick={() => setShowControls((s) => !s)}>
        <video ref={el} className="absolute inset-0 h-full w-full object-contain" playsInline preload="metadata" poster={poster}
          disablePictureInPicture controlsList="nodownload noplaybackrate noremoteplayback" disableRemotePlayback
          x-webkit-airplay="deny" onContextMenu={(e) => e.preventDefault()}
          onError={() => { if (!hls.current) { setStatus("error"); setMessage("The video couldn't load. Try again in a moment."); } }}
          onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); void save(true); setShowControls(true); }}
          onTimeUpdate={(e) => { setTime(e.currentTarget.currentTime); if (!e.currentTarget.paused) void save(); }}
          onDurationChange={(e) => { if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration); }}
          onEnded={() => { void save(true).then(reload); }} />

        {/* faint, moving: a recording shows whose access it came from */}
        <span aria-hidden className="pointer-events-none absolute select-none whitespace-nowrap font-medium text-white/[0.13] text-[clamp(13px,2.4vw,20px)]"
          style={{ left: `${mark.x}%`, top: `${mark.y}%`, transition: reducedMotion() ? "none" : "left 8s linear, top 8s linear" }}>
          {me.name} · J
        </span>

        {status !== "ready" && (
          <div className="absolute inset-0 grid place-items-center px-8 text-center">
            {status === "loading" ? <Spinner /> : (
              <div>
                <p className="text-[15px]">{message}</p>
                <button type="button" className="focus-ring mt-4 rounded-[12px] border border-border px-4 py-2 text-[14px]" onClick={(e) => { e.stopPropagation(); retried.current = false; void load(time || video.position); }}>Try again</button>
              </div>
            )}
          </div>
        )}

        <div className={`absolute inset-0 flex flex-col justify-between bg-gradient-to-b from-black/70 via-transparent to-black/80 transition-opacity duration-300 ${showControls || !playing ? "opacity-100" : "pointer-events-none opacity-0"}`}>
          <div className="flex items-center gap-2 px-3 pt-[max(12px,env(safe-area-inset-top))]" onClick={(e) => e.stopPropagation()}>
            <button type="button" aria-label="Back to videos" className="focus-ring grid h-11 w-11 place-items-center rounded-full" onClick={() => nav("/")}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 5l-7 7 7 7" /></svg>
            </button>
            <p className="min-w-0 flex-1 truncate text-[15px] font-medium">{video.title}</p>
          </div>

          {status === "ready" && (
            <div className="flex items-center justify-center gap-10" onClick={(e) => e.stopPropagation()}>
              <button type="button" aria-label="Back 10 seconds" className="focus-ring grid h-12 w-12 place-items-center rounded-full" onClick={() => jump(-10)}><SkipIcon back /></button>
              <button type="button" aria-label={playing ? "Pause" : "Play"} className="focus-ring chrome-bg grid h-[68px] w-[68px] place-items-center rounded-full text-black" onClick={toggle}>
                {playing
                  ? <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6.5" y="5" width="4" height="14" rx="1" /><rect x="13.5" y="5" width="4" height="14" rx="1" /></svg>
                  : <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5.5v13l11-6.5z" /></svg>}
              </button>
              <button type="button" aria-label="Forward 10 seconds" className="focus-ring grid h-12 w-12 place-items-center rounded-full" onClick={() => jump(10)}><SkipIcon /></button>
            </div>
          )}

          <div className="px-4 pb-[max(14px,env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
            <input type="range" min={0} max={duration || 0} step={1} value={Math.min(time, duration || 0)} aria-label="Position in the video"
              onChange={(e) => { if (v) { v.currentTime = Number(e.target.value); setTime(v.currentTime); setShowControls(true); } }}
              className="j-scrub w-full" style={{ "--p": `${duration ? (time / duration) * 100 : 0}%` } as React.CSSProperties} />
            <div className="mt-1 flex items-center font-mono text-[12px] text-muted tabular">
              <span>{clock(time)}</span>
              <span className="ml-auto">{duration ? clock(duration) : "--:--"}</span>
              {canFullscreen && (
                <button type="button" aria-label="Full screen" className="focus-ring ml-3 grid h-9 w-9 place-items-center rounded-full text-text" onClick={() => void fullscreen()}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function SkipIcon({ back }: { back?: boolean }) {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={back ? undefined : { transform: "scaleX(-1)" }}>
      <path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" /><path d="M4 4v4.5h4.5" />
      <text x="12" y="15.5" textAnchor="middle" fontSize="7" fontWeight="600" fill="currentColor" stroke="none" style={back ? undefined : { transform: "scaleX(-1)", transformOrigin: "12px 12px" }}>10</text>
    </svg>
  );
}

/** Native HLS only on Apple devices: Android Chrome claims it can play HLS but plays it badly and reports no errors. */
function nativeHls(v: HTMLVideoElement): boolean {
  if (!v.canPlayType("application/vnd.apple.mpegurl")) return false;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const safari = /Safari/.test(ua) && !/Chrome|Chromium|CriOS|Android|Edg/.test(ua);
  return ios || safari;
}
