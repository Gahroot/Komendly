import { downloadZip } from "client-zip";
import { prisma } from "@/lib/prisma";
import { trackAdsEvent } from "@/lib/ads/events";
import { domainOf } from "@/lib/ads/run";
import { adTextFile } from "@/lib/ads/launch-guide";
import { zipEntryName } from "@/lib/ads/export-names";
import { exportableAssets, isReplacedAd } from "@/lib/ads/bonus-access";
import { isBonusUnlocked, trialLockedIdsForRun } from "@/lib/ads/bonus-unlock";
import { assertCanDownload } from "@/lib/ads/download-gate-server";
import { extensionForMime, getObjectStreamWithRetry } from "@/lib/ads/storage";
import { isMissingObjectError, missingFilesNote } from "@/lib/ads/delivery";
import { queueRestore, recordDeliveryIssue, restoringAdIds } from "@/lib/ads/delivery-server";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";
import { agencyEnabled, isAgencyWorkspace } from "@/lib/customer-intel/agency-server";
import { exportFileName, weekKey } from "@/lib/customer-intel/agency";
import type { DownloadAccess } from "./save-link-server";

/** Browsers (the "Download all" link, the email) get the pack page back instead of a raw JSON error. */
function wantsHtml(request: Request): boolean {
  return (request.headers.get("accept") ?? "").includes("text/html");
}

/**
 * "Download all": streams every ready asset of the run as one ZIP. A file that can't be read (after retries) never breaks
 * the ZIP: it is left out, listed in missing-files.txt, logged as an AdsEvent, and (paying workspace, object gone) re-rendered.
 */
export async function packDownload(request: Request, id: string, access: () => Promise<DownloadAccess>, via?: "save_link") {
  let ctx: { workspaceId?: string; userId?: string; runId?: string } = {};
  try {
    const { user, workspace } = await access();
    ctx = { workspaceId: workspace.id, userId: user.id, runId: id };
    const run = await prisma.adRun.findFirstOrThrow({
      where: { id, workspaceId: workspace.id },
      include: { ads: { where: { status: "ready" }, orderBy: { index: "asc" }, include: { assets: true } } },
    });
    assertCanDownload(user, workspace, run);
    run.ads = run.ads.filter((a) => !isReplacedAd(a.qcReport));
    // Ready ads with no files left (a paying workspace's pack past its TTL): queue the re-render before building the list.
    const queued = new Set(await queueRestore({ workspaceId: workspace.id, runId: run.id, ads: run.ads, source: "zip", userId: user.id }));
    if (queued.size) run.ads = run.ads.filter((a) => !queued.has(a.id));
    const unlocked = await isBonusUnlocked(workspace);
    // Locked trial bonus ads, ads past the free pack limit and preview posters never leave the server in an export.
    const packLocked = await trialLockedIdsForRun(run.id, unlocked);
    // Agencies get client-ready names (<client>_<week>_<nn>-<ratio>.<ext>, never "Komendly"): only when sys_agency_ops is on and the workspace is an agency plan. Everyone else keeps the existing names.
    const agencyNames = (await agencyEnabled().catch(() => false)) && isAgencyWorkspace(workspace);
    const clientName = (run.extraction as { brandName?: string } | null)?.brandName ?? domainOf(run.url);
    const week = weekKey(run.createdAt);
    // Everyone else: folders by size and the headline as the file name (unique per folder).
    const taken = new Set<string>();
    const perAd = run.ads.filter((ad) => !packLocked.has(ad.id)).map((ad) => ({
      ad,
      files: exportableAssets(ad, unlocked).map((asset) => ({
        adId: ad.id,
        key: asset.storageKey,
        name: agencyNames
          ? exportFileName(clientName, week, ad.index + 1, asset.ratio, extensionForMime(asset.mime))
          : zipEntryName({ headline: ad.headline, ratio: asset.ratio, mime: asset.mime, ext: extensionForMime(asset.mime), adNumber: ad.index + 1 }, taken),
      })),
    }));
    const files = perAd.flatMap((p) => p.files);
    const restoring = (await restoringAdIds(run.id)).size; // includes the ones queued just above
    if (files.length === 0) {
      if (restoring > 0) {
        if (wantsHtml(request) && via !== "save_link") return new Response(null, { status: 303, headers: { Location: `/ads/runs/${id}?restoring=1` } });
        throw new AdsHttpError(409, "restoring", "We're re-creating your ads. They'll appear on your pack page shortly; download again in a few minutes.");
      }
      if (wantsHtml(request) && via !== "save_link") return new Response(null, { status: 303, headers: { Location: `/ads/runs/${id}` } });
      throw new AdsHttpError(404, "no_assets", "No finished ads to download yet.");
    }
    const signal = request.signal;
    async function* entries() {
      const brand = (run.extraction as { brandName?: string } | null)?.brandName ?? domainOf(run.url);
      yield { name: "ad-text.txt", input: adTextFile(brand, perAd.map((p) => ({ files: p.files.map((f) => f.name), headline: p.ad.headline, body: p.ad.body, cta: p.ad.cta })), { goal: run.goal, resolvedGoal: run.resolvedGoal, url: run.url }) };
      const missing: Array<(typeof files)[number] & { error: unknown }> = [];
      for (const file of files) {
        let input: ReadableStream<Uint8Array> | null = null;
        try {
          input = await getObjectStreamWithRetry(file.key, signal);
        } catch (error) {
          if (signal.aborted) throw error;
          missing.push({ ...file, error });
        }
        if (input) yield { name: file.name, input };
      }
      if (missing.length) {
        const lastError = missing[missing.length - 1]?.error;
        const gone = new Set(missing.filter((f) => isMissingObjectError(f.error)).map((f) => f.adId));
        const requeued = gone.size ? await queueRestore({ workspaceId: workspace.id, runId: run.id, ads: run.ads, missing: gone, source: "zip_missing_object", userId: user.id }) : [];
        await recordDeliveryIssue("delivery_zip_partial", { workspaceId: workspace.id, userId: user.id, runId: id, props: { missing: missing.map((f) => f.key), included: files.length - missing.length, requeued } }, lastError);
        yield { name: "missing-files.txt", input: missingFilesNote(missing.map((f) => f.name), restoring + requeued.length) };
      } else if (restoring > 0) {
        yield { name: "missing-files.txt", input: missingFilesNote([], restoring) };
      }
    }
    await trackAdsEvent("export_downloaded", { workspaceId: workspace.id, userId: user.id, runId: id, props: { kind: "zip", files: files.length, ...(via ? { via } : {}) } });
    const zip = downloadZip(entries());
    return new Response(zip.body, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${domainOf(run.url).replace(/[^a-z0-9.-]/g, "-")}-ads.zip"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (!(error instanceof AdsHttpError)) await recordDeliveryIssue("delivery_error", { ...ctx, props: { where: "zip" } }, error);
    return adsErrorResponse(error);
  }
}
