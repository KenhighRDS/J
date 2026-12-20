// The guest's home: how long the access lasts, what must be on before a video plays, and the videos in order.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Notice } from "../../components/ui";
import { clock, isInstalledApp, notificationsOn, timeLeft, videoThumbs, type GuestMe, type GuestVideo } from "../../lib/guest";
import { enablePush } from "../../lib/webPush";
import { hasNativeAlerts, JAlert } from "../../lib/native";
import { isIOSDevice } from "../../lib/platform";

/** Installed, notifications allowed, and the server holds a push address for this guest. Checked again on each visit. */
export function useWatchReady(me: GuestMe, reload: () => Promise<void>) {
  const installed = isInstalledApp();
  const [notif, setNotif] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void notificationsOn().then(setNotif); }, [me]);
  const turnOn = async () => {
    setBusy(true); setError(null);
    try {
      if (hasNativeAlerts) {
        const { granted } = await JAlert.requestNotifications();
        if (!granted) { await JAlert.openPermission({ which: "notifications" }).catch(() => undefined); }
        setNotif(granted);
        await new Promise((r) => window.setTimeout(r, 1500));   // the app registers its push address on start
      } else {
        const r = await enablePush();
        setNotif(r.state === "granted");
        if (!r.ok) setError(r.state === "denied" ? (isIOSDevice ? "Notifications are blocked. Open Settings › Notifications › J and allow them." : "Notifications are blocked. Allow them for J in your phone's settings.") : r.error ?? "Couldn't turn notifications on. Try again.");
      }
      await reload();
    } finally { setBusy(false); }
  };
  return { installed, notif, ready: installed && notif === true && me.devices > 0, turnOn, busy, error };
}

export function Videos({ me, reload }: { me: GuestMe; reload: () => Promise<void> }) {
  const gate = useWatchReady(me, reload);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const ids = me.videos.map((v) => v.id).join(",");
  useEffect(() => { if (ids) void videoThumbs().then(setThumbs).catch(() => undefined); }, [ids]);
  const left = new Date(me.access_until).getTime() - Date.now();
  const next = me.videos.find((v) => !v.finished) ?? me.videos[0];
  const first = me.name.length <= 16 ? me.name : me.name.split(" ")[0];
  return (
    <div className="mx-auto w-full max-w-2xl px-5 pt-5 pb-10">
      <header className="flex items-baseline justify-between gap-4">
        <h1 className="text-[28px] font-semibold tracking-tight">Hi {first}</h1>
        {!me.expired && <p className="text-[13px] text-muted tabular"><span className="text-text">{timeLeft(left)}</span> left</p>}
      </header>

      {me.expired ? (
        <section className="mt-6 rounded-[18px] border border-border bg-surface p-5">
          <h2 className="text-[19px] font-semibold">Your 3 days are over</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">The videos are locked now. You'll still see our results here. To keep going, contact RDS or Kenny.</p>
        </section>
      ) : !gate.ready ? (
        <Gate gate={gate} devices={me.devices} />
      ) : next ? (
        <Hero video={next} thumb={thumbs[next.id]} />
      ) : (
        <p className="mt-10 text-[15px] text-muted">The first video is on its way. We'll send you a notification.</p>
      )}

      {me.videos.length > 1 && (
        <section className="mt-9">
          <h2 className="mb-2 text-[13px] text-muted">All videos</h2>
          <ol className="flex flex-col">
            {me.videos.map((v, i) => <VideoRow key={v.id} n={i + 1} video={v} thumb={thumbs[v.id]} open={gate.ready && !me.expired} />)}
          </ol>
        </section>
      )}
    </div>
  );
}

function Gate({ gate, devices }: { gate: ReturnType<typeof useWatchReady>; devices: number }) {
  const notifDone = gate.notif === true && devices > 0;
  return (
    <section className="mt-6 rounded-[18px] border border-border bg-surface p-5" aria-labelledby="gate-title">
      <h2 id="gate-title" className="text-[19px] font-semibold">Before you watch</h2>
      <p className="mt-1 text-[14px] text-muted">Both must stay on for the videos to play.</p>
      <ul className="mt-5 flex flex-col gap-3">
        <Check done={gate.installed} label="J installed on this phone" hint={gate.installed ? undefined : "Open J from your home screen, not from the browser."} />
        <Check done={notifDone} label="Notifications on" hint={gate.notif === true && devices === 0 ? "Almost there. Tap Turn on again if this stays." : undefined} />
      </ul>
      {gate.installed && !notifDone && <Button className="mt-5" full busy={gate.busy} onClick={() => void gate.turnOn()}>Turn on notifications</Button>}
      {gate.error && <div className="mt-3"><Notice tone="warn">{gate.error}</Notice></div>}
    </section>
  );
}

function Check({ done, label, hint }: { done: boolean; label: string; hint?: string }) {
  return (
    <li className="flex gap-3">
      <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full ${done ? "chrome-bg text-black" : "border border-border"}`} aria-hidden>
        {done && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
      </span>
      <span>
        <span className="block text-[15px]">{label}<span className="sr-only">{done ? ": done" : ": not yet"}</span></span>
        {hint && <span className="mt-0.5 block text-[13px] text-muted">{hint}</span>}
      </span>
    </li>
  );
}

const pct = (v: GuestVideo) => (v.duration ? Math.min(100, (v.position / v.duration) * 100) : 0);

function Hero({ video: v, thumb }: { video: GuestVideo; thumb?: string }) {
  const started = v.position > 5;
  return (
    <Link to={`/v/${v.id}`} className="focus-ring group mt-6 block overflow-hidden rounded-[20px] border border-border bg-surface">
      <div className="relative aspect-video bg-[radial-gradient(120%_90%_at_30%_20%,#1b1c1f_0%,#08080a_60%,#000_100%)]">
        {thumb ? <Thumb src={thumb} className="absolute inset-0 h-full w-full object-cover opacity-80" />
          : <img src="/icons/icon-512.png" alt="" className="absolute right-[-6%] bottom-[-18%] w-[46%] opacity-[0.07]" draggable={false} />}
        {thumb && <span className="absolute inset-0 bg-[radial-gradient(60%_60%_at_50%_50%,rgba(0,0,0,0.35),rgba(0,0,0,0.05))]" aria-hidden />}
        <span className="absolute inset-0 grid place-items-center">
          <span className="chrome-bg grid h-[68px] w-[68px] place-items-center rounded-full text-black shadow-[0_8px_40px_rgba(255,255,255,0.12)] transition-transform duration-300 group-active:scale-95">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5.5v13l11-6.5z" /></svg>
          </span>
        </span>
        {v.duration && <span className="absolute right-3 bottom-3 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[12px] text-muted tabular">{clock(v.duration)}</span>}
        {started && <span className="absolute inset-x-0 bottom-0 h-[3px] bg-white/10"><span className="chrome-bg block h-full" style={{ width: `${pct(v)}%` }} /></span>}
      </div>
      <div className="px-5 py-4">
        <p className="text-[18px] font-semibold leading-snug">{v.title}</p>
        <p className="mt-1 text-[14px] text-muted tabular">
          {v.finished ? "Watched. Play it again anytime." : started ? `Continue from ${clock(v.position)}${v.duration ? ` · ${clock(Math.max(0, v.duration - v.position))} left` : ""}` : "Start watching"}
        </p>
      </div>
    </Link>
  );
}

function VideoRow({ n, video: v, thumb, open }: { n: number; video: GuestVideo; thumb?: string; open: boolean }) {
  const body = (
    <>
      <span className="w-6 shrink-0 font-mono text-[13px] text-muted tabular">{n}</span>
      <span className="relative aspect-video w-[72px] shrink-0 overflow-hidden rounded-[8px] border border-border bg-surface-2" aria-hidden>
        {thumb && <Thumb src={thumb} className="h-full w-full object-cover" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px]">{v.title}</span>
        <span className="mt-1.5 block h-[3px] rounded-full bg-white/10"><span className="chrome-bg block h-full rounded-full" style={{ width: `${v.finished ? 100 : pct(v)}%` }} /></span>
      </span>
      <span className="w-16 shrink-0 text-right text-[13px] text-muted tabular">{v.finished ? "Watched" : v.duration ? clock(v.duration) : ""}</span>
    </>
  );
  return (
    <li className="border-b border-border last:border-b-0">
      {open ? <Link to={`/v/${v.id}`} className="focus-ring flex items-center gap-3 py-3.5">{body}</Link> : <div className="flex items-center gap-3 py-3.5 opacity-60">{body}</div>}
    </li>
  );
}

/** A video picture that quietly disappears when its link fails (expired or refused). */
function Thumb({ src, className }: { src: string; className: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img src={src} alt="" className={className} draggable={false} loading="lazy" decoding="async" onError={() => setFailed(true)} onContextMenu={(e) => e.preventDefault()} />;
}
