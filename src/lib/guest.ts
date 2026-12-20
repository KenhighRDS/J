// Guests: invited people who watch the videos and get result pushes, with no signals and no member data.
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { supabase, callFunction } from "./supabase";
import { isAndroidNative, isIOSDevice, isNative, isStandalone } from "./platform";
import { JAlert, hasNativeAlerts } from "./native";
import { pushState } from "./webPush";
// the same names the pushes use (XAUUSD → Gold)
export { symbolName } from "../../supabase/functions/_shared/guest/plan.ts";
export { cleanHlsUrl } from "../../supabase/functions/_shared/guest/bunny.ts";

export type GuestPlatform = "ios" | "android_app" | "android_web" | "other";
export interface GuestVideo { id: string; title: string; position: number; duration: number | null; finished: boolean }
export interface GuestMe {
  name: string; claimed_at: string; access_until: string; expired: boolean; banned: boolean; ban_reason: string | null; now: string;
  devices: number; videos: GuestVideo[];
}
export interface GuestResult { id: string; symbol: string; direction: "buy" | "sell"; outcome: "win" | "loss"; pips: number; reason: string | null; closed_at: string; shots: boolean }
export interface GuestWeek { start: string; end: string; wins: number; losses: number; pips: number; results: GuestResult[] }
export interface GuestWeekRow { start: string; wins: number; losses: number; pips: number }

const CODE_KEY = "j:guestCode";
/** Invite codes are 8 letters and digits, shown as ABCD-EF23. */
export const normalizeCode = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
export const showCode = (s: string): string => { const c = normalizeCode(s); return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c; };
export const savedCode = (): string => { try { return localStorage.getItem(CODE_KEY) ?? ""; } catch { return ""; } };
export const saveCode = (c: string): void => { try { if (c) localStorage.setItem(CODE_KEY, normalizeCode(c)); else localStorage.removeItem(CODE_KEY); } catch { /* ignore */ } };

export function guestPlatform(): GuestPlatform {
  if (isAndroidNative) return "android_app";
  if (isIOSDevice) return "ios";
  if (/Android/.test(navigator.userAgent)) return "android_web";
  return "other";
}
/** The APK, or the web app opened from the home screen. A phone browser tab does not count. */
export const isInstalledApp = (): boolean => isNative || (isStandalone() && guestPlatform() !== "other");

/** Turns an invite code into a signed-in guest on this phone. */
export async function claimInvite(code: string): Promise<void> {
  const { token_hash } = await callFunction<{ token_hash: string }>("guest", { action: "claim", code: normalizeCode(code), platform: guestPlatform(), installed: isInstalledApp() });
  const { error } = await supabase.auth.verifyOtp({ token_hash, type: "magiclink" });
  if (error) throw new Error("Could not sign you in. Ask for a new link.");
  saveCode("");
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export const guestMe = () => rpc<GuestMe>("guest_me");
export const guestSeen = () => rpc<void>("guest_seen", { p_platform: guestPlatform(), p_installed: isInstalledApp() });
export const guestResults = (days = 30) => rpc<GuestResult[]>("guest_results", { p_days: days });
export const guestResult = (id: string) => rpc<GuestResult>("guest_result", { p_signal: id });
export const guestWeek = (start: string) => rpc<GuestWeek>("guest_week", { p_start: start });
export const guestWeeks = () => rpc<GuestWeekRow[]>("guest_weeks", { p_count: 6 });
export const saveProgress = (video: string, position: number, duration: number | null) => rpc<{ finished: boolean }>("guest_progress_save", { p_video: video, p_position: position, p_duration: duration });
export const reportCapture = (kind: "screenshot" | "recording") => rpc<void>("guest_report_capture", { p_kind: kind });
export const markOpened = (push: number) => rpc<void>("guest_opened", { p_push: push });
/** A signed picture link per video id (videos without one are left out). Links last 6 hours; kept for the session. */
let thumbCache: { at: number; thumbs: Record<string, string> } | null = null;
export async function videoThumbs(): Promise<Record<string, string>> {
  if (thumbCache && Date.now() - thumbCache.at < 3 * 3600e3) return thumbCache.thumbs;
  const res = await callFunction<{ thumbs?: Record<string, string> }>("guest", { action: "thumbs" });
  const thumbs = res?.thumbs && typeof res.thumbs === "object" ? res.thumbs : {};
  thumbCache = { at: Date.now(), thumbs };
  return thumbs;
}
export const videoLink = (id: string) => callFunction<{ url: string; title: string; signed: boolean; expires_in: number }>("guest", { action: "video", video_id: id });
export const resultShots = (id: string) => callFunction<{ open: string | null; close: string | null }>("guest", { action: "shots", signal_id: id });

/** Notifications on this phone: the APK's Android permission, or web push permission in the installed web app. */
export async function notificationsOn(): Promise<boolean> {
  if (hasNativeAlerts) { try { return (await JAlert.getPermissions()).notifications; } catch { return false; } }
  return (await pushState()) === "granted";
}

/** Android app only: blocks screenshots and recordings on the video screen and reports an attempt. */
interface JSecurePlugin {
  setSecure(o: { on: boolean }): Promise<{ screenshots: boolean; recordings: boolean }>;
  addListener(event: "capture", cb: (e: { kind: "screenshot" | "recording" }) => void): Promise<PluginListenerHandle>;
}
export const JSecure = registerPlugin<JSecurePlugin>("JSecure");

/** "2 days 5 h", "5 h 12 min", "12 min". */
export function timeLeft(ms: number): string {
  if (ms <= 0) return "0 min";
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d > 0) return `${d} day${d > 1 ? "s" : ""} ${h % 24} h`;
  if (h > 0) return `${h} h ${m % 60} min`;
  return `${Math.max(1, m)} min`;
}
/** 1:05:09 or 5:09. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
/** Pips with a sign, no money: +52.5, −32. */
export const signedPips = (n: number): string => { const r = Math.round(n * 10) / 10; return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r)}`; };
/** Monday of the week that holds `d`, YYYY-MM-DD (the guest's own clock). */
export function mondayOf(d: Date): string {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}
