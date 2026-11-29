// Where a "paste your website" URL box on /ad-examples and /tools sends a valid submit: the same sign-up step as the
// /free-ads form (startHref), with the box's UTM params on the sign-up URL so middleware records the touch.
import { startHref } from "./url-submit";

export function urlBoxNextHref(url: string, utm: URLSearchParams | Record<string, string>, signedIn = false): string {
  const next = startHref(url, "auto", signedIn);
  const q = new URLSearchParams();
  for (const [k, v] of new URLSearchParams(utm)) if (k.startsWith("utm_") && v) q.set(k, v);
  const extra = q.toString();
  return extra ? `${next}${next.includes("?") ? "&" : "?"}${extra}` : next;
}
