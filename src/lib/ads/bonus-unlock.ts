// Server-side paid status for unlocking trial bonus ads (see bonus-access.ts for the pure rules).
import type { AdsWorkspace } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isPaidWorkspace } from "./billing-gates";
import { billTo, withHome } from "./client-workspaces";
import { freeTrialAdsFor, hasBonusAccess, trialLockedAdIds } from "./bonus-access";

type WorkspacePaidFields = Pick<AdsWorkspace, "id" | "adsPlan" | "subscriptionStatus" | "suspendedAt">;

/** Paid plan / Launch Quarter (adsPlan + active status) or any credit pack ever bought (CreditLedger reason topup). */
export async function isBonusUnlocked(ws: WorkspacePaidFields): Promise<boolean> {
  if (ws.suspendedAt) return false;
  if (isPaidWorkspace(ws)) return true;
  const topup = await prisma.creditLedger.findFirst({ where: { workspaceId: await billTo(prisma, ws.id), reason: "topup", delta: { gt: 0 } }, select: { id: true } });
  return hasBonusAccess({ isPaid: false, hasPurchasedCredits: Boolean(topup) });
}

export async function isBonusUnlockedById(workspaceId: string): Promise<boolean> {
  const ws = await prisma.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { id: true, adsPlan: true, subscriptionStatus: true, suspendedAt: true, parentWorkspaceId: true } });
  return ws ? isBonusUnlocked(await withHome(prisma, ws)) : false;
}

export function trialBonusEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.ADS_TRIAL_BONUS;
  return v === "1" || v === "true" || v === "on";
}

/** Main ads of one trial run past the free limit (empty when the workspace has unlocked, or the run isn't a trial). */
export async function trialLockedIdsForRun(runId: string, unlocked: boolean): Promise<Set<string>> {
  if (unlocked) return new Set();
  const run = await prisma.adRun.findUnique({ where: { id: runId }, select: { isTrial: true, workspaceId: true, ads: { select: { id: true, index: true, status: true, visualBrief: true, qcReport: true } } } });
  if (!run?.isTrial) return new Set();
  return trialLockedAdIds(run, run.ads, false, freeTrialAdsFor(await isReferredWorkspace(run.workspaceId)));
}

/** Non-rejected referral (same rule as referrals.ts hasActiveReferral; kept here to avoid an import cycle). */
export async function isReferredWorkspace(workspaceId: string): Promise<boolean> {
  const r = await prisma.adsReferral.findUnique({ where: { referredWorkspaceId: workspaceId }, select: { status: true } });
  return !!r && r.status !== "rejected";
}
