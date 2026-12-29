// The public facts about the ads offer, in one place, for every public surface (llms.txt, JSON-LD, pricing hero,
// homepage, metadata, assistant listings). Everything is derived from billing-config and the free-pack limit, so a
// price or pack-size change shows up everywhere. Pure: safe to import from client components.
// Flagship offer (prd.md §1-§4, split 2026-11-22): hire Ozzy's AI Marketing Team = Growth Autopilot (done for you,
// founding price, 10 founding spots). Ozzy Ad Department is the do-it-yourself plan (fresh ads every week + a coach;
// the owner posts them). Every claim here is work the product really does; never promise lead numbers, sales or ROI.
import { AGENCY_ONE_LINE, annualPriceCents, AUTOPILOT_ON_SALE, AUTOPILOT_FIRST_MONTH_CENTS, AUTOPILOT_FOUNDING_LINE, AUTOPILOT_LAUNCH, AUTOPILOT_FOUNDING_SPOTS, AUTOPILOT_REGULAR_PRICE_CENTS, getPlan, LAUNCH_QUARTER, offerFirstPaymentCents, planDisplayName, PLANS_FOR_SALE, UNLOCK_PACK, type AdsPlanTier } from "./billing-config";
export { AUTOPILOT_FIRST_MONTH_CENTS };
import { FREE_TRIAL_ADS, REFERRED_FREE_TRIAL_ADS } from "./bonus-access";

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** The plan the public pages lead with (autopilot: Growth Autopilot, sold as Ozzy's AI Marketing Team). */
export const HERO_PLAN: AdsPlanTier = getPlan("autopilot")!;
/** The do-it-yourself plan (ad_department: Ozzy Ad Department), sold with the $97 first-month launch offer. */
export const DIY_PLAN: AdsPlanTier = getPlan(LAUNCH_QUARTER.plan)!;
/** Is Growth Autopilot (HERO_PLAN) for sale right now? Paused 1 Dec 2026 (billing-config AUTOPILOT_ON_SALE). */
export const AUTOPILOT_SELLING: boolean = AUTOPILOT_ON_SALE;
/** The plan public pages lead with: Growth Autopilot while it's on sale, otherwise Ozzy Ad Department. */
export const LEAD_PLAN: AdsPlanTier = AUTOPILOT_ON_SALE ? HERO_PLAN : DIY_PLAN;

/** The headline promise (prd.md §1). */
export const HERO_HEADLINE = "Local businesses: get a steady flow of customers asking for quotes while we run your Facebook ads";
/** The outcome the hero plan is sold on (lead with this, not with the feature list). Full sentences. */
export const HERO_OUTCOME = "We run your Facebook and Instagram ads and email you every lead within minutes. We pause ads that waste money and add fresh ones every week. You set one budget and read one email a week.";

export const PUBLIC_OFFER = {
  freeAds: FREE_TRIAL_ADS,
  referredFreeAds: REFERRED_FREE_TRIAL_ADS,
  unlockPrice: usd(UNLOCK_PACK.priceCents),
  heroName: planDisplayName(HERO_PLAN),
  /** "Growth Autopilot". */
  heroPlanName: HERO_PLAN.name,
  /** Founding price, locked while subscribed. */
  heroPrice: usd(HERO_PLAN.priceCents),
  /** Standard price, shown as the regular price. */
  heroRegularPrice: usd(AUTOPILOT_REGULAR_PRICE_CENTS),
  foundingSpots: AUTOPILOT_FOUNDING_SPOTS,
  diyName: planDisplayName(DIY_PLAN),
  diyPrice: usd(DIY_PLAN.priceCents),
  diyFirstMonth: usd(offerFirstPaymentCents(LAUNCH_QUARTER)),
  /** Hours after the free ads are ready that the Ad Department first-month price can be bought (server-enforced). */
  launchWindowHours: LAUNCH_QUARTER.windowHours,
} as const;

/** "10 free ads from your website, no card needed (20 if a friend's referral link sent you)". */
export const FREE_PACK_LINE = `${FREE_TRIAL_ADS} free ads from your website, no card needed (${REFERRED_FREE_TRIAL_ADS} if a friend's referral link sent you)`;
/** "$9 'Unlock this pack' unlocks the rest of the pack, once". */
export const UNLOCK_LINE = `The rest of the pack unlocks with any plan or a one-time ${PUBLIC_OFFER.unlockPrice} "${UNLOCK_PACK.name}"`;
/** "Ozzy's AI Marketing Team (Growth Autopilot): $297/month founding price, locked ... (regular price $497/month)". */
export const HERO_PRICE_LINE = `${PUBLIC_OFFER.heroName} (${PUBLIC_OFFER.heroPlanName}): ${PUBLIC_OFFER.heroPrice}/month founding price, locked for as long as you stay subscribed (regular price ${PUBLIC_OFFER.heroRegularPrice}/month)`;
/** "Founding spots: 10 businesses. Connect your Meta account in a minute when you join." */
export const FOUNDING_SPOTS_LINE = AUTOPILOT_FOUNDING_LINE;
/** What the hero plan includes, in plain words (lower-case phrase, used mid-sentence). */
export const HERO_INCLUDES = "fresh ads every week that we launch and run for you as Facebook and Instagram lead ads in your own Meta account. Daily checks pause ads that waste money. You get every lead by email within minutes and a plain-English report each week";
/** "Ozzy Ad Department: $97 the first month, then $197/month" (the first month only within the launch window). */
export const DIY_PRICE_LINE = `${PUBLIC_OFFER.diyName}: ${PUBLIC_OFFER.diyFirstMonth} the first month, then ${PUBLIC_OFFER.diyPrice}/month`;
/** What the DIY plan includes (lower-case phrase). Ozzy sets ads up paused, the owner says OK; nobody here manages the ads for them. */
export const DIY_INCLUDES = "fresh ads from your website every week and a coach that tells you what works. Ozzy sets the ads you pick up in your own Facebook ad account when you say OK, or you post them yourself. He can also set up Google search ads in your own Google Ads account, paused until you press start";

/** Ad spend, always stated next to the offer. */
export const AD_SPEND_LINE = "You pay your ad spend directly to Meta, not through Komendly. It stays inside the monthly limit you set.";
/** No-guarantee line, always stated next to the offer. */
export const NO_GUARANTEE_LINE = "We can't promise a number of leads or sales. That depends on your products, offer and market.";
/** How the Ad Department first-month price really works (the launch coupon, only inside the window after the free ads). */
export const LAUNCH_PRICE_NOTE = `${PUBLIC_OFFER.diyFirstMonth} first month: start within ${PUBLIC_OFFER.launchWindowHours} hours of getting your free ads.`;

/**
 * The terms shown next to every checkout button (auto-renewal disclosure): price, renewal, cancel path, ad spend.
 * `firstPaymentCents` = what today's checkout charges when it differs from the plan price (launch coupon).
 */
export function checkoutTerms(plan: Pick<AdsPlanTier, "priceCents">, opts: { yearly?: boolean; firstPaymentCents?: number } = {}): string {
  const renew = opts.yearly ? `${usd(annualPriceCents(plan as AdsPlanTier))}/year, renews yearly` : `${usd(plan.priceCents)}/month, renews monthly`;
  const today = opts.firstPaymentCents !== undefined && !opts.yearly ? `${usd(opts.firstPaymentCents)} today, then ` : "";
  return `${today}${renew}. Cancel anytime online. You pay for ad spend separately.`;
}

/** The team: role labels for real jobs the system does (prd.md §4). Ozzy is the only character. */
export const HERO_TEAM: readonly { role: string; does: string }[] = [
  { role: "Ozzy, your point of contact", does: "Sends you a plain-English report every week. Tells you when he needs you, like when Meta needs reconnecting." },
  { role: "Learns your business", does: "Reads your website to learn what you sell, who you serve and the questions to ask new customers." },
  { role: "Makes your ads", does: "Writes and designs fresh ads every week from your own website, logo and colors." },
  { role: "Puts them live, inside your limit", does: "Launches your Facebook and Instagram lead ads in your connected Meta account and keeps spend inside your monthly limit." },
  { role: "Google search ads too", does: "Writes your Google search ads from your website and sets them up in your own Google Ads account, paused until you press start. Google bills your card directly." },
  { role: "Pauses what wastes money", does: "Checks results every day, pauses ads that waste money and keeps the ones that work." },
  { role: "Sends you the leads", does: "Emails you each new inquiry within minutes, so you can call them back fast." },
];

/** What the owner does (prd.md §3). Direct Meta OAuth connect once approved. */
export const OWNER_STEPS: readonly string[] = [
  "Join and connect your Facebook and Instagram (Meta) account in a minute",
  "Set a monthly ad budget limit",
  "Read the weekly report",
  "Call your leads",
];

// ---- Growth Autopilot first month (the small first yes for the done-for-you plan, 2026-11-26) ----
/** "$97 your first month, then $297/month". The first month price is server-enforced: finished free pack, 7 days, once. */
export const AUTOPILOT_FIRST_MONTH_LINE = `${usd(AUTOPILOT_FIRST_MONTH_CENTS)} your first month, then ${usd(HERO_PLAN.priceCents)}/month`;
/** Days after the free pack finishes that the first-month price can be bought. */
export const AUTOPILOT_LAUNCH_WINDOW_DAYS = AUTOPILOT_LAUNCH.windowHours / 24;
/** The window, as words (always stated next to the first-month price). */
export const AUTOPILOT_LAUNCH_NOTE = `${usd(AUTOPILOT_FIRST_MONTH_CENTS)} first month: start within ${AUTOPILOT_LAUNCH_WINDOW_DAYS} days of getting your free ads.`;
/**
 * Risk reversal on OUR work, never on their results. True to the system: Meta must be connected WITH the owner, so
 * the 7 days start when they connect it. The 30-day full refund is the existing self-refund (api/ads-billing/self-refund).
 */
export const AUTOPILOT_GUARANTEE_LINE = "Your ads are live in your Facebook account within 7 days of you connecting Meta, or your first month is refunded. You also get a 30-day full refund if you're not happy. We can't promise leads or sales.";
/**
 * The downsell: shown ONLY after "not now" on the done-for-you offer. Different terms and features (you post the ads
 * yourself), not a cheaper Autopilot. Same price as the Ad Department launch offer today.
 */
export const DIY_STEP_DOWN = {
  /** When it may be shown. */
  shownAfter: "autopilot_not_now",
  name: PUBLIC_OFFER.diyName,
  priceLine: DIY_PRICE_LINE,
  firstMonth: PUBLIC_OFFER.diyFirstMonth,
  monthly: PUBLIC_OFFER.diyPrice,
  headline: "Prefer to post them yourself?",
  /** What changes versus the done-for-you plan. */
  terms: `${DIY_INCLUDES}. Nothing runs until you say OK.`,
} as const;

// ---- The ladder, by DELEGATED RESPONSIBILITY (Hormozi $100M Offers: one sentence each; $100M Money Models: anchor) ----
// Each tier answers "who does the work?" in one sentence a buyer can repeat. Growth Autopilot is built but NOT for sale
// while AUTOPILOT_ON_SALE is false (Meta App Review for ads_read / leads_retrieval is not filed), so it shows as a
// waitlist tier with its $497 REFERENCE price (anchor) and never as a buy button. Only real, paused-state facts here.
export type LadderStatus = "for_sale" | "waitlist";
export interface LadderTier {
  key: "starter" | "ad_department" | "autopilot" | "agency";
  name: string;
  /** Who does the work, two or three words. */
  doer: string;
  /** "$49/month". Autopilot's is its regular reference price while it is not for sale. */
  priceLabel: string;
  /** One sentence. */
  oneLine: string;
  status: LadderStatus;
}
export const AUTOPILOT_WAITLIST_NOTE = "Not open yet: it needs Meta's approval for the permissions it uses before we can sell it. Join the waitlist and you hear first.";
export const LADDER_HEADING = "Pick how much you hand to Ozzy";
export const OFFER_LADDER: readonly LadderTier[] = [
  { key: "starter", name: "Starter", doer: "You make it", priceLabel: `${usd(getPlan("starter")!.priceCents)}/month`, oneLine: "Tools: you make the ads and videos, Ozzy's tools do the heavy lifting.", status: "for_sale" },
  { key: "ad_department", name: DIY_PLAN.displayName ?? DIY_PLAN.name, doer: "Ozzy makes it, you approve", priceLabel: `${usd(DIY_PLAN.priceCents)}/month`, oneLine: "Ozzy makes fresh ads and a plan every week and coaches you; you approve and post them.", status: "for_sale" },
  { key: "autopilot", name: HERO_PLAN.name, doer: "Ozzy does it, inside your limits", priceLabel: `${usd(AUTOPILOT_ON_SALE ? HERO_PLAN.priceCents : AUTOPILOT_REGULAR_PRICE_CENTS)}/month`, oneLine: "Ozzy launches and runs your ads inside the budget and rules you set, and reports back.", status: AUTOPILOT_ON_SALE ? "for_sale" : "waitlist" },
  { key: "agency", name: "Agency", doer: "You, for many clients", priceLabel: `${usd(getPlan("agency")!.priceCents)}/month`, oneLine: AGENCY_ONE_LINE, status: "for_sale" },
];

// ---- Outcome-first positioning (Hormozi value equation: dream outcome x likelihood / (time delay x effort)) ----
// Dream outcome: ads that keep working because they never go stale, without becoming a marketer (never promise leads,
// sales or ROI). Likelihood: you see your own free ads and a free account audit BEFORE you pay, and the guarantee covers
// the work. Time delay: free ads in minutes, fresh ones every Monday. Effort: Ozzy makes them, you approve.
// "AI ad generator" stays a search keyword only (layout keywords, metadata tail); it is no longer what we say we are.
export const POSITIONING_TITLE = "Komendly: Your AI Ad Department for Facebook, Instagram and Google";
export const POSITIONING_ONE_LINE = "Your AI ad department: Ozzy makes your ads every week and tells you what's working. You approve and post.";
export const POSITIONING_DESCRIPTION = `Komendly is your AI ad department for Facebook, Instagram and Google. Paste your website: see ${PUBLIC_OFFER.freeAds} free ads and a free account audit, no card. Ozzy then makes fresh ads every week and coaches you on what to keep. You approve and post.`;
