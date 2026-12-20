// Bunny CDN URL token authentication, so a guest's video link stops working after a few hours and cannot be shared.
// HS256 follows bunny.net's current signer (github.com/BunnyWay/BunnyCDN.TokenAuthentication, nodejs/token.js):
//   token = "HS256-" + base64url(HMAC-SHA256(key, signaturePath + expires + signingData))
// "sha256" is the older scheme (base64url(SHA-256(key + signaturePath + expires + signingData))) for pull zones that still use it.
// Web Crypto only, so the edge function and the Node tests run the same code.

export type BunnyScheme = "hs256" | "sha256";

const enc = new TextEncoder();
const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Signs `url` until `expires` (unix seconds). `directory` puts the token in the path (/bcdn_token=…/), which HLS needs:
 *  the playlist's relative links to its segments then carry the token too. `pathAllowed` widens the token to a folder. */
export async function signBunnyUrl(url: string, key: string, expires: number, opts: { directory?: boolean; pathAllowed?: string; scheme?: BunnyScheme } = {}): Promise<string> {
  if (!key) throw new Error("token key is empty");
  const u = new URL(url);
  if (opts.directory && u.search) throw new Error("directory tokens do not support query parameters");
  const params: [string, string][] = [];
  for (const [k, v] of u.searchParams) if (!["token", "expires", "token_path"].includes(k)) params.push([k, v]);
  if (opts.pathAllowed) params.push(["token_path", opts.pathAllowed]);
  params.sort(([a], [b]) => a.localeCompare(b));
  const signingData = params.map(([k, v]) => `${k}=${v}`).join("&");
  const urlData = params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  const signaturePath = opts.pathAllowed || u.pathname;
  const exp = String(Math.floor(expires));
  let token: string;
  if ((opts.scheme ?? "hs256") === "hs256") {
    const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    token = "HS256-" + b64url(await crypto.subtle.sign("HMAC", k, enc.encode(signaturePath + exp + signingData)));
  } else {
    token = b64url(await crypto.subtle.digest("SHA-256", enc.encode(key + signaturePath + exp + signingData)));
  }
  const base = `${u.protocol}//${u.host}`;
  const tail = urlData ? `&${urlData}` : "";
  return opts.directory ? `${base}/bcdn_token=${token}${tail}&expires=${exp}${u.pathname}` : `${base}${u.pathname}?token=${token}${tail}&expires=${exp}`;
}

/** The plain playlist URL: drops a token Bunny's dashboard may have put in a copied link (path or query form). */
export function cleanHlsUrl(url: string): string {
  const u = new URL(url.trim());
  u.pathname = u.pathname.replace(/^\/bcdn_token=[^/]*/, "");
  for (const k of ["token", "expires", "token_path", "token_countries", "token_countries_blocked"]) u.searchParams.delete(k);
  return u.toString();
}

/** The folder a Bunny Stream video lives in: https://vz-x.b-cdn.net/<video id>/playlist.m3u8 → "/<video id>/". */
export function videoFolder(hlsUrl: string): string {
  const parts = new URL(hlsUrl).pathname.split("/").filter(Boolean);
  return parts.length > 1 ? `/${parts.slice(0, -1).join("/")}/` : "/";
}

/** A link to the video that works for `ttlSec` seconds (the playlist and every segment in its folder). */
export function signedVideoUrl(hlsUrl: string, key: string, nowSec: number, ttlSec: number, scheme: BunnyScheme = "hs256"): Promise<string> {
  const clean = cleanHlsUrl(hlsUrl);
  return signBunnyUrl(clean, key, nowSec + ttlSec, { directory: true, pathAllowed: videoFolder(clean), scheme });
}
