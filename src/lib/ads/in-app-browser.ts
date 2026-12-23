// Facebook, Instagram and friends open links in their own built-in browser, where file downloads often do nothing. Pure (client-safe).
export type InAppOs = "android" | "ios" | "other";

/** Which system the app's built-in browser runs on; null in a normal browser. */
export function inAppBrowser(ua: string): InAppOs | null {
  if (!/FBAN|FBAV|FB_IAB|Instagram|musical_ly|BytedanceWebview|Pinterest\/|LinkedInApp|Snapchat/i.test(ua)) return null;
  return /Android/i.test(ua) ? "android" : /iPhone|iPad|iPod/i.test(ua) ? "ios" : "other";
}

/** Address that opens `url` in the phone's own browser: Chrome on Android (falls back to the plain page), Safari on iPhone. */
export function openOutsideHref(url: string, os: InAppOs): string {
  const u = new URL(url);
  if (os === "android") return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${u.protocol.slice(0, -1)};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`;
  if (os === "ios" && u.protocol === "https:") return `x-safari-${url}`;
  return url;
}

export const browserName = (os: InAppOs) => (os === "android" ? "Chrome" : os === "ios" ? "Safari" : "your browser");

/** The ad id in a download address, "pack" for Download all, null for any other link. */
export function downloadTarget(pathname: string): { assetId: string } | "pack" | null {
  const asset = /^\/api\/ads\/assets\/([^/]+)\/download$/.exec(pathname);
  if (asset) return { assetId: asset[1]! };
  return /^\/api\/ads\/runs\/[^/]+\/download$/.test(pathname) ? "pack" : null;
}
