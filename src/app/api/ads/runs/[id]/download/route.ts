import { downloadZip } from "client-zip";
import { prisma } from "@/lib/prisma";
import { trackAdsEvent } from "@/lib/ads/events";
import { domainOf } from "@/lib/ads/run";
import { adTextFile } from "@/lib/ads/launch-guide";
import { exportableAssets } from "@/lib/ads/bonus-access";
import { isBonusUnlocked, trialLockedIdsForRun } from "@/lib/ads/bonus-unlock";
import { assertCanDownload } from "@/lib/ads/download-gate-server";
import { extensionForMime, getObjectStreamWithRetry } from "@/lib/ads/storage";
import { isMissingObjectError, missingFilesNote } from "@/lib/ads/delivery";
import { queueRestore, recordDeliveryIssue, restoringAdIds } from "@/lib/ads/delivery-server";
import { adsErrorResponse, AdsHttpError, requireWorkspaceMember } from "@/lib/ads/workspace";
import { systemEnabled } from "@/lib/growth/systems";
import { agencyEnabled, isAgencyWorkspace } from "@/lib/customer-intel/agency-server";
import { exportFileName, weekKey } from "@/lib/customer-intel/agency";
import { MADE_WITH_CTA, madeWithCtaUrl, shouldBrand, VIRAL_KEY } from "@/lib/growth/viral-branding";

/** Browsers (the "Download all" link, the email) get the pack page back instead of a raw JSON error. */
function wantsHtml(request: Request): boolean {
  return (request.headers.get("accept") ?? "").includes("text/html");
}

/**
 * "Download all": streams every ready asset of the run as one ZIP. A file that can't be read (after retries) never breaks
 * the ZIP: it is left out, listed in missing-files.txt, logged as an AdsEvent, and (paying workspace, object gone) re-rendered.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let ctx: { workspaceId?: string; userId?: string; runId?: string } = {};
  try {
    const { id } = await params;
    const { user, workspace } = await requireWorkspaceMember({ runId: id });
    ctx = { workspaceId: workspace.id, userId: user.id, runId: id };
    const run = await prisma.adRun.findFirstOrThrow({
      where: { id, workspaceId: workspace.id },
      include: { ads: { where: { status: "ready" }, orderBy: { index: "asc" }, include: { assets: true } } },
    });
    // Ready ads with no files left (a paying workspace's pack past its TTL): queue the re-render before building the list.
    const queued = new Set(await queueRestore({ workspaceId: workspace.id, runId: run.id, ads: run.ads, source: "zip", userId: user.id }));
    if (queued.size) run.ads = run.ads.filter((a) => !queued.has(a.id));
    assertCanDownload(user, workspace, run);
    const unlocked = await isBonusUnlocked(workspace);
    // Locked trial bonus ads, ads past the free pack limit and preview posters never leave the server in an export.
    const packLocked = await trialLockedIdsForRun(run.id, unlocked);
    // Agencies get client-ready names (<client>_<week>_<nn>-<ratio>.<ext>, never "Komendly"): only when sys_agency_ops is on and the workspace is an agency plan. Everyone else keeps the existing names.
    const agencyNames = (await agencyEnabled().catch(() => false)) && isAgencyWorkspace(workspace);
    const clientName = (run.extraction as { brandName?: string } | null)?.brandName ?? domainOf(run.url);
    const week = weekKey(run.createdAt);
    const perAd = run.ads.filter((ad) => !packLocked.has(ad.id)).map((ad) => ({
      ad,
      files: exportableAssets(ad, unlocked).map((asset) => ({
        adId: ad.id,
        key: asset.storageKey,
        name: agencyNames
          ? exportFileName(clientName, week, ad.index + 1, asset.ratio, extensionForMime(asset.mime))
          : `ad-${String(ad.index + 1).padStart(2, "0")}-${ad.awareness}-${asset.ratio.replace(":", "x")}.${extensionForMime(asset.mime)}`,
      })),
    }));
    const files = perAd.flatMap((p) => p.files);
    const restoring = (await restoringAdIds(run.id)).size; // includes the ones queued just above
    if (files.length === 0) {
      if (restoring > 0) {
        if (wantsHtml(request)) return Response.redirect(new URL(`/ads/runs/${id}?restoring=1`, request.url), 303);
        throw new AdsHttpError(409, "restoring", "We're re-creating your ads. They'll appear on your pack page shortly; download again in a few minutes.");
      }
      if (wantsHtml(request)) return Response.redirect(new URL(`/ads/runs/${id}`, request.url), 303);
      throw new AdsHttpError(404, "no_assets", "No finished ads to download yet.");
    }
    const signal = request.signal;
    // viral_branding: free downloads carry the share CTA (paid workspaces don't, unless they kept the mark).
    const removeBranding = (await prisma.adsBrandingSetting.findUnique({ where: { workspaceId: workspace.id }, select: { removeBranding: true } }).catch(() => null))?.removeBranding ?? null;
    const madeWith = shouldBrand({ systemOn: await systemEnabled(prisma, VIRAL_KEY), workspace, removeBranding })
      ? `Made with Komendly.\n${MADE_WITH_CTA}: ${madeWithCtaUrl("download", id)}\n`
      : null;
    async function* entries() {
      const brand = (run.extraction as { brandName?: string } | null)?.brandName ?? domainOf(run.url);
      yield { name: "ad-text.txt", input: adTextFile(brand, perAd.map((p) => ({ files: p.files.map((f) => f.name), headline: p.ad.headline, body: p.ad.body, cta: p.ad.cta }))) };
      if (madeWith) yield { name: "made-with-komendly.txt", input: madeWith };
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
    await trackAdsEvent("export_downloaded", { workspaceId: workspace.id, userId: user.id, runId: id, props: { kind: "zip", files: files.length } });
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
