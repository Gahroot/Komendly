// What the public (cached) /giveaway page may show THIS signed-in visitor: entered or not, and whether the runner-up
// $97 first month is really open for them (same rule the checkout enforces via getLaunchOfferState). Read-only: never
// creates a workspace. Signed out = 401 (the page stays as rendered). Never cached.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isPaidWorkspace } from "@/lib/ads/billing-gates";
import { isBillingConfigured } from "@/lib/ads/billing-stripe";
import { offerCouponId, priceIdFor } from "@/lib/ads/billing-config";
import { RUNNER_UP_OFFER } from "@/lib/ads/giveaway-config";
import { giveawayStatus } from "@/lib/ads/giveaway-server";
import { getGiveawayOfferUntil } from "@/lib/ads/launch-offer";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers });
    const member = await prisma.adsWorkspaceMember.findFirst({ where: { userId: user.id }, orderBy: { createdAt: "asc" }, include: { workspace: true } });
    const ws = member?.workspace ?? null;
    const status = await giveawayStatus(user.id, ws?.id ?? null);
    const paid = ws ? isPaidWorkspace(ws) : false;
    const buyable = isBillingConfigured() && Boolean(priceIdFor(RUNNER_UP_OFFER) && offerCouponId(RUNNER_UP_OFFER));
    const until = ws && status.entered && !paid && !ws.suspendedAt && buyable ? await getGiveawayOfferUntil(ws.id) : null;
    const shopify = until && ws ? await shopifyBillingFor({ userId: user.id, workspaceId: ws.id }) : null;
    const offerUntil = shopify ? null : until;
    return NextResponse.json({ signedIn: true, entered: status.entered, drawnWinner: status.drawnWinner, onPlan: paid, offer: offerUntil ? { open: true, expiresAt: offerUntil.toISOString() } : { open: false } }, { headers });
  } catch {
    return NextResponse.json({ signedIn: true, entered: false, drawnWinner: false, onPlan: false, offer: { open: false } }, { headers });
  }
}
