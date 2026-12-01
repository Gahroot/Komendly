// Browser-side calls of the Edit panel (no server imports).
import { adsFetcher, AdsApiError, postJson } from "./run-client";
import type { AdEditPatch } from "./edit-contract";
import type { EditEnqueuedView, EditJobStatusView, EditOptionsView, StylePreviewsView } from "./edit-view";

export const editOptionsUrl = (adId: string) => `/api/ads/ads/${adId}/edit-options`;

export const fetchEditOptions = (adId: string) => adsFetcher<EditOptionsView>(editOptionsUrl(adId));
export const startEdit = (adId: string, patch: AdEditPatch, baseEditId: string | null) => postJson<EditEnqueuedView>(`/api/ads/ads/${adId}/edit`, { patch, baseEditId });
export const startUndo = (adId: string) => postJson<EditEnqueuedView>(`/api/ads/ads/${adId}/edit/undo`, {});
export const fetchEditJob = (adId: string, jobId: string) => adsFetcher<EditJobStatusView>(`/api/ads/ads/${adId}/edit-jobs/${jobId}`);

/** Ask for (and follow) the style previews of this ad: ready ones come back, otherwise one is queued and `pending` comes back. */
export const ensureStylePreviews = (adId: string) => postJson<StylePreviewsView>(`/api/ads/ads/${adId}/style-previews`, {});

/** Upload the customer's own photo; resolves to the storage key to send as the edit's imageKey. */
export async function uploadEditPhoto(adId: string, file: File): Promise<string> {
  const body = new FormData();
  body.set("file", file);
  const res = await fetch(`/api/ads/ads/${adId}/edit-image`, { method: "POST", body });
  const data = (await res.json().catch(() => ({}))) as { imageKey?: string; error?: string; code?: string };
  if (!res.ok || typeof data.imageKey !== "string") {
    throw new AdsApiError(res.status, data.code ?? "error", data.error ?? "We couldn't upload that photo. Try another one.", data as Record<string, unknown>);
  }
  return data.imageKey;
}

/** Re-read the pack's ads everywhere on the page (the run view the gallery uses), so cards show the edited ad. */
export async function refreshRunViews(): Promise<void> {
  const { mutate } = await import("swr");
  await mutate((key) => typeof key === "string" && key.startsWith("/api/ads/runs/"));
}
