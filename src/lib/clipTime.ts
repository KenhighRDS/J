// Pure helpers for Admin › Clips (Node tests import this file directly).
import type { Shape } from "../../supabase/functions/_shared/clips/clips.ts";

/** 754.3 → "12:34.3"; 3725 → "1:02:05.0". Tenths, since marks are set to a tenth of a second. */
export function stamp(sec: number): string {
  const t = Math.max(0, Math.round(sec * 10) / 10);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t - h * 3600 - m * 60;
  const ss = s.toFixed(1).padStart(4, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** "12:34.5", "1:02:05", "95" or "95.5" → seconds; null when it is not a time. */
export function parseStamp(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(t)) return null;
  const parts = t.split(":");
  const last = Number(parts.pop());
  if (parts.length && last >= 60) return null;
  const mins = parts.map(Number);
  if (mins.length === 2 && mins[1] >= 60) return null;
  const sec = mins.reduce((acc, n) => acc * 60 + n, 0) * 60 + last;
  return parts.length ? sec : last;
}

export const SHAPE_INFO: Record<Shape, { label: string; ratio: string; w: number; h: number }> = {
  vertical: { label: "Vertical", ratio: "9:16", w: 1080, h: 1920 },
  square: { label: "Square", ratio: "1:1", w: 1080, h: 1080 },
  wide: { label: "Wide", ratio: "16:9", w: 1920, h: 1080 },
};

