// Which HLS player to use.

/** Native HLS only on Apple devices: Android Chrome claims it can play HLS but plays it badly and reports no errors. */
export function nativeHls(v: HTMLVideoElement): boolean {
  if (!v.canPlayType("application/vnd.apple.mpegurl")) return false;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const safari = /Safari/.test(ua) && !/Chrome|Chromium|CriOS|Android|Edg/.test(ua);
  return ios || safari;
}
