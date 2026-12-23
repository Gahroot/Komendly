// Server-only: a signed link to one pack's downloads that works without signing in. Facebook's and Instagram's in-app browsers
// often drop file downloads, and the phone's own browser isn't signed in. Same locks as the pack page: a locked ad never comes out.
import type { AdsWorkspace, User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withHome } from "./client-workspaces";
import { signEmailToken, verifyEmailToken } from "./lifecycle/tokens";
import { exportableAssets } from "./bonus-access";
import { isBonusUnlocked, trialLockedIdsForRun } from "./bonus-unlock";
import { trackAdsEvent } from "./events";
import { isPaidWorkspace } from "./billing-gates";
import { domainOf } from "./run";
import { presignGet } from "./storage";
import { AdsHttpError } from "./workspace";

export interface DownloadAccess { user: User; workspace: AdsWorkspace }

export const SAVE_LINK_DAYS = 7;
const secret = () => process.env.LIFECYCLE_EMAIL_SECRET ?? "";

/** App path of the save page, or null when signing isn't set up (the pack page then keeps its normal downloads). */
export function saveLinkPath(runId: string, now: Date = new Date()): string | null {
  const key = secret();
  return key ? `/ads/save/${signEmailToken({ p: "save", r: runId, e: Math.floor(now.getTime() / 1000) + SAVE_LINK_DAYS * 86_400 }, key)}` : null;
}

export function saveLinkRunId(token: string, now: Date = new Date()): string | null {
  const claims = verifyEmailToken(token, secret(), now);
  return claims?.p === "save" ? claims.r : null;
}

/** The pack's owner and workspace for a valid link; 404 otherwise. With assetId, the file must belong to that same pack. */
export async function saveLinkAccess(token: string, assetId?: string): Promise<DownloadAccess & { runId: string }> {
  const runId = saveLinkRunId(token);
  const notFound = () => new AdsHttpError(404, "link_expired", "This link has expired. Open your ads in Komendly to get a new one.");
  if (!runId) throw notFound();
  if (assetId) {
    const asset = await prisma.adAsset.findUnique({ where: { id: assetId }, select: { ad: { select: { runId: true } } } });
    if (asset?.ad.runId !== runId) throw notFound();
  }
  const run = await prisma.adRun.findUnique({ where: { id: runId }, select: { userId: true, workspace: true } });
  const user = run ? await prisma.user.findUnique({ where: { id: run.userId } }) : null;
  if (!run || !user || run.workspace.suspendedAt) throw notFound();
  return { runId, user, workspace: await withHome(prisma, run.workspace) };
}

export interface SaveAd { id: string; assetId: string; headline: string; video: boolean; width: number; height: number; src: string }

/** What the save page shows: the pack's ads this person may download (one file each; every size is in the ZIP). Null = bad or expired link. */
export async function loadSavePage(token: string): Promise<{ ads: SaveAd[]; domain: string; offerRunId: string | null } | null> {
  const access = await saveLinkAccess(token).catch((e) => { if (e instanceof AdsHttpError) return null; throw e; });
  if (!access) return null;
  const run = await prisma.adRun.findUniqueOrThrow({ where: { id: access.runId }, select: { url: true, isTrial: true, ads: { where: { status: "ready" }, orderBy: { index: "asc" }, include: { assets: true } } } });
  const unlocked = await isBonusUnlocked(access.workspace);
  const locked = await trialLockedIdsForRun(access.runId, unlocked);
  const picks = run.ads.filter((a) => !locked.has(a.id)).flatMap((ad) => {
    const files = exportableAssets(ad, unlocked).filter((f) => f.ratio !== "poster");
    const file = files.find((f) => f.ratio === "4:5") ?? files[0];
    return file ? [{ ad, file }] : [];
  });
  const ads = await Promise.all(picks.map(async ({ ad, file }) => ({ id: ad.id, assetId: file.id, headline: ad.headline, video: file.mime.startsWith("video/"), width: file.width, height: file.height, src: await presignGet(file.storageKey, { seconds: 3600 }) })));
  await trackAdsEvent("save_page_opened", { workspaceId: access.workspace.id, userId: access.user.id, runId: access.runId, props: { ads: ads.length } });
  // A free pack: the page may ask if Ozzy should run these ads (the price is on the pack page).
  return { ads, domain: domainOf(run.url), offerRunId: run.isTrial && !isPaidWorkspace(access.workspace) ? access.runId : null };
}
