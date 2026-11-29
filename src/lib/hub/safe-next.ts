// Post-auth redirect: only same-origin paths (no protocol-relative or backslash tricks). Pure.
export function safeAppNext(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\") || /[\u0000-\u001f\u007f]/.test(next)) return fallback;
  if (/^\/(login|register|ads\/login|ads\/signup)(\/|\?|$)/.test(next)) return fallback;
  return next;
}

/** `path` plus the page's search params (Next `searchParams`), so a login redirect keeps ?offer=… and UTM tags. Pure. */
export function withQuery(path: string, params: Record<string, string | string[] | undefined> | null | undefined): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) q.append(k, x);
  const s = q.toString();
  return s ? `${path}${path.includes("?") ? "&" : "?"}${s}` : path;
}

/** Studio home with an ad link prefilled ("Remix any ad"); signed-out visitors go through sign-up first. Pure. */
export function remixStudioPath(link: string): string {
  return `/studio?remix=${encodeURIComponent(link)}`;
}

/** Where /remix sends a pasted ad link: straight to Studio, or sign-up first with it kept in ?next. Pure. */
export function remixHref(link: string, signedIn: boolean): string {
  const studio = remixStudioPath(link);
  return signedIn ? studio : `/register?next=${encodeURIComponent(studio)}`;
}

/** Ads sign-ups with no ?next (nav "Try free") land on the Ad Packs home, which leads with the free pack. */
export const ADS_SIGNUP_LANDING = "/ads/app";
