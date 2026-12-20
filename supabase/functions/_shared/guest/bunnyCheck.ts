// Checks against Bunny itself (network), shared by the guest and clips functions.
import { SITE_URL } from "../env.ts";
import { signedVideoUrl, type BunnyScheme } from "./bunny.ts";

// Bunny pull zones accept one of two token kinds: BUNNY_TOKEN_SCHEME pins one, else the first one the zone takes is remembered
let workingScheme: BunnyScheme | null = null;
export async function bunnyScheme(hls: string, key: string): Promise<BunnyScheme | null> {
  const set = Deno.env.get("BUNNY_TOKEN_SCHEME");
  if (set === "sha256" || set === "hs256") return set;
  if (workingScheme) return workingScheme;
  const now = Math.floor(Date.now() / 1000);
  for (const scheme of ["hs256", "sha256"] as const) {
    const status = await bunnyStatus(await signedVideoUrl(hls, key, now, 300, scheme));
    if (status === 200) return (workingScheme = scheme);
    console.warn("bunny answered", status, "for", scheme);
  }
  return null;
}

/** Status Bunny gives a link (0 when unreachable). Sends the app's address as referrer, as the player does: Bunny libraries
 *  that block direct file access refuse requests without one. */
export async function bunnyStatus(url: string): Promise<number> {
  try {
    const r = await fetch(url, { headers: { Referer: `${SITE_URL}/` }, signal: AbortSignal.timeout(6000) });
    await r.body?.cancel();
    return r.status;
  } catch { return 0; }
}
