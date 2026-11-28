// Client-safe: the preview URL to use after `step` failed loads (0 = as served; 1+ = checked retry, see the preview route).
export function retrySrc(previewUrl: string, step: number): string {
  if (step <= 0) return previewUrl;
  return `${previewUrl}${previewUrl.includes("?") ? "&" : "?"}check=1`;
}
