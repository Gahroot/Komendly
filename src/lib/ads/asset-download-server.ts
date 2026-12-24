// Server-only: the one implementation of "download this ad", shared by the signed-in route and the save link.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { trackAdsEvent } from "@/lib/ads/events";
import { saveFileName } from "@/lib/ads/export-names";
import { extensionForMime, objectExists, presignGet } from "@/lib/ads/storage";
import { recordDeliveryIssue, restoreForMissingAsset } from "@/lib/ads/delivery-server";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";
import { canServeAsset } from "@/lib/ads/bonus-access";
import { isBonusUnlocked, trialLockedIdsForRun } from "@/lib/ads/bonus-unlock";
import { assertCanDownload } from "@/lib/ads/download-gate-server";

import type { DownloadAccess } from "./save-link-server";

/** One ad file as a download. `access` decides who may have it (signed-in member, or a signed save link). */
export async function assetDownload(request: Request, id: string, access: () => Promise<DownloadAccess>, via?: "save_link") {
  let ctx: { workspaceId?: string; userId?: string; runId?: string } = {};
  try {
    const { user, workspace } = await access();
    const asset = await prisma.adAsset.findUniqueOrThrow({ where: { id }, include: { ad: { select: { index: true, runId: true, headline: true, awareness: true, visualBrief: true, run: { select: { isTrial: true } } } } } });
    ctx = { workspaceId: workspace.id, userId: user.id, runId: asset.ad.runId };
    assertCanDownload(user, workspace, asset.ad.run);
    const unlocked = await isBonusUnlocked(workspace);
    if (!canServeAsset({ visualBrief: asset.ad.visualBrief, assetRatio: asset.ratio, unlocked, use: "download" })) {
      await trackAdsEvent("locked_asset_refused", { workspaceId: workspace.id, userId: user.id, runId: asset.ad.runId, props: { assetId: id, kind: "asset" } });
      throw new AdsHttpError(403, "locked", "Unlock this bonus ad with Ozzy Ad Department or any paid plan.");
    }
    if ((await trialLockedIdsForRun(asset.ad.runId, unlocked)).has(asset.adId)) {
      await trackAdsEvent("locked_asset_refused", { workspaceId: workspace.id, userId: user.id, runId: asset.ad.runId, props: { assetId: id, kind: "pack_limit" } });
      throw new AdsHttpError(403, "locked", "Unlock the rest of your pack for $9, or with any paid plan.");
    }
    const name = saveFileName({ headline: asset.ad.headline, ratio: asset.ratio, ext: extensionForMime(asset.mime), adNumber: asset.ad.index + 1 });
    // A deleted object would hand the buyer an S3 error page: check first (one HEAD, user-initiated), then re-create it.
    if (!(await objectExists(asset.storageKey))) {
      const restoring = await restoreForMissingAsset({ assetId: id, adId: asset.adId, runId: asset.ad.runId, workspaceId: workspace.id, userId: user.id, source: "asset_download" });
      if ((request.headers.get("accept") ?? "").includes("text/html") && via !== "save_link") return new Response(null, { status: 303, headers: { Location: `/ads/runs/${asset.ad.runId}?restoring=1` } });
      throw new AdsHttpError(409, restoring ? "restoring" : "asset_missing", restoring ? "We're re-creating this ad. It will be ready to download in a few minutes." : "This file isn't available right now. Please try again in a few minutes.");
    }
    const url = await presignGet(asset.storageKey, { seconds: 300, downloadName: name });
    await trackAdsEvent("export_downloaded", { workspaceId: workspace.id, userId: user.id, runId: asset.ad.runId, props: { kind: "asset", assetId: id, ratio: asset.ratio, ...(via ? { via } : {}) } });
    return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (!(error instanceof AdsHttpError)) await recordDeliveryIssue("delivery_error", { ...ctx, props: { where: "asset_download" } }, error);
    return adsErrorResponse(error);
  }
}
