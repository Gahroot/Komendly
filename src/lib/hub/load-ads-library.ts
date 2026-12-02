// DB loader for the ads library (/dashboard/library, ads customers). Two queries however many ads there are (the newest
// packs, then every ad in them with its files), plus the workspace's paid/referred status: nothing per card.
import type { AdsWorkspace } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { FREE_TRIAL_ADS, freeTrialAdsFor } from "@/lib/ads/bonus-access";
import { isBonusUnlocked, isReferredWorkspace } from "@/lib/ads/bonus-unlock";
import { buildAdsLibrary, LIBRARY_PACKS, type LibraryPack } from "./ads-library";

export async function loadAdsLibrary(ws: AdsWorkspace): Promise<{ packs: LibraryPack[]; capped: boolean }> {
  const runs = await prisma.adRun.findMany({
    // Same list as /api/ads/runs: gift packs live on /ads/gifts, nurture runs only through their email link.
    where: { workspaceId: ws.id, kind: { notIn: ["gift", "nurture"] } },
    orderBy: { createdAt: "desc" },
    take: LIBRARY_PACKS,
    select: { id: true, url: true, status: true, isTrial: true, createdAt: true },
  });
  if (runs.length === 0) return { packs: [], capped: false };
  const [ads, unlocked] = await Promise.all([
    prisma.ad.findMany({
      where: { runId: { in: runs.map((r) => r.id) } },
      orderBy: { index: "asc" },
      select: { id: true, runId: true, index: true, kind: true, headline: true, status: true, visualBrief: true, qcReport: true, assets: { orderBy: { createdAt: "asc" }, select: { id: true, ratio: true, mime: true } } },
    }),
    isBonusUnlocked(ws),
  ]);
  const freeTrialAds = !unlocked && runs.some((r) => r.isTrial) ? freeTrialAdsFor(await isReferredWorkspace(ws.id)) : FREE_TRIAL_ADS;
  return { packs: buildAdsLibrary({ runs, ads, unlocked, freeTrialAds }), capped: runs.length === LIBRARY_PACKS };
}
