import { NextResponse } from "next/server";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { getObjectStream, objectExists, presignGet } from "@/lib/ads/storage";
import { recordDeliveryIssue, restoreForMissingAsset } from "@/lib/ads/delivery-server";
import { canServeAsset } from "@/lib/ads/bonus-access";
import { isBonusUnlocked, trialLockedIdsForRun } from "@/lib/ads/bonus-unlock";
import { adsErrorResponse, AdsHttpError, requireWorkspaceMember } from "@/lib/ads/workspace";

export const runtime = "nodejs";

async function blurredThumb(storageKey: string): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const reader = (await getObjectStream(storageKey)).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const out = await sharp(Buffer.concat(chunks)).resize({ width: 240, withoutEnlargement: true }).blur(9).jpeg({ quality: 55 }).toBuffer();
  return new Uint8Array(out);
}

/**
 * Stable preview URL for <img>/<video>: redirects to a short-lived presigned URL.
 * Trial ads past the free pack limit only ever get a small blurred JPEG (never the file), whatever the query says.
 * `?check=1` (sent by the gallery after an <img>/<video> failed to load, e.g. a URL that expired or a deleted object):
 * HEAD the object first; if it is gone, log it, re-render the ad (paying workspace) and answer 404 `asset_missing`.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let ctx: { workspaceId?: string; runId?: string } = {};
  try {
    const { id } = await params;
    const { workspace } = await requireWorkspaceMember({ assetId: id });
    const asset = await prisma.adAsset.findUniqueOrThrow({ where: { id }, include: { ad: { select: { visualBrief: true, runId: true } } } });
    ctx = { workspaceId: workspace.id, runId: asset.ad.runId };
    const unlocked = await isBonusUnlocked(workspace);
    if (!canServeAsset({ visualBrief: asset.ad.visualBrief, assetRatio: asset.ratio, unlocked, use: "preview" })) {
      throw new AdsHttpError(403, "locked", "Unlock this bonus ad with Ozzy Ad Department or any paid plan.");
    }
    if ((await trialLockedIdsForRun(asset.ad.runId, unlocked)).has(asset.adId)) {
      if (!asset.mime.startsWith("image/")) throw new AdsHttpError(403, "locked", "Unlock the rest of your pack for $9, or with any paid plan.");
      return new NextResponse(Buffer.from(await blurredThumb(asset.storageKey)), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=300" } });
    }
    if (new URL(request.url).searchParams.get("check") === "1" && !(await objectExists(asset.storageKey))) {
      await restoreForMissingAsset({ assetId: id, adId: asset.adId, runId: asset.ad.runId, workspaceId: workspace.id, source: "preview" });
      throw new AdsHttpError(404, "asset_missing", "We're re-creating this ad.");
    }
    // Checked URLs are a retry after a load error: never let the browser reuse a cached (possibly expired) redirect.
    const cache = new URL(request.url).searchParams.has("check") ? "no-store" : "private, max-age=300";
    return NextResponse.redirect(await presignGet(asset.storageKey, { seconds: 600 }), { status: 302, headers: { "Cache-Control": cache } });
  } catch (error) {
    if (!(error instanceof AdsHttpError)) await recordDeliveryIssue("delivery_error", { ...ctx, props: { where: "asset_preview" } }, error);
    return adsErrorResponse(error);
  }
}
