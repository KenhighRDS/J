// Everything a signed-in guest sees: the videos, results after they close, and the member pages locked behind a blur.
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { NavLink, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { PushListener } from "../../components/PushListener";
import { UpdateSheet } from "../../components/UpdateSheet";
import { Logo, Spinner } from "../../components/ui";
import { guestMe, guestSeen, markOpened, type GuestMe } from "../../lib/guest";
import { logOut } from "../../lib/auth";
import { Videos } from "./Videos";
import { ResultPage, WeekPage } from "./Results";
import { LockedReports, LockedResults, LockedSignals } from "./Locked";

const Player = lazy(() => import("./Player").then((m) => ({ default: m.Player })));

const icon = (d: React.ReactNode) => (a: boolean) => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={a ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>;
const tabs = [
  { to: "/", label: "Videos", icon: icon(<><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M10.5 9.5v5l4-2.5z" /></>), also: ["/v"] },
  { to: "/r", label: "Results", icon: icon(<><path d="M4 19h16" /><path d="M7 15v-4M12 15V7M17 15v-6" /></>), also: ["/week"] },
  { to: "/signals", label: "Signals", icon: icon(<path d="M3 12h4l3-8 4 16 3-8h4" />), also: [] as string[] },
  { to: "/reports", label: "Reports", icon: icon(<><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5M10 13h6M10 17h4" /></>), also: [] as string[] },
];

function Frame() {
  const { pathname } = useLocation();
  return (
    <div className="app-frame">
      <div className="scroll-area"><Outlet /></div>
      <nav className="shrink-0 border-t border-border bg-bg pb-[env(safe-area-inset-bottom)]" aria-label="Main">
        <div className="mx-auto flex max-w-lg">
          {tabs.map((t) => {
            const under = t.also.some((p) => pathname === p || pathname.startsWith(`${p}/`));
            return (
              <NavLink key={t.to} to={t.to} end={t.to === "/"} className={({ isActive }) => `focus-ring flex min-w-0 flex-1 flex-col items-center gap-1 py-2.5 text-[11px] ${isActive || under ? "text-text" : "text-muted"}`}>
                {({ isActive }) => (<>{t.icon(isActive || under)}<span>{t.label}</span></>)}
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

function Removed({ reason }: { reason: string | null }) {
  return (
    <div className="app-frame items-center justify-center px-8 text-center">
      <Logo size={56} className="opacity-60" />
      <h1 className="mt-6 text-[22px] font-semibold">Your access was removed</h1>
      <p className="mt-2 max-w-[32ch] text-[15px] text-muted">
        {reason === "screenshot" ? "A screenshot was taken while a video was playing." : reason === "recording" ? "The screen was recorded while a video was playing." : "Contact RDS or Kenny if you think this is a mistake."}
      </p>
      <button type="button" onClick={() => void logOut()} className="focus-ring mt-8 text-[14px] text-muted underline underline-offset-4">Sign out</button>
    </div>
  );
}

export function GuestApp() {
  const [me, setMe] = useState<GuestMe | null>(null);
  const [failed, setFailed] = useState(false);
  const { search } = useLocation();
  const reload = useCallback(async () => {
    try { setMe(await guestMe()); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => {
    void reload(); void guestSeen().catch(() => undefined);
    const onVisible = () => { if (document.visibilityState === "visible") void reload(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reload]);
  // a push brings ?p=<id>: counted as opened, so guests who never open them get fewer
  useEffect(() => { const p = new URLSearchParams(search).get("p"); if (p && /^\d{1,12}$/.test(p)) void markOpened(Number(p)).catch(() => undefined); }, [search]);

  if (!me) {
    return (
      <div className="app-frame items-center justify-center gap-4">
        {failed ? <><p className="text-[15px] text-muted">J couldn't load. Check your connection.</p><button type="button" className="focus-ring text-[15px] underline underline-offset-4" onClick={() => void reload()}>Try again</button></> : <Spinner />}
      </div>
    );
  }
  if (me.banned) return <Removed reason={me.ban_reason} />;
  return (
    <>
      <PushListener />
      <UpdateSheet />
      <Routes>
        <Route path="/v/:id" element={<Suspense fallback={<div className="grid h-dvh place-items-center bg-black"><Spinner /></div>}><Player me={me} reload={reload} /></Suspense>} />
        <Route element={<Frame />}>
          <Route index element={<Videos me={me} reload={reload} />} />
          <Route path="/r" element={<LockedResults />} />
          <Route path="/r/:id" element={<ResultPage />} />
          <Route path="/week/:start" element={<WeekPage />} />
          <Route path="/signals" element={<LockedSignals />} />
          <Route path="/reports" element={<LockedReports />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </>
  );
}
