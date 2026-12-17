import { NextResponse } from "next/server";
import { getBalance } from "@/lib/ads/credits";
import { TRIAL_GRANT } from "@/lib/ads/contracts";
import { expiringCredits, trialStaticCountFor } from "@/lib/ads/referrals";
import type { WorkspaceView } from "@/lib/ads/run-types";
import { unlimitedPassActive } from "@/lib/ads/billing-config";
import { loadPurchaseState } from "@/lib/ads/billing-view-server";
import { adsErrorResponse, getOrCreateWorkspace, isPaidWorkspace, requireUser } from "@/lib/ads/workspace";

export async function GET() {
  try {
    const user = await requireUser();
    const ws = await getOrCreateWorkspace(user);
    const isPaid = isPaidWorkspace(ws);
    const trialCap = Number(process.env.ADS_TRIAL_STATIC_COUNT) || TRIAL_GRANT.static;
    const [balance, bought, trialStatic] = await Promise.all([
      getBalance(ws.id),
      isPaid ? Promise.resolve(null) : loadPurchaseState(ws.id), // a $9 / $19 buyer is not "Free"
      trialStaticCountFor(ws.id, trialCap),
    ]);
    const view: WorkspaceView = {
      id: ws.id,
      name: ws.name,
      plan: ws.adsPlan,
      isPaid,
      trialAvailable: !isPaid && !ws.trialUsedAt,
      balance,
      emailVerified: Boolean(user.emailVerifiedAt),
      email: user.email,
      trialStatic,
      expiring: await expiringCredits(ws.id, balance),
      unlimitedUntil: unlimitedPassActive(ws) && ws.unlimitedUntil ? ws.unlimitedUntil.toISOString() : null,
      packUnlocked: Boolean(bought?.unlockedPack),
      editPassUntil: bought?.editPassEnds ? bought.editPassEnds.toISOString() : null,
    };
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
