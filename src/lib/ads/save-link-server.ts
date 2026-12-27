// Server-only: a signed link to one pack's downloads that works without signing in. Facebook's and Instagram's in-app browsers
// often drop file downloads, and the phone's own browser isn't signed in. Same locks as the pack page: a locked ad never comes out.
import type { AdsWorkspace, User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withHome } from "./client-workspaces";
import { signEmailToken, verifyEmailToken } from "./lifecycle/tokens";
import { exportableAssets, isReplacedAd } from "./bonus-access";
import { isBonusUnlocked, trialLockedIdsForRun } from "./bonus-unlock";
import { assertCanDownload } from "./download-gate-server";
import { trackAdsEvent } from "./events";
import { isPaidWorkspace } from "./billing-gates";
import { domainOf } from "./run";
import { presignGet } from "./storage";
import { AdsHttpError, getHomeWorkspace } from "./workspace";
import { getLaunchOfferState } from "./launch-offer";
import { getWeekTrialState } from "./week-trial-server";
import { refuseIfShopifyBilled } from "@/lib/shopify/billing-mode";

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
  const [asset, run] = await Promise.all([
    assetId ? prisma.adAsset.findUnique({ where: { id: assetId }, select: { ad: { select: { runId: true } } } }) : null,
    prisma.adRun.findUnique({ where: { id: runId }, select: { userId: true, workspace: true } }),
  ]);
  if (assetId && asset?.ad.runId !== runId) throw notFound();
  if (!run) throw notFound();
  const [user, workspace] = await Promise.all([
    prisma.user.findUnique({ where: { id: run.userId } }),
    withHome(prisma, run.workspace),
  ]);
  if (!user || workspace.suspendedAt) throw notFound();
  return { runId, user, workspace };
}

/**
 * May this link start a payment without signing in? Only for someone who never paid: a returning buyer has a card on file,
 * and a forwarded link must never reach it.
 */
export async function saveLinkMayPay(user: User, workspace: AdsWorkspace): Promise<boolean> {
  if (isPaidWorkspace(workspace)) return false;
  const [shopifyRefused, home] = await Promise.all([
    refuseIfShopifyBilled({ userId: user.id }),
    getHomeWorkspace(user),
  ]);
  if (shopifyRefused || home.id !== workspace.id || home.stripeSubscriptionId) return false;
  return !(await prisma.adsEvent.findFirst({ where: { workspaceId: home.id, name: { in: ["purchased", "paid_converted", "week_trial_started"] } }, select: { id: true } }));
}

/** What the save page can sell on the spot. Null = it keeps the "sign in" button. */
export interface SaveOffer { remainingMs: number; freeWeek: boolean; declined: boolean }

async function saveOffer(access: DownloadAccess, now = new Date()): Promise<SaveOffer | null> {
  if (!(await saveLinkMayPay(access.user, access.workspace))) return null;
  const offer = await getLaunchOfferState(access.workspace.id, now);
  if (!offer.open || !offer.expiresAt) return null;
  const week = await getWeekTrialState(access.workspace, now, { offerOpen: true });
  return { remainingMs: offer.expiresAt.getTime() - now.getTime(), freeWeek: week.open, declined: week.declined };
}

export interface SaveAd { id: string; assetId: string; headline: string; video: boolean; width: number; height: number; src: string }

/** What the save page shows: the pack's ads this person may download (one file each; every size is in the ZIP). Null = bad or expired link. */
export async function loadSavePage(token: string): Promise<{ ads: SaveAd[]; domain: string; offerRunId: string | null; offer: SaveOffer | null } | null> {
  const access = await saveLinkAccess(token).catch((e) => { if (e instanceof AdsHttpError) return null; throw e; });
  if (!access) return null;
  const run = await prisma.adRun.findUniqueOrThrow({ where: { id: access.runId }, select: { url: true, isTrial: true, ads: { where: { status: "ready" }, orderBy: { index: "asc" }, include: { assets: true } } } });
  assertCanDownload(access.user, access.workspace, run);
  const unlocked = await isBonusUnlocked(access.workspace);
  const locked = await trialLockedIdsForRun(access.runId, unlocked);
  const picks = run.ads.filter((a) => !isReplacedAd(a.qcReport) && !locked.has(a.id)).flatMap((ad) => {
    const files = exportableAssets(ad, unlocked).filter((f) => f.ratio !== "poster");
    const file = files.find((f) => f.ratio === "4:5") ?? files[0];
    return file ? [{ ad, file }] : [];
  });
  const asks = run.isTrial && !isPaidWorkspace(access.workspace);
  const [ads, offer] = await Promise.all([
    Promise.all(picks.map(async ({ ad, file }) => ({ id: ad.id, assetId: file.id, headline: ad.headline, video: file.mime.startsWith("video/"), width: file.width, height: file.height, src: await presignGet(file.storageKey, { seconds: 3600 }) }))),
    asks ? saveOffer(access).catch((e: unknown) => (console.error("[save-page] offer state failed", e), null)) : Promise.resolve(null), // the downloads never wait on the offer
  ]);
  await trackAdsEvent("save_page_opened", { workspaceId: access.workspace.id, userId: access.user.id, runId: access.runId, props: { ads: ads.length, offer: offer ? "first_month" : null } });
  // A free pack: the page may ask if Ozzy should run these ads, and take the payment when the first-month price is open.
  return { ads, domain: domainOf(run.url), offerRunId: asks ? access.runId : null, offer };
}
