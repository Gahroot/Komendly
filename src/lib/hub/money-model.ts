// One Ozzy money model across all three apps (goal ezmotionkom). Client-safe (pure data).
// Hormozi sequence: Attraction -> Upsell (at peak value) -> Downsell -> Continuity.
//
// ONE wallet: Ozzy credits in the workspace ledger (CreditLedger), spent by Ad Packs (1/static ad, 5/motion ad)
// and Ozzy Studio (5-8/new video, revisions per src/lib/studio/contracts.ts STUDIO_PRICE).
// Testimonial videos are SCARCE: never paid with credits. Only Scale (1/mo) and Agency (3/mo) include them
// (granted as testimonial minutes on User via the ads billing webhook), plus expensive one-off packs.
// Real cost: ~$4.2-4.9 per 30s testimonial (FAL) vs ~$0.27-0.53 per credit at list (pennies on Codex).
//
// Plans/prices are the EXISTING Stripe ads plans (no new subscription prices). Existing testimonial
// subscribers (User.plan starter/pro/enterprise) are grandfathered: shown as "Legacy testimonials plan" in the hub,
// with a one-click switch offer to an Ozzy plan.
import { ADS_GUARANTEE, ADS_PLANS, isPlanForSale, type AdsPlanKey, planUsageLine } from "../ads/billing-config";

/** Testimonial videos (1 video = up to 60s = 1 testimonial minute) included per month by plan. */
export const TESTIMONIALS_PER_MONTH: Record<AdsPlanKey, number> = { starter: 0, ad_department: 0, autopilot: 0, growth: 0, scale: 1, agency: 3 };

/** Monthly Ozzy plans currently for sale that include AI testimonial videos (derived from billing-config). */
export function testimonialMonthlyPlans(): AdsPlanKey[] {
  return (Object.keys(TESTIMONIALS_PER_MONTH) as AdsPlanKey[]).filter(
    (k) => TESTIMONIALS_PER_MONTH[k] > 0 && isPlanForSale(k),
  );
}

/** Plain display names of live monthly plans that include testimonials (never names hidden plans to new buyers). */
export function testimonialPlansLabel(): string {
  const names = testimonialMonthlyPlans().map((k) => ADS_PLANS.find((p) => p.key === k)?.name ?? k);
  if (names.length === 0) return "Agency";
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Attraction offers (free, no card). */
export const ATTRACTION = {
  adPack: "10 free ads from your website",
  studio: "1 free Ozzy Studio video, no watermark, made by chatting with Ozzy",
  studioInvite: "Give a friend 2 free Studio videos; get 1 more free video when they join",
} as const;

/**
 * Studio launch offer (upsell at peak value): shown for 72h after the first free Studio video is delivered
 * (AdsWorkspace.studioOfferReadyAt). Since 2026-11-11 = the hero plan (Ozzy Ad Department, 20x Starter usage)
 * with the same first-month coupon as the trial launch offer ($100 off: $97 today). bonusCredits = 0: the plan's
 * own monthly credits are the value. Checkout metadata offer=studio_launch; the server enforces the window.
 */
export const STUDIO_LAUNCH_OFFER = {
  key: "studio_launch",
  name: "Ozzy Studio Launch",
  plan: "ad_department" as AdsPlanKey,
  bonusCredits: 0,
  windowHours: 72,
  headline: "Keep Ozzy on your team",
  stack: [
    "20x Starter usage for Studio videos and Ad Packs",
    "6 fresh ads every Monday, made for you",
    "Ozzy Ad Coach: he tells you what's working",
    "First month $97 instead of $197 (only for the next 72 hours)",
    ADS_GUARANTEE,
  ],
} as const;

/** Downsells after a declined/cancelled checkout (existing prices): Starter monthly, then the 10-credit top-up. */
export const DOWNSELLS = ["starter", "topup_10"] as const;

/** Display copy for each plan across all apps (pricing page, hub, billing). */
export function planAppsSummary(key: AdsPlanKey): string[] {
  const p = ADS_PLANS.find((x) => x.key === key);
  if (!p) return [];
  const t = TESTIMONIALS_PER_MONTH[key];
  const plansNote = `AI testimonial videos: ${testimonialPlansLabel()} only`;
  if (p.usageMultiple) {
    return [
      planUsageLine(p),
      "Ozzy Autopilot: fresh ads + a new video every Monday (5 static + 1 animated + a 15s video)",
      "Ozzy Ad Coach: he tells you what's working and makes more of it",
      t > 0 ? `${t} AI testimonial videos / month` : plansNote,
    ];
  }
  return [
    `${p.monthlyCredits} Ozzy credits / month for Ad Packs and Ozzy Studio`,
    `About ${Math.floor(p.monthlyCredits / 5)} Studio videos or ${p.monthlyCredits} static ads`,
    t > 0 ? `${t} AI testimonial video${t === 1 ? "" : "s"} / month` : plansNote,
    "All sizes (4:5, 1:1, 9:16) and animated ads",
  ];
}

export function isStudioLaunchOfferOpen(readyAt: Date | null | undefined, now: Date): boolean {
  if (!readyAt) return false;
  const t = now.getTime() - readyAt.getTime();
  return t >= 0 && t < STUDIO_LAUNCH_OFFER.windowHours * 3_600_000;
}
