import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useSession, useProfile } from "./lib/auth";
import { isConfigured } from "./lib/supabase";
import { Shell } from "./components/Shell";
import { AndroidBar } from "./components/AndroidBar";
import { PushListener } from "./components/PushListener";
import { BiometricGate } from "./components/BiometricGate";
import { UpdateSheet } from "./components/UpdateSheet";
import { Alerts } from "./routes/Alerts";
import { AlertInbox } from "./routes/AlertInbox";
import { Tracker } from "./routes/Tracker";
import { Login } from "./routes/Login";
import { Code } from "./routes/Code";
import { Welcome } from "./routes/Welcome";
import { Home } from "./routes/Home";
import { SignalRoute } from "./routes/Signal";
import { Preview } from "./routes/Preview";
import { WannList, WannRoute } from "./routes/Wann";
import { StocksList, StockRoute } from "./routes/Stocks";
import { Portfolio } from "./routes/Portfolio";
import { useChannels } from "./lib/useChannels";
import { hasForex, homeFor } from "./lib/channels";
import { Reports } from "./routes/Reports";
import { ReportRoute } from "./routes/Report";
import { Settings } from "./routes/Settings";
import { Admin } from "./routes/Admin";
import { Logo, Spinner } from "./components/ui";
import { isNative } from "./lib/platform";
import { Invite } from "./routes/guest/Invite";
import { GuestApp } from "./routes/guest/GuestApp";
import { savedCode } from "./lib/guest";

// the terminal (charts, trading) is a web page only, and loads its chart code only when it is opened
const Terminal = lazy(() => import("./routes/terminal/Terminal").then((m) => ({ default: m.Terminal })));

function Splash() {
  return <div className="app-frame items-center justify-center"><Logo size={72} className="pulse" /></div>;
}

export default function App() {
  const { session, loading } = useSession();
  const { profile, reload } = useProfile(session);
  const channels = useChannels(profile?.id);                       // the signals an admin switched on for this member
  const has = (c: string) => (channels ?? []).includes(c);
  const { pathname } = useLocation();
  if (!isConfigured) {
    return (
      <div className="app-frame items-center justify-center px-8 text-center">
        <Logo size={56} />
        <p className="mt-6 text-[15px]">J isn't configured for this build.</p>
        <p className="mt-2 text-[14px] text-muted">Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then build again.</p>
      </div>
    );
  }
  if (loading) return <Splash />;
  if (pathname === "/welcome") return <Welcome />;
  if (import.meta.env.DEV && pathname.startsWith("/__preview")) return <Preview />;
  if (!session) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/login/code" element={<Code />} />
        {/* an invite link from WhatsApp; a phone that already has a code waiting goes back to it */}
        <Route path="/g/:code?" element={<Invite />} />
        <Route path="*" element={<Navigate to={savedCode() ? "/g" : "/login"} replace state={{ from: pathname }} />} />
      </Routes>
    );
  }
  if (profile?.role === "guest") return <GuestApp />;   // videos and results only: no channels, no member pages
  // wait for the member's signals too: the routes below depend on them, and a notification link must not be lost meanwhile
  if (!profile || channels == null) return <div className="app-frame items-center justify-center"><Spinner /></div>;
  const home = homeFor(channels, !isNative);
  return (
    <BiometricGate>
      <AndroidBar />
      <PushListener />
      <UpdateSheet />
      <Routes>
        {/* a chart or the panels in a window of their own (another screen): the terminal without the app around it */}
        {!isNative && has("terminal") && <Route path="/terminal/window" element={<div className="h-dvh overflow-y-auto"><Suspense fallback={<div className="grid h-dvh place-items-center"><Spinner /></div>}><Terminal /></Suspense></div>} />}
        <Route element={<Shell profile={profile} reload={reload} channels={channels} />}>
          <Route index element={hasForex(channels) ? <Home profile={profile} channels={channels} /> : <Navigate to={home} replace />} />
          <Route path="/signal/:id" element={<SignalRoute profile={profile} reloadProfile={reload} />} />
          {has("wann") && <Route path="/wann" element={<WannList profile={profile} />} />}
          {has("wann") && <Route path="/wann/:id" element={<WannRoute profile={profile} />} />}
          {has("stocks") && <Route path="/stocks" element={<StocksList profile={profile} />} />}
          {has("stocks") && <Route path="/stocks/:id" element={<StockRoute profile={profile} />} />}
          {has("crypto") && <Route path="/crypto" element={<StocksList profile={profile} asset="crypto" />} />}
          {has("crypto") && <Route path="/crypto/:id" element={<StockRoute profile={profile} asset="crypto" />} />}
          {!isNative && has("terminal") && <Route path="/terminal" element={<Suspense fallback={<div className="grid h-full place-items-center"><Spinner /></div>}><Terminal /></Suspense>} />}
          <Route path="/alerts" element={<AlertInbox />} />
          <Route path="/portfolio" element={<Portfolio profile={profile} />} />
          <Route path="/reports" element={<Reports profile={profile} />} />
          <Route path="/reports/:id" element={<ReportRoute profile={profile} />} />
          <Route path="/settings" element={<Settings profile={profile} reload={reload} />} />
          {profile.role === "admin" && <Route path="/admin/*" element={<Admin me={profile} />} />}
          <Route path="/login/*" element={<Navigate to="/" replace />} />
          <Route path="/settings/alerts" element={<Alerts />} />
          <Route path="/settings/tracker" element={<Tracker profile={profile} reload={reload} />} />
          <Route path="*" element={<Navigate to={home} replace />} />
        </Route>
      </Routes>
    </BiometricGate>
  );
}
