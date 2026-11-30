// Client-safe: the preview URL to use after `step` failed loads (0 = as served).
// Our asset route gets `check=1` (fresh presigned URL + existence check that re-creates a lost file, see the preview
// route) plus `r=<step>` from the second retry on, so no browser/CDN cache can hand back the same failed answer.
// Any other URL (gift/email images, signed vendor URLs) just gets a cache-busting `r=<step>`.
export function retrySrc(previewUrl: string, step: number): string {
  if (step <= 0) return previewUrl;
  const sep = previewUrl.includes("?") ? "&" : "?";
  if (previewUrl.startsWith("/api/ads/assets/")) return `${previewUrl}${sep}check=1${step > 1 ? `&r=${step}` : ""}`;
  return `${previewUrl}${sep}r=${step}`;
}

/** Wait before each retry after a failed load (ms). Its length is the retry budget: then the placeholder stays. */
export const PREVIEW_RETRY_DELAYS_MS = [0, 3_000, 10_000, 30_000] as const;

/** Pure: what a preview tile does after a failed load at `step` (0 = first load failed). */
export function nextPreviewStep(step: number): { retry: true; delayMs: number; step: number } | { retry: false } {
  if (step < 0 || step >= PREVIEW_RETRY_DELAYS_MS.length) return { retry: false };
  return { retry: true, delayMs: PREVIEW_RETRY_DELAYS_MS[step], step: step + 1 };
}
