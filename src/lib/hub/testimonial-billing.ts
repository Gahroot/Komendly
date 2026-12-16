// Testimonial billing classification and presentation helpers shared across /api/auth/me, /dashboard/billing, /dashboard/settings, and offer gates.
// Keeps Ozzy Scale/Agency monthly testimonial entitlements distinct from one-time pack buyers (Launch Kit / 5-video pack).

import { getPlan, type AdsPlanKey } from "@/lib/ads/billing-config";
import { isPaidWorkspace, type PaidCheckWorkspace } from "@/lib/ads/billing-gates";
import { FIRST_VIDEO_OFFER, VIDEO_PACK_OFFER } from "@/lib/first-video-offer";
import { TESTIMONIALS_PER_MONTH } from "@/lib/hub/money-model";
import { PLAN_TESTIMONIALS_PREFIX } from "@/lib/hub/plan-testimonials";

export interface UserOzzyPlan {
  key: string;
  name: string;
  active: boolean;
  subscriptionStatus: string;
  testimonialsPerMonth: number;
  currentPeriodEnd: string | null;
}

export interface UserTestimonialPurchases {
  totalCount: number;
  oneTimeCount: number;
  oneTimeMinutes: number;
  planGrantCount: number;
  planGrantMinutes: number;
  hasLaunchKit: boolean;
  hasVideoPack: boolean;
}

export interface TestimonialBillingUserLike {
  plan: string;
  subscriptionStatus: string;
  stripeSubscriptionId?: string | null;
  minutesUsed?: number;
  minutesLimit?: number;
  bonusMinutes: number;
  currentPeriodEnd?: string | null;
  cancelAtPeriodEnd?: boolean;
  ozzyPlan?: UserOzzyPlan | null;
  testimonialPurchases?: UserTestimonialPurchases | null;
}

export type WorkspaceBillingCandidate = PaidCheckWorkspace & {
  currentPeriodEnd?: Date | string | null;
};

/** Pick the strongest workspace for entitlement checks: paid testimonial plan > other paid Ozzy plan > first workspace. */
export function pickBestOzzyWorkspace<T extends WorkspaceBillingCandidate>(workspaces: ReadonlyArray<T>): T | null {
  if (workspaces.length === 0) return null;
  const rank = (w: T): number => {
    const paid = isPaidWorkspace(w) ? 1 : 0;
    const tier = getPlan(w.adsPlan);
    const videos = tier ? (TESTIMONIALS_PER_MONTH[tier.key as AdsPlanKey] ?? 0) : 0;
    if (paid && videos > 0) return 300 + videos;
    if (paid) return 200;
    if (tier) return 100 + videos;
    return 0;
  };
  return workspaces.reduce((best, cur) => (rank(cur) > rank(best) ? cur : best));
}

export function ozzyPlanFromWorkspace(ws: WorkspaceBillingCandidate | null | undefined): UserOzzyPlan | null {
  if (!ws) return null;
  const tier = getPlan(ws.adsPlan);
  if (!tier) return null;
  const testimonialsPerMonth = TESTIMONIALS_PER_MONTH[tier.key as AdsPlanKey] ?? 0;
  const currentPeriodEnd = ws.currentPeriodEnd instanceof Date ? ws.currentPeriodEnd.toISOString() : (ws.currentPeriodEnd ?? null);
  return {
    key: tier.key,
    name: tier.name,
    active: isPaidWorkspace(ws),
    subscriptionStatus: ws.subscriptionStatus,
    testimonialsPerMonth,
    currentPeriodEnd,
  };
}

export function classifyCreditPurchases(
  purchases: ReadonlyArray<{ stripePaymentId: string; minutes: number; amountPaid: number }>,
): UserTestimonialPurchases {
  let oneTimeCount = 0;
  let oneTimeMinutes = 0;
  let planGrantCount = 0;
  let planGrantMinutes = 0;
  let hasLaunchKit = false;
  let hasVideoPack = false;

  for (const p of purchases) {
    const mins = Math.max(0, p.minutes);
    if (p.stripePaymentId.startsWith(PLAN_TESTIMONIALS_PREFIX)) {
      planGrantCount += 1;
      planGrantMinutes += mins;
      continue;
    }
    oneTimeCount += 1;
    oneTimeMinutes += mins;
    if (p.minutes === FIRST_VIDEO_OFFER.minutes && p.amountPaid < 5000) {
      hasLaunchKit = true;
    } else if (p.minutes === VIDEO_PACK_OFFER.minutes && p.amountPaid <= VIDEO_PACK_OFFER.priceCents) {
      hasVideoPack = true;
    }
  }

  return {
    totalCount: purchases.length,
    oneTimeCount,
    oneTimeMinutes,
    planGrantCount,
    planGrantMinutes,
    hasLaunchKit,
    hasVideoPack,
  };
}

export function hasLegacyTestimonialSubscription(
  u: Pick<TestimonialBillingUserLike, "subscriptionStatus"> | null | undefined,
): boolean {
  return u?.subscriptionStatus === "active" || u?.subscriptionStatus === "trialing";
}

export function hasActiveOzzyTestimonials(
  u: Pick<TestimonialBillingUserLike, "ozzyPlan"> | null | undefined,
): boolean {
  return Boolean(u?.ozzyPlan?.active && u.ozzyPlan.testimonialsPerMonth > 0);
}

export function oneTimeTestimonialPackName(
  u: Pick<TestimonialBillingUserLike, "bonusMinutes" | "testimonialPurchases"> | null | undefined,
): string | null {
  if (!u) return null;
  if (u.testimonialPurchases) {
    const tp = u.testimonialPurchases;
    if (tp.oneTimeCount === 0 && u.bonusMinutes <= 0) return null;
    if (tp.hasLaunchKit && tp.hasVideoPack) return "Video packs";
    if (tp.hasVideoPack) return VIDEO_PACK_OFFER.name;
    if (tp.hasLaunchKit) return FIRST_VIDEO_OFFER.name;
    if (tp.oneTimeCount > 0 || u.bonusMinutes > 0) return "Extra videos";
    return null;
  }
  return u.bonusMinutes > 0 ? FIRST_VIDEO_OFFER.name : null;
}

export function testimonialPlanDisplayName(u: TestimonialBillingUserLike | null | undefined): string {
  if (!u) return "None";
  if (hasLegacyTestimonialSubscription(u)) return (u.plan[0]?.toUpperCase() ?? "") + u.plan.slice(1);
  if (hasActiveOzzyTestimonials(u)) return `Ozzy ${u.ozzyPlan!.name}`;
  const pack = oneTimeTestimonialPackName(u);
  return pack ? `${pack} (one-time)` : "No plan yet";
}

export function testimonialUsageSummary(u: TestimonialBillingUserLike | null | undefined): string {
  const used = u?.minutesUsed ?? 0;
  const limit = u?.minutesLimit ?? 0;
  const bonus = u?.bonusMinutes ?? 0;
  if (hasActiveOzzyTestimonials(u) && !hasLegacyTestimonialSubscription(u)) {
    const ozzy = u!.ozzyPlan!;
    const packMins = u?.testimonialPurchases?.oneTimeMinutes ?? 0;
    return packMins > 0
      ? `${used} of ${limit} used · ${ozzy.testimonialsPerMonth}/mo with Ozzy ${ozzy.name} + ${packMins} from packs`
      : `${used} of ${limit} used · ${ozzy.testimonialsPerMonth}/mo included with Ozzy ${ozzy.name} (monthly videos don't roll over)`;
  }
  return `${used} of ${limit} used · ${bonus} extra from packs (never expire)`;
}

export function testimonialPurchaseCountForOffer(
  u: Pick<TestimonialBillingUserLike, "bonusMinutes" | "testimonialPurchases">,
): number {
  if (u.testimonialPurchases != null) return u.testimonialPurchases.totalCount > 0 ? 1 : 0;
  return u.bonusMinutes > 0 ? 1 : 0;
}

export interface TestimonialSettingsView {
  show: boolean;
  planLabel: string;
  statusLabel: string;
  active: boolean;
  legacyTestimonialPlan: boolean;
}

export function testimonialSettingsView(
  user: Pick<TestimonialBillingUserLike, "plan" | "subscriptionStatus" | "bonusMinutes" | "ozzyPlan" | "testimonialPurchases"> | null | undefined,
  adsWorkspace?: { isPaid?: boolean; plan?: string; status?: string } | null,
): TestimonialSettingsView {
  const legacyPlan = ["starter", "pro", "enterprise"].includes(user?.plan ?? "");
  const legacyActive = user?.subscriptionStatus === "active" && legacyPlan;
  if (legacyActive && user) {
    return {
      show: true,
      planLabel: (user.plan[0]?.toUpperCase() ?? "") + user.plan.slice(1),
      statusLabel: "Active",
      active: true,
      legacyTestimonialPlan: true,
    };
  }

  const ozzyFromUser = hasActiveOzzyTestimonials(user) ? user!.ozzyPlan! : null;
  const adsPlanTier = adsWorkspace?.isPaid && adsWorkspace.plan ? getPlan(adsWorkspace.plan) : null;
  const adsTestimonials = adsPlanTier ? (TESTIMONIALS_PER_MONTH[adsPlanTier.key as AdsPlanKey] ?? 0) : 0;
  const ozzyActive = ozzyFromUser
    ? { name: ozzyFromUser.name, videos: ozzyFromUser.testimonialsPerMonth, status: ozzyFromUser.subscriptionStatus }
    : adsWorkspace?.isPaid && adsTestimonials > 0 && adsPlanTier
      ? { name: adsPlanTier.name, videos: adsTestimonials, status: adsWorkspace.status ?? "active" }
      : null;

  if (ozzyActive) {
    const pastDue = ozzyActive.status === "past_due";
    return {
      show: true,
      planLabel: `Ozzy ${ozzyActive.name} (${ozzyActive.videos}/mo)`,
      statusLabel: pastDue ? "Payment due" : "Active",
      active: !pastDue,
      legacyTestimonialPlan: false,
    };
  }

  const packName = oneTimeTestimonialPackName(user);
  if (packName && (user?.bonusMinutes ?? 0) > 0) {
    return {
      show: true,
      planLabel: packName,
      statusLabel: "One-time purchase",
      active: false,
      legacyTestimonialPlan: false,
    };
  }

  return {
    show: false,
    planLabel: "",
    statusLabel: "",
    active: false,
    legacyTestimonialPlan: false,
  };
}
