// What the pricing page may say about the $97 first month to THIS viewer, from the same server facts the checkout route
// enforces (finished free ads, 72h window, coupon + price configured, not already on a plan). Read-only: never creates a workspace.
import { isPaidWorkspace } from "./billing-gates";
import { isBillingConfigured } from "./billing-stripe";
import { LAUNCH_QUARTER, offerCouponId, priceIdFor } from "./billing-config";
import { getLaunchOfferState } from "./launch-offer";
import { firstMonthView, type FirstMonthView } from "./plan-checkout";
import { prisma } from "@/lib/prisma";

export interface PricingViewer {
  firstMonth: FirstMonthView;
  /** Already on a paid plan: the pricing page sends them to Billing instead of a second checkout. */
  onPlan: boolean;
}

export async function pricingViewer(user: { id: string } | null, now: Date = new Date()): Promise<PricingViewer> {
  const buyable = isBillingConfigured() && Boolean(priceIdFor(LAUNCH_QUARTER) && offerCouponId(LAUNCH_QUARTER));
  if (!user) return { firstMonth: firstMonthView({ signedIn: false, paid: false, suspended: false, buyable }), onPlan: false };
  const member = await prisma.adsWorkspaceMember.findFirst({ where: { userId: user.id }, orderBy: { createdAt: "asc" }, include: { workspace: true } });
  const ws = member?.workspace;
  if (!ws) return { firstMonth: firstMonthView({ signedIn: true, paid: false, suspended: false, buyable }), onPlan: false };
  const paid = isPaidWorkspace(ws);
  return { firstMonth: firstMonthView({ signedIn: true, paid, suspended: Boolean(ws.suspendedAt), buyable, window: paid ? undefined : await getLaunchOfferState(ws.id, now) }), onPlan: paid };
}

export async function firstMonthForViewer(user: { id: string } | null, now: Date = new Date()): Promise<FirstMonthView> {
  return (await pricingViewer(user, now)).firstMonth;
}
