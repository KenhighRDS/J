// The invite link a guest gets on WhatsApp: /g/<code>. The videos only open in J installed on the phone, so this page
// first gets J onto the home screen (iPhone), or the app / web app onto an Android phone, then takes the code there.
import { type FormEvent, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, Logo, Notice } from "../../components/ui";
import { claimInvite, guestPlatform, isInstalledApp, normalizeCode, saveCode, savedCode, showCode } from "../../lib/guest";
import { latestApkUrl } from "../../lib/update";
import { siteUrl } from "../../lib/platform";

interface InstallPrompt extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferredInstall: InstallPrompt | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredInstall = e as InstallPrompt; });
}

export function Invite() {
  const { code: fromUrl } = useParams();
  const [code, setCode] = useState(() => normalizeCode(fromUrl ?? savedCode()));
  useEffect(() => { if (fromUrl) saveCode(fromUrl); }, [fromUrl]);
  const platform = guestPlatform();
  const installed = isInstalledApp();
  return (
    <div className="app-frame">
      <div className="scroll-area">
        <div className="mx-auto flex min-h-full w-full max-w-sm flex-col px-6 pt-10 pb-12">
          <Logo size={64} />
          <h1 className="mt-7 text-[30px] font-semibold leading-[1.1] tracking-tight">You're invited to J</h1>
          {installed ? <Claim code={code} setCode={setCode} />
            : platform === "ios" ? <IPhoneSteps code={code} />
            : platform === "android_web" ? <AndroidSteps code={code} />
            : <DesktopSteps code={code} />}
        </div>
      </div>
    </div>
  );
}

function Claim({ code, setCode }: { code: string; setCode: (c: string) => void }) {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await claimInvite(code); nav("/", { replace: true }); }
    catch (err) { setError(err instanceof Error ? err.message : "That code didn't work."); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="mt-3 flex flex-col">
      <p className="text-[15px] leading-relaxed text-muted">Enter the code from your invite link. It opens your access on this phone.</p>
      <label htmlFor="guest-code" className="mt-8 mb-1.5 block text-[13px] text-muted">Invite code</label>
      <input id="guest-code" value={showCode(code)} onChange={(e) => setCode(normalizeCode(e.target.value))} placeholder="ABCD-EF23"
        autoCapitalize="characters" autoComplete="one-time-code" spellCheck={false} inputMode="text" autoFocus={!code}
        className="focus-ring h-16 w-full rounded-[14px] border border-border bg-surface-2 px-4 text-center font-mono text-[28px] tracking-[0.18em] text-text placeholder:text-muted/40" />
      {error && <p className="mt-2 text-[13px] text-sell" role="alert">{error}</p>}
      <Button type="submit" className="mt-4" full busy={busy} disabled={code.length !== 8}>Open my access</Button>
      <p className="mt-6 text-[13px] leading-relaxed text-muted">Your access lasts 3 days from now. Keep notifications on: the videos stop playing when they are off.</p>
      <Link to="/login" className="focus-ring mt-auto pt-10 text-center text-[14px] text-muted">Member? Sign in with email</Link>
    </form>
  );
}

function CodeBox({ code, note }: { code: string; note: string }) {
  const [copied, setCopied] = useState(false);
  if (!code) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(showCode(code)); setCopied(true); window.setTimeout(() => setCopied(false), 2400); } catch { /* the code is on screen */ }
  };
  return (
    <div className="mt-8 rounded-[16px] border border-border bg-surface p-4">
      <div className="flex items-center gap-3">
        <span className="whitespace-nowrap font-mono text-[22px] tracking-[0.1em] tabular">{showCode(code)}</span>
        <button type="button" onClick={copy} className="focus-ring ml-auto h-10 shrink-0 rounded-[12px] border border-border px-4 text-[14px]" aria-live="polite"><span className="text-[14px]">{copied ? "Copied" : "Copy"}</span></button>
      </div>
      <p className="mt-2 text-[13px] leading-snug text-muted">{note}</p>
    </div>
  );
}

function Steps({ items }: { items: React.ReactNode[] }) {
  return (
    <ol className="mt-6 flex flex-col gap-4">
      {items.map((it, i) => (
        <li key={i} className="flex gap-4 text-[15px] leading-snug">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-border font-mono text-[13px] text-muted">{i + 1}</span>
          <span className="pt-0.5">{it}</span>
        </li>
      ))}
    </ol>
  );
}

const ShareGlyph = () => (
  <svg className="mx-0.5 inline-block -translate-y-px" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="Share">
    <path d="M12 3v12M8 7l4-4 4 4" /><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
  </svg>
);

function IPhoneSteps({ code }: { code: string }) {
  return (
    <>
      <p className="mt-3 text-[15px] leading-relaxed text-muted">The videos play in the J app on your home screen. It takes a few seconds.</p>
      <Steps items={[
        <>Tap Share <ShareGlyph /> in Safari's toolbar.</>,
        <>Choose <b className="font-medium">Add to Home Screen</b>, then tap Add.</>,
        <>Open J from your home screen and paste your code.</>,
      ]} />
      <CodeBox code={code} note="Copy it now: the home screen app opens without this page." />
    </>
  );
}

function AndroidSteps({ code }: { code: string }) {
  const [apk, setApk] = useState<string | null>(null);
  const [canPrompt, setCanPrompt] = useState(Boolean(deferredInstall));
  useEffect(() => { void latestApkUrl().then(setApk); }, []);
  useEffect(() => {
    const on = () => setCanPrompt(true);
    window.addEventListener("beforeinstallprompt", on);
    return () => window.removeEventListener("beforeinstallprompt", on);
  }, []);
  const install = async () => {
    if (!deferredInstall) return;
    await deferredInstall.prompt();
    await deferredInstall.userChoice.catch(() => undefined);
    deferredInstall = null; setCanPrompt(false);
  };
  return (
    <>
      <p className="mt-3 text-[15px] leading-relaxed text-muted">The videos play in J installed on your phone. Pick one way to install it.</p>
      <section className="mt-8 rounded-[16px] border border-border bg-surface p-4">
        <h2 className="text-[17px] font-semibold">The Android app</h2>
        <p className="mt-1 text-[14px] leading-snug text-muted">Best for watching. Your phone may ask you to allow installs from your browser.</p>
        <Button className="mt-4" full disabled={!apk} onClick={() => apk && window.open(apk, "_blank")}>Download the app</Button>
      </section>
      <section className="mt-3 rounded-[16px] border border-border p-4">
        <h2 className="text-[17px] font-semibold">Or the web app</h2>
        {canPrompt
          ? <><p className="mt-1 text-[14px] leading-snug text-muted">Adds J to your home screen without a download.</p><Button className="mt-4" variant="ghost" full onClick={install}>Add to home screen</Button></>
          : <p className="mt-1 text-[14px] leading-snug text-muted">Open your browser menu <span aria-label="menu">⋮</span> and tap <b className="font-medium text-text">Install app</b> or <b className="font-medium text-text">Add to Home screen</b>.</p>}
      </section>
      <p className="mt-6 text-[14px] leading-relaxed text-muted">Then open J and enter your code.</p>
      <CodeBox code={code} note="The web app fills it in for you. In the Android app, paste it." />
    </>
  );
}

function DesktopSteps({ code }: { code: string }) {
  const link = code ? `${siteUrl}/g/${code}` : siteUrl;
  return (
    <>
      <p className="mt-3 text-[15px] leading-relaxed text-muted">J's videos play on a phone. Open your invite link on your iPhone or Android phone.</p>
      <div className="mt-6"><Notice><span className="break-all font-mono text-[13px] text-text">{link}</span></Notice></div>
      <CodeBox code={code} note="You'll need this code on your phone." />
    </>
  );
}
