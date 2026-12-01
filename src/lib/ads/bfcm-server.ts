// Server half of the BFCM offer: what this workspace may buy right now (server clock, real deadline).
import { BFCM_ANNUAL_PRICES, priceIdFor, UNLOCK_PACK, UNLOCK_PACK_NOTE } from "./billing-config";
import { bfcmAnnualPlanForSale, BFCM_ENDS_AT, isBfcmActive, type BfcmState } from "./bfcm";
import { foundingSpotsLeft } from "./founding-spots";
import { prisma } from "@/lib/prisma";
import { freeTrialAdsFor } from "./bonus-access";
import { isBonusUnlockedById, isReferredWorkspace } from "./bonus-unlock";
import { packHasLockedAds } from "./offer-value";


/** null = the offer isn't running (after the deadline, or a suspended workspace). */
export async function getBfcmState(ws: { id: string; suspendedAt?: Date | null; stripeSubscriptionId?: string | null; subscriptionStatus: string }, now: Date = new Date()): Promise<BfcmState | null> {
  if (!isBfcmActive(now) || ws.suspendedAt) return null;
  const unlockBought = Boolean(await prisma.creditLedger.findFirst({ where: { workspaceId: ws.id, reason: "topup", note: UNLOCK_PACK_NOTE, delta: { gt: 0 } }, select: { id: true } }));
  const subscribed = Boolean(ws.stripeSubscriptionId) && ["active", "trialing", "past_due"].includes(ws.subscriptionStatus);
  // Growth Autopilot's annual price only while it is on sale (AUTOPILOT_ON_SALE); no founding-spot count otherwise.
  const autopilotOn = bfcmAnnualPlanForSale("autopilot");
  const spotsLeft = autopilotOn ? await foundingSpotsLeft(prisma).catch(() => null) : null;
  // The $9 unlocks a finished free pack, and only makes sense while that pack has locked ads (past the free limit, or bonus ads).
  const packs = unlockBought || subscribed ? [] : await prisma.adRun.findMany({ where: { workspaceId: ws.id, isTrial: true, status: { in: ["completed", "partial"] } }, select: { ads: { select: { id: true, index: true, status: true, visualBrief: true, qcReport: true } } } });
  const free = packs.length ? freeTrialAdsFor(await isReferredWorkspace(ws.id)) : 0;
  const pack = packs.some((p) => packHasLockedAds(p.ads, free)) && !(await isBonusUnlockedById(ws.id));
  const annual = subscribed ? [] : BFCM_ANNUAL_PRICES.filter((b) => Boolean(process.env[b.priceEnv]) && (b.plan !== "autopilot" || (autopilotOn && spotsLeft !== 0))).map((b) => b.plan);
  return { endsAt: BFCM_ENDS_AT.toISOString(), serverNow: now.toISOString(), unlockBought, unlockAvailable: Boolean(pack) && Boolean(priceIdFor(UNLOCK_PACK)), annual, spotsLeft };
}
