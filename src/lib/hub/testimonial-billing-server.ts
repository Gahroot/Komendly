// Server loader for testimonial billing context (active Ozzy plan on owned workspaces + CreditPurchase history).
import { prisma } from "@/lib/prisma";
import {
  classifyCreditPurchases,
  ozzyPlanFromWorkspace,
  pickBestOzzyWorkspace,
  type UserOzzyPlan,
  type UserTestimonialPurchases,
} from "./testimonial-billing";

export interface TestimonialBillingContext {
  ozzyPlan: UserOzzyPlan | null;
  testimonialPurchases: UserTestimonialPurchases;
}

const EMPTY_PURCHASES: UserTestimonialPurchases = {
  totalCount: 0,
  oneTimeCount: 0,
  oneTimeMinutes: 0,
  planGrantCount: 0,
  planGrantMinutes: 0,
  hasLaunchKit: false,
  hasVideoPack: false,
};

export async function loadTestimonialBillingContext(userId: string): Promise<TestimonialBillingContext> {
  try {
    const [workspaces, purchases] = await Promise.all([
      prisma.adsWorkspace
        ?.findMany?.({
          where: { OR: [{ ownerId: userId }, { members: { some: { userId, role: "owner" } } }] },
          orderBy: { createdAt: "asc" },
          select: { adsPlan: true, subscriptionStatus: true, suspendedAt: true, currentPeriodEnd: true },
        })
        .catch(() => []),
      prisma.creditPurchase
        ?.findMany?.({
          where: { userId },
          select: { stripePaymentId: true, minutes: true, amountPaid: true },
        })
        .catch(() => []),
    ]);

    const bestWs = pickBestOzzyWorkspace(Array.isArray(workspaces) ? workspaces : []);
    return {
      ozzyPlan: ozzyPlanFromWorkspace(bestWs),
      testimonialPurchases: classifyCreditPurchases(Array.isArray(purchases) ? purchases : []),
    };
  } catch {
    return { ozzyPlan: null, testimonialPurchases: EMPTY_PURCHASES };
  }
}

export async function hasOzzyTestimonialPlan(userId: string): Promise<boolean> {
  const { ozzyPlan } = await loadTestimonialBillingContext(userId);
  return Boolean(
    ozzyPlan?.active &&
      ozzyPlan.testimonialsPerMonth > 0 &&
      (ozzyPlan.subscriptionStatus === "active" || ozzyPlan.subscriptionStatus === "trialing"),
  );
}
