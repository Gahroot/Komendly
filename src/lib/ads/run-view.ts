import type { Ad, AdAsset, AdRun } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withHome } from "./client-workspaces";
import { CorrectionsSchema, MAX_EXTRACT_RETRIES, type Ratio } from "./contracts";
import { trackAdsEvent } from "./events";
import { extractRetriesUsed, parseExtraction } from "./run-confirm";
import type { AdView, RunView } from "./run-types";
import { freeTrialAdsFor, isReplacedAd, parseBonus, PREVIEW_RATIO, shouldAwaitBonus, summarizeBonus, trialLockedAdIds } from "./bonus-access";
import { isBonusUnlockedById, isReferredWorkspace, trialBonusEnabled } from "./bonus-unlock";
import { studioBridgeEnabled } from "@/lib/studio/bridge-server";
import { queueRestore, restoringAdIds } from "./delivery-server";
import { describeRunError } from "./run-error";
import { effectiveLogoKey, logoUrlFor } from "./brand-logo";
import { editModeOf } from "./edit-contract";
import { versionQuery } from "./edit-view";
import { pickAdIds } from "./ad-picks";
import { packExpired } from "./pack-expiry";

/** `version` ("?v=<edit id>") only on ads that were edited: the preview redirect is browser-cached for 5 minutes, so an edited ad needs a new URL. */
function assetUrls(id: string, version = "") {
  return { previewUrl: `/api/ads/assets/${id}/preview${version}`, downloadUrl: `/api/ads/assets/${id}/download` };
}

function adView(ad: Ad & { assets: AdAsset[] }, unlocked: boolean, packLocked = false, restoring = false, pick = false): AdView {
  const bonus = parseBonus(ad.visualBrief);
  const locked = (Boolean(bonus) && !unlocked) || packLocked;
  const preview = ad.assets.find((a) => a.ratio === PREVIEW_RATIO);
  // Main ads past the free limit: a blurred thumbnail of their 4:5 (or first) still image, served by the preview route.
  const still = packLocked && !bonus ? (ad.assets.find((a) => a.ratio === "4:5" && a.mime.startsWith("image/")) ?? ad.assets.find((a) => a.ratio !== PREVIEW_RATIO && a.mime.startsWith("image/"))) : undefined;
  const editMode = !bonus && !locked && ad.status === "ready" ? editModeOf(ad) : "none";
  const version = versionQuery(ad.visualBrief);
  return {
    id: ad.id,
    index: ad.index,
    kind: ad.kind,
    awareness: ad.awareness,
    angle: ad.angle,
    headline: ad.headline,
    body: ad.body,
    cta: ad.cta,
    status: ad.status,
    ...(restoring ? { restoring: true } : {}),
    ...(pick ? { pick: true } : {}),
    ...(editMode !== "none" ? { editMode } : {}),
    ...(bonus ? { bonusKind: bonus.bonusKind, locked, lockedPreviewUrl: locked && preview ? assetUrls(preview.id).previewUrl : null } : {}),
    ...(packLocked && !bonus ? { locked: true, lockedPreviewUrl: still ? `${assetUrls(still.id).previewUrl}?blur=1` : null } : {}),
    // Locked bonus ads expose no full-res asset URLs at all (the asset routes refuse them too).
    assets: (locked ? [] : ad.assets.filter((a) => a.ratio !== PREVIEW_RATIO))
      .slice()
      .sort((a, b) => a.ratio.localeCompare(b.ratio))
      .map((a) => ({ id: a.id, ratio: a.ratio as Ratio, mime: a.mime, width: a.width, height: a.height, ...assetUrls(a.id, version) })),
  };
}

/** Record time-to-first-ad once (engine normally does this; the conditional update prevents double counting). */
async function backfillFirstAd(run: AdRun, ads: AdView[]): Promise<Date | null> {
  if (run.firstAdAt || !ads.some((a) => a.status === "ready")) return run.firstAdAt;
  const now = new Date();
  const res = await prisma.adRun.updateMany({ where: { id: run.id, firstAdAt: null }, data: { firstAdAt: now } });
  if (res.count === 1) {
    const already = await prisma.adsEvent.findFirst({ where: { runId: run.id, name: "first_ad_ready" }, select: { id: true } });
    if (!already) {
      const seconds = run.confirmedAt ? Math.round((now.getTime() - run.confirmedAt.getTime()) / 1000) : null;
      await trackAdsEvent("first_ad_ready", { workspaceId: run.workspaceId, userId: run.userId, runId: run.id, props: { seconds, source: "web" } });
    }
    return now;
  }
  return (await prisma.adRun.findUnique({ where: { id: run.id }, select: { firstAdAt: true } }))?.firstAdAt ?? null;
}


export async function loadRunView(runId: string): Promise<RunView | null> {
  const run = await prisma.adRun.findUnique({
    where: { id: runId },
    include: { ads: { include: { assets: true }, orderBy: { index: "asc" } }, brandProfile: { select: { logoKey: true } } },
  });
  if (!run) return null;
  // Ads the engine replaced after a failed quality check stay hidden: the replacement is shown instead.
  const listed = run.ads.filter((a) => !isReplacedAd(a.qcReport));
  // A paying workspace's ready ads whose files are gone (e.g. a $9 unlock of a pack past its TTL) are re-rendered now
  // instead of showing an empty pack; the engine's 10-min sweep does the same, whichever comes first queues it once.
  const queued = new Set(await queueRestore({ workspaceId: run.workspaceId, runId: run.id, ads: listed, source: "run_view" }));
  const visible = queued.size ? listed.map((a) => (queued.has(a.id) ? { ...a, status: "planned" as const } : a)) : listed;
  const bonusEnabled = trialBonusEnabled();
  const settled = ["completed", "partial"].includes(run.status);
  const hasBonusRows = visible.some((a) => parseBonus(a.visualBrief));
  const needRestoring = visible.some((a) => !["ready", "failed", "failed_qc"].includes(a.status));
  const needUnlocked = hasBonusRows || run.isTrial;
  const needBonusCheck = bonusEnabled && run.isTrial && settled;

  const [restoring, unlocked, referred, bonusReadyLogged, bridge, studioWs, retriesUsed] = await Promise.all([
    needRestoring ? restoringAdIds(run.id) : Promise.resolve(new Set<string>()),
    needUnlocked ? isBonusUnlockedById(run.workspaceId) : Promise.resolve(false),
    run.isTrial ? isReferredWorkspace(run.workspaceId) : Promise.resolve(false),
    needBonusCheck ? prisma.adsEvent.findFirst({ where: { runId: run.id, name: "bonus_ready" }, select: { id: true } }).then(Boolean) : Promise.resolve(true),
    studioBridgeEnabled(),
    prisma.adsWorkspace.findUnique({ where: { id: run.workspaceId }, select: { studioFreeVideos: true, parentWorkspaceId: true } }).then((w) => (w ? withHome(prisma, w) : null)),
    extractRetriesUsed(run.id),
  ]);
  for (const id of queued) restoring.add(id);
  const freeAds = run.isTrial && !unlocked ? freeTrialAdsFor(referred) : null;
  const packLocked = freeAds === null ? new Set<string>() : trialLockedAdIds(run, visible, unlocked, freeAds);
  const picks = pickAdIds(visible.map((a) => ({ id: a.id, index: a.index, kind: a.kind, status: a.status, qcReport: a.qcReport, qcAttempts: a.qcAttempts, bonus: Boolean(parseBonus(a.visualBrief)), locked: packLocked.has(a.id), assetCount: a.assets.filter((x) => x.ratio !== PREVIEW_RATIO).length })));
  const ads = visible.map((a) => adView(a, unlocked, packLocked.has(a.id), restoring.has(a.id) && a.status !== "ready", picks.has(a.id)));
  // Free files swept after the 35-day limit (same condition the engine's cleanup uses): no ready ad has a file and nothing is being re-created.
  const expired = packExpired({ status: run.status, ads: visible.map((a) => ({ status: a.status, assetCount: a.assets.length })), restoring: restoring.size, since: run.completedAt ?? run.createdAt, now: new Date() });
  const pendingBonusAds = visible.filter((a) => parseBonus(a.visualBrief) && !["ready", "failed", "failed_qc"].includes(a.status)).length;
  const extraction = parseExtraction(run.extraction);
  const corrections = CorrectionsSchema.safeParse(run.corrections ?? {});
  const firstAdAt = await backfillFirstAd(run, ads);
  const logoKey = effectiveLogoKey(run.brandProfile?.logoKey, extraction?.logoKey);
  return {
    id: run.id,
    url: run.url,
    status: run.status,
    isTrial: run.isTrial,
    goal: run.goal,
    resolvedGoal: run.resolvedGoal,
    ratios: run.ratios.filter((r): r is Ratio => r === "4:5" || r === "1:1" || r === "9:16"),
    staticCount: run.staticCount,
    motionCount: run.motionCount,
    extraction,
    corrections: corrections.success ? corrections.data : null,
    logoUrl: logoKey ? logoUrlFor(`/api/ads/runs/${run.id}/logo`, logoKey) : null,
    brandProfileId: run.brandProfileId,
    confirmDeadline: run.confirmDeadline?.toISOString() ?? null,
    confirmedAt: run.confirmedAt?.toISOString() ?? null,
    firstAdAt: firstAdAt?.toISOString() ?? null,
    completedAt: run.completedAt?.toISOString() ?? null,
    createdAt: run.createdAt.toISOString(),
    // Customer copy only: the raw engine text (job prefix, HTTP codes, "reaped") stays in the DB.
    error: run.error || run.status === "failed" || run.status === "canceled" ? describeRunError(run.error).message : null,
    errorKind: run.error || run.status === "failed" ? describeRunError(run.error).kind : null,
    retriesLeft: Math.max(0, MAX_EXTRACT_RETRIES - retriesUsed),
    creditsReserved: run.creditsReserved,
    ads,
    serverNow: new Date().toISOString(),
    bonus: summarizeBonus(visible, unlocked),
    freeAds,
    lockedAds: ads.filter((a) => a.locked && !a.bonusKind && a.status === "ready").length,
    bonusPending:
      settled && shouldAwaitBonus({ enabled: bonusEnabled, isTrial: run.isTrial, completedAt: run.completedAt, bonusReadyLogged, pendingBonusAds, now: new Date() }),
    restoring: ads.filter((a) => a.restoring).length,
    ...(expired ? { expired: true } : {}),
    studio: { bridge, freeVideosLeft: studioWs?.studioFreeVideos ?? 0 },
  };
}
