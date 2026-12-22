import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { AmountSheet } from "./AmountSheet";
import type { Profile } from "../lib/types";
import { hasForex } from "../lib/channels";
import { isNative } from "../lib/platform";
import { Logo } from "./ui";

const Icon = {
  signals: (a: boolean) => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={a ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M3 12h4l3-8 4 16 3-8h4" /></svg>,
  wann: (a: boolean) => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={a ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7.5l4 2.9-1.5 4.7h-5L8 10.4zM12 3v4.5M3.6 9.6L8 10.4M20.4 9.6L16 10.4M6.7 19.2l2.8-4.1M17.3 19.2l-2.8-4.1" /></svg>,
  stocks: (a: boolean) => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={a ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M4 18l5-6 4 3 7-9" /><path d="M15 6h5v5" /></svg>,
  crypto: (a: boolean) => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={a ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M9.5 8h4a2 2 0 0 1 0 4h-4zM9.5 12h4.6a2 2 0 0 1 0 4H9.5zM9.5 8v8M11 6.4V8M13 6.4V8M11 16v1.6M13 16v1.6" /></svg>,
  terminal: (a: boolean) => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={a ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M7 4v3M7 14v6M17 4v5M17 16v4" /><rect x="5" y="7" width="4" height="7" rx="1" /><rect x="15" y="9" width="4" height="7" rx="1" /></svg>,
  alerts: (a: boolean) => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={a ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 2h-15l1.5-2z" /><path d="M10 21h4" /></svg>,
  settings: (a: boolean) => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={a ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>,
  admin: (a: boolean) => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={a ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" /></svg>,
};

const SLIM_KEY = "j.sideSlim";
const readSlim = () => { try { return localStorage.getItem(SLIM_KEY) === "1"; } catch { return false; } };

/** Fixed full-height frame. Phones and tablets: the bottom menu is the last flex row, never position: fixed. Computers
 *  (1024 px and wider): the same buttons as a menu down the left side, and pages get the room a big screen has. */
export function Shell({ profile, reload, previewAsk, channels }: { profile: Profile; reload?: () => Promise<void>; previewAsk?: boolean; channels?: string[] | null }) {
  const has = (c: string) => channels === undefined || (channels ?? []).includes(c);   // previews pass nothing and show every tab
  const { pathname } = useLocation();
  // The one question about money: asked the first time a member reaches Wann, Stocks or the portfolio, until they answer.
  // Not on a single Wann call: that page has its own sheets, and the call should not wait behind a question.
  const [askLater, setAskLater] = useState(false);
  const amountPage = previewAsk || /^\/(wann|portfolio)$|^\/(stocks|crypto)(\/|$)/.test(pathname);
  const usesAmount = has("wann") || has("stocks") || has("crypto");   // the amount only matters for these signals
  const askAmount = amountPage && usesAmount && !askLater && profile.default_amount_set_at == null;
  const fullScreen = /^\/(signal|wann)\/[^/]+$/.test(pathname) || /^\/reports\/[^/]+$/.test(pathname);
  const tabs = [
    // one button per thing the member has; nothing for a signal that is switched off
    ...(channels === undefined || hasForex(channels ?? []) ? [{ to: "/", label: "Signals", icon: Icon.signals, also: ["/signal", "/wann"] }]
      : has("wann") ? [{ to: "/wann", label: "Wann", icon: Icon.wann, also: [] as string[] }] : []),
    ...(has("stocks") ? [{ to: "/stocks", label: "Stocks", icon: Icon.stocks, also: [] as string[] }] : []),
    ...(has("crypto") ? [{ to: "/crypto", label: "Crypto", icon: Icon.crypto, also: [] as string[] }] : []),
    ...(!isNative && channels !== undefined && has("terminal") ? [{ to: "/terminal", label: "Terminal", icon: Icon.terminal, also: [] as string[] }] : []),   // web only
    // what the terminal sent: for members given Alerts, and in the phone app for terminal members (who have no terminal there)
    ...(channels !== undefined && (has("alerts") || (isNative && has("terminal"))) ? [{ to: "/alerts", label: "Alerts", icon: Icon.alerts, also: [] as string[] }] : []),
    { to: "/settings", label: "Settings", icon: Icon.settings, also: ["/reports", "/portfolio"] },   // reports and the portfolio open from Settings
    ...(profile.role === "admin" ? [{ to: "/admin", label: "Admin", icon: Icon.admin, also: [] as string[] }] : []),
  ];
  const isOn = (t: (typeof tabs)[number], active: boolean) => active || t.also.some((p) => pathname === p || pathname.startsWith(`${p}/`));   // or a page that lives under this tab
  const account = new Set(["/settings", "/admin"]);   // on a computer these sit apart, at the bottom of the side menu
  const [slim, setSlim] = useState(readSlim);           // the side menu folded to its icons, remembered on this browser
  useEffect(() => { try { localStorage.setItem(SLIM_KEY, slim ? "1" : "0"); } catch { /* private window: not remembered */ } }, [slim]);
  const sideLink = (t: (typeof tabs)[number]) => (
    <NavLink key={t.to} to={t.to} end={t.to === "/"} title={slim ? t.label : undefined} aria-label={slim ? t.label : undefined}
      className={({ isActive }) => `focus-ring flex h-11 items-center gap-3 rounded-[12px] text-[15px] transition-colors ${slim ? "justify-center px-0" : "px-3"} ${isOn(t, isActive) ? "bg-surface-2 text-text" : "text-muted hover:bg-surface hover:text-text"}`}>
      {({ isActive }) => (<><span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center [&>svg]:h-[22px] [&>svg]:w-[22px]">{t.icon(isOn(t, isActive))}</span>{slim ? null : t.label}</>)}
    </NavLink>
  );
  return (
    <div className="app-frame">
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <aside className={`hidden shrink-0 flex-col border-r border-border pb-4 pt-5 transition-[width] duration-200 ease-out motion-reduce:transition-none lg:flex ${slim ? "w-[72px] px-2.5" : "w-60 px-3"}`} aria-label="Main">
        <div className={`flex items-center gap-3 pb-6 ${slim ? "justify-center" : "px-3"}`}>
          <Logo size={34} className="shrink-0 rounded-[10px]" />
          {slim ? null : (
            <span className="min-w-0">
              <span className="chrome block text-[17px] font-semibold leading-tight">J</span>
              {profile.name && <span className="block truncate text-[13px] text-muted">{profile.name}</span>}
            </span>
          )}
        </div>
        <nav className="flex flex-col gap-1" aria-label="Signals">{tabs.filter((t) => !account.has(t.to)).map(sideLink)}</nav>
        <nav className="mt-auto flex flex-col gap-1 border-t border-border pt-3" aria-label="Account">
          {tabs.filter((t) => account.has(t.to)).map(sideLink)}
          <button type="button" onClick={() => setSlim((v) => !v)} aria-label={slim ? "Expand the menu" : "Collapse the menu"} title={slim ? "Expand the menu" : "Collapse the menu"} aria-expanded={!slim}
            className={`focus-ring mt-1 flex h-11 items-center gap-3 rounded-[12px] text-[15px] text-muted transition-colors hover:bg-surface hover:text-text ${slim ? "justify-center px-0" : "px-3"}`}>
            <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M9.5 4.5v15" />{slim ? <path d="M13.5 10l2 2-2 2" /> : <path d="M15.5 10l-2 2 2 2" />}
              </svg>
            </span>
            {slim ? null : "Collapse"}
          </button>
        </nav>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="scroll-area">
        <Outlet />
      </div>
      <AmountSheet open={askAmount} onClose={() => setAskLater(true)} amount={profile.default_amount ?? 100} onSaved={reload ?? (async () => undefined)} first preview={previewAsk} />
      {!fullScreen && (
        <nav className="shrink-0 border-t border-border bg-bg pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Main">
          <div className="mx-auto flex max-w-lg">
            {tabs.map((t) => {
              const under = t.also.some((p) => pathname === p || pathname.startsWith(`${p}/`));   // a page that lives under this tab
              return (
                <NavLink key={t.to} to={t.to} end={t.to === "/"} className={({ isActive }) => `focus-ring flex min-w-0 flex-1 flex-col items-center gap-1 py-2.5 text-[11px] ${isActive || under ? "text-text" : "text-muted"}`}>
                  {({ isActive }) => (<>{t.icon(isActive || under)}<span>{t.label}</span></>)}
                </NavLink>
              );
            })}
          </div>
        </nav>
      )}
      </div>
    </div>
    </div>
  );
}
