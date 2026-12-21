// Admin › Clips: time fields and the service calls. Range rules are shared with the clips edge function.
import { callFunction } from "./supabase";
export { rangeProblem, clipFileName, fillBox, MAX_CLIP_SEC, MIN_CLIP_SEC, MIN_CROP, type Crop, type Shape } from "../../supabase/functions/_shared/clips/clips.ts";
import type { Crop, Shape } from "../../supabase/functions/_shared/clips/clips.ts";

export interface ClipRow {
  id: string; video_id: string; title: string; start: number; end: number; shape: Shape;
  status: "waiting" | "making" | "ready" | "failed"; error: string | null; size: number | null;
  created_at: string; finished_at: string | null; expires_at: string; file_name: string; download: string | null; crop: Crop | null;
}

export { stamp, parseStamp, SHAPE_INFO } from "./clipTime";

export const listClips = () => callFunction<{ clips: ClipRow[]; can_make: boolean }>("clips", { action: "list" });
export const clipSource = (video_id: string) => callFunction<{ url: string; title: string; duration: number | null }>("clips", { action: "source", video_id });
export const makeClip = (video_id: string, start: number, end: number, shape: Shape, crop: Crop | null) => callFunction<{ id: string; source: string }>("clips", { action: "create", video_id, start, end, shape, crop });
export const deleteClip = (clip_id: string) => callFunction<{ ok: boolean }>("clips", { action: "delete", clip_id });
