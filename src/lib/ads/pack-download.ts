// Pack page: what can be downloaded, when the phone "Download all" bar shows, and the plain hero lines. Pure (client-safe).
import type { RunStatus } from "./run-types";

/** The run is still being read or made: no finished pack yet. */
export function isBuilding(status: RunStatus): boolean {
  return status === "extracting" || status === "awaiting_confirm" || status === "queued" || status === "generating";
}

/** Ads whose files can be downloaded right now: ready, not locked, with a file in the view (ads being re-created have none yet). */
export function downloadableCount(ads: readonly { status: string; locked?: boolean; assets: readonly unknown[] }[]): number {
  return ads.filter((a) => a.status === "ready" && !a.locked && a.assets.length > 0).length;
}

/** The bar pinned to the bottom of a phone: only for a finished pack with something to download. Hidden while ads are still being made. */
export function showStickyDownload(a: { status: RunStatus; downloadable: number }): boolean {
  return !isBuilding(a.status) && a.downloadable > 0;
}

/** Hero title: while ads are being made, "Building your ads"; once done, the count the customer can open (or, when the free files were removed, that they expired). */
export function packHeadline(a: { done: boolean; ready: number; expired?: boolean }): string {
  if (a.expired) return "Your ads have expired";
  if (!a.done) return "Building your ads";
  if (a.ready <= 0) return "Your ads";
  return a.ready === 1 ? "Your ad is ready" : `Your ${a.ready} ads are ready`;
}

/** The one honest progress line while ads are being made (no clock, no target). */
export function buildingLine(ready: number, total: number): string {
  return `${ready} of ${total} ${total === 1 ? "ad" : "ads"} ready`;
}
