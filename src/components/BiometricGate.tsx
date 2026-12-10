import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { App as CapApp } from "@capacitor/app";
import { Button, Logo } from "./ui";
import { biometricEnabled, unlock } from "../lib/biometric";
import { isAndroidNative } from "../lib/platform";

const BACKGROUND_MS = 5 * 60_000;
/** Set by the push listener when the app was opened from an alert/push: that open skips the prompt (speed matters). */
export const launchFlags = { fromAlert: false };

export function BiometricGate({ children }: { children: ReactNode }) {
  const [locked, setLocked] = useState<boolean | null>(isAndroidNative ? null : false);
  const prompting = useRef(false);            // the system fingerprint sheet is open: its own pause/resume must not re-lock
  const tryUnlock = useCallback(async () => {
    if (prompting.current) return;
    prompting.current = true;
    try { if (await unlock()) setLocked(false); } finally { prompting.current = false; }
  }, []);
  // Ask as soon as the lock appears (opening the app, or coming back after 5 minutes). If the person cancels, the
  // button below asks again.
  useEffect(() => { if (locked) void tryUnlock(); }, [locked, tryUnlock]);
  useEffect(() => {
    if (!isAndroidNative) return;
    let hiddenAt = 0;
    const decide = async (coldStart: boolean) => {
      if (prompting.current) return;
      if (!(await biometricEnabled())) { setLocked(false); return; }
      if (launchFlags.fromAlert) { launchFlags.fromAlert = false; setLocked(false); return; }
      if (coldStart || (hiddenAt && Date.now() - hiddenAt > BACKGROUND_MS)) setLocked(true);
    };
    void decide(true);
    const sub = CapApp.addListener("appStateChange", ({ isActive }) => { if (prompting.current) return; if (!isActive) hiddenAt = Date.now(); else void decide(false); });
    return () => { void sub.then((h) => h.remove()); };
  }, []);
  if (locked === null) return <div className="app-frame" />;
  if (!locked) return <>{children}</>;
  return (
    <div className="app-frame items-center justify-center px-8">
      <Logo size={72} />
      <p className="mt-6 text-[17px]">J is locked</p>
      <Button className="mt-5" type="button" onClick={() => { void tryUnlock(); }}>Unlock with fingerprint</Button>
    </div>
  );
}
