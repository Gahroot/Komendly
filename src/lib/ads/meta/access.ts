import type { AdsWorkspace } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canPublishToMeta, type PaidCheckWorkspace } from "@/lib/ads/billing-gates";
import { AdsHttpError } from "@/lib/ads/workspace";
import { isMetaLeadReviewWorkspace } from "./review-policy";

export type MetaAccess = "ok" | "upgrade" | "disabled";

/** Pure gate: feature flag first (hidden module), then paid plan. */
export function metaAccessFor(ws: PaidCheckWorkspace, flagEnabled: boolean): MetaAccess {
  if (!flagEnabled) return "disabled";
  return canPublishToMeta(ws) ? "ok" : "upgrade";
}

/** Global key, plus `meta_publish:<workspaceId>` to turn it on for one workspace (live testing, App Review). */
export function metaPublishFlagKeys(workspaceId: string): string[] {
  return ["meta_publish", `meta_publish:${workspaceId}`];
}

export async function metaAccess(ws: AdsWorkspace): Promise<MetaAccess> {
  if (isMetaLeadReviewWorkspace(ws.id)) return "disabled";
  const flags = await prisma.adsFeatureFlag.findMany({ where: { key: { in: [ws.id, ws.parentWorkspaceId].flatMap((id) => (id ? metaPublishFlagKeys(id) : [])) }, enabled: true } });
  return metaAccessFor(ws, flags.length > 0);
}

/** "Turn on now" (spends money): its own flag, global or `meta_activate:<workspaceId>`. Off unless enabled. */
export function metaActivateFlagKeys(workspaceId: string): string[] {
  return ["meta_activate", `meta_activate:${workspaceId}`];
}

export async function metaActivateEnabled(ws: Pick<AdsWorkspace, "id">): Promise<boolean> {
  if (isMetaLeadReviewWorkspace(ws.id)) return false;
  return (await prisma.adsFeatureFlag.count({ where: { key: { in: metaActivateFlagKeys(ws.id) }, enabled: true } })) > 0;
}

export async function requireMetaAccess(ws: AdsWorkspace): Promise<void> {
  const a = await metaAccess(ws);
  if (a === "disabled") throw new AdsHttpError(404, "not_found", "Not found.");
  if (a === "upgrade") throw new AdsHttpError(402, "upgrade_required", "Publishing to Meta is available on paid plans.");
}
