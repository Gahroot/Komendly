// Launch offer value stack: every line is computed from billing-config, nothing invented. Pure.
import { AD_DEPARTMENT_STACK, ADS_GUARANTEE, type AdsLaunchOffer, AUTOPILOT_LAUNCH, AUTOPILOT_ON_SALE, getPlan, LAUNCH_QUARTER, offerFirstPaymentCents, offerSavingsCents, stackTotalUsd, UNLOCK_PACK } from "./billing-config";
import { OZZY_LAUNCH_LINE, OZZY_SPEND_LINE } from "./ozzy-offer";
import { BFCM_PROMO, topupCreditsFor } from "./bfcm";
import { bonusLabel, isReplacedAd, parseBonus, trialLockedAdIds, type BonusSummary, type LockCandidate } from "./bonus-access";

const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;

/** Price per credit (1 credit = 1 single-size ad) for the offer vs the plan it is based on, in cents. */
export function offerPerAdCents(offer: AdsLaunchOffer = LAUNCH_QUARTER): { offer: number; plan: number } {
  const plan = getPlan(offer.plan);
  return {
    offer: offer.creditsPerPeriod > 0 ? Math.round(offer.priceCents / offer.creditsPerPeriod) : 0,
    plan: plan && plan.monthlyCredits > 0 ? Math.round(plan.priceCents / plan.monthlyCredits) : 0,
  };
}

export function launchQuarterValueStack(bonus: BonusSummary | null, offer: AdsLaunchOffer = LAUNCH_QUARTER): string[] {
  const plan = getPlan(offer.plan);
  if (plan?.weeklyDrop) {
    // Ozzy Ad Department: fresh ads every week + a coach, stated values, then price, renewal, cancel path, ad spend and the
    // refund. Launching is the owner's call: Ozzy sets ads up in their own Meta account only after their OK and everything
    // starts paused (meta/access.ts: paid plans; meta/core/mapping.ts: PAUSED). Never a promise of results.
    const lines = AD_DEPARTMENT_STACK.map((i) => `${i.bonus ? "Bonus: " : ""}${i.label}: ${i.detail} (worth $${i.valueUsd}/month)`);
    if (bonus?.locked) lines.push(`Unlocks your ${bonusLabel(bonus)} right away`);
    lines.push(`Total value $${stackTotalUsd().toLocaleString("en-US")}/month. Your first month: ${usd(offerFirstPaymentCents(offer))} (save ${usd(offerSavingsCents(offer))}), then ${usd(plan.priceCents)}/month, renews monthly. Cancel anytime online`);
    lines.push(`${OZZY_LAUNCH_LINE}. ${OZZY_SPEND_LINE}`);
    lines.push(`${ADS_GUARANTEE} Results vary: we don't promise a number of leads or sales.`);
    return lines;
  }
  const per = offerPerAdCents(offer);
  const lines = [
    `${offer.creditsPerPeriod} new ads every ${offer.intervalMonths} months (1 credit = 1 ad)`,
    `+${offer.firstPeriodBonus} bonus credits on your first payment`,
    `${usd(per.offer)} per ad vs ${usd(per.plan)} on ${plan?.name ?? "monthly"}: save ${usd(offerSavingsCents(offer))} over ${offer.intervalMonths} months`,
    "Stories/Reels 9:16 versions, all 5 awareness levels, animated ads",
  ];
  if (bonus?.locked) lines.push(`Unlocks your ${bonusLabel(bonus)} right away`);
  lines.push(ADS_GUARANTEE);
  return lines;
}

/** "71h 12m" / "12m 05s" countdown text; empty when expired. */
export function formatCountdown(ms: number): string {
  if (ms <= 0) return "";
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s % 60).padStart(2, "0")}s`;
}

/** Download-moment modal: once per run per offer state, and at most `sessionCap` modals per state per browser session. */
export function shouldShowOfferModal(args: { shownForRun: boolean; shownThisSession: number; sessionCap?: number; offerOpen: boolean }): boolean {
  return args.offerOpen && !args.shownForRun && args.shownThisSession < (args.sessionCap ?? 1);
}

/**
 * Offer UI on a trial run may only render (and send its "shown" events) once the workspace and the server's Launch
 * Quarter state are loaded. Rendering earlier showed "no Launch Quarter" to users inside the window and logged
 * upsell_shown launchOffer:false / locked_bonus_shown offerOpen:false (run cmwc7iamu00066ur5udk9p0vo, 2026-11-11).
 */
export function offerStateSettled(args: { isTrial: boolean; workspaceLoaded: boolean; isPaid: boolean; offerSettled: boolean }): boolean {
  if (!args.isTrial) return true;
  if (!args.workspaceLoaded) return false;
  return args.isPaid || args.offerSettled;
}

export type TrialOfferStage = "none" | "launch_quarter" | "unlock_pack";

/**
 * One offer at a time on a trial run: nothing before LAUNCH_OFFER_MIN_READY ads are ready; the Launch Quarter while its
 * window is open and not dismissed; then the $9 "Unlock this pack" downsell, only while bonus ads are locked.
 */
export function trialOfferStage(args: { trialUnpaid: boolean; readyAds: number; minReady: number; launchOpen: boolean; launchDismissed: boolean; bonusLocked: boolean; unlockAvailable: boolean }): TrialOfferStage {
  if (!args.trialUnpaid || args.readyAds < args.minReady) return "none";
  if (args.launchOpen && !args.launchDismissed) return "launch_quarter";
  return args.bonusLocked && args.unlockAvailable ? "unlock_pack" : "none";
}

/**
 * One ask at a time on a finished free pack: while the $9 unlock is on sale it is THE offer (beside the locked ads); plans shrink to
 * one small link and no sales modal or fixed buy bar opens. Right after buying it, only the thank-you shows.
 */
export function singleOfferMode(a: { trialUnpaid: boolean; done: boolean; unlockNow: boolean; justUnlocked: boolean }): boolean {
  return a.trialUnpaid && a.done && a.unlockNow && !a.justUnlocked;
}

/** What a freelancer would conservatively charge per ad, in USD (the /free-ads page cites $15-60 per static; motion costs most). */
export const FREELANCER_PRICE_USD = { static: 35, motion: 150 } as const;

/** Minimum ready ads before the value line shows. */
export const FREELANCER_VALUE_MIN_ADS = 3;

/**
 * One honest anchor line from the ads they actually have ready, e.g. "A freelancer would charge about $500 for these 11 ads."
 * Rounded down to a clean number ($50 steps, $10 under $100); null under FREELANCER_VALUE_MIN_ADS ads.
 */
export function freelancerValueLine(ready: { static: number; motion: number }): string | null {
  const n = ready.static + ready.motion;
  if (n < FREELANCER_VALUE_MIN_ADS) return null;
  const raw = ready.static * FREELANCER_PRICE_USD.static + ready.motion * FREELANCER_PRICE_USD.motion;
  const step = raw >= 100 ? 50 : 10;
  const total = Math.floor(raw / step) * step;
  return `A freelancer would charge about $${total.toLocaleString("en-US")} for these ${n} ads.`;
}

/** What a plan card can sell right now: the checkout body and the price it really charges today. */
export interface LiveOffer {
  plan: "ad_department" | "autopilot";
  name: string;
  /** Exactly what the checkout route needs to charge `todayCents` (the coupon applies only for kind "offer"). */
  body: { kind: "offer" | "plan"; key: string };
  todayCents: number;
  thenCents: number;
  /** True while the first-month price is open (server state). */
  firstMonth: boolean;
}

function liveOffer(offer: AdsLaunchOffer, open: boolean): LiveOffer {
  const plan = getPlan(offer.plan);
  const thenCents = plan?.priceCents ?? offer.priceCents;
  const p = offer.plan === "autopilot" ? "autopilot" : "ad_department";
  return open
    ? { plan: p, name: plan?.name ?? offer.name, body: { kind: "offer", key: offer.key }, todayCents: offerFirstPaymentCents(offer), thenCents, firstMonth: true }
    : { plan: p, name: plan?.name ?? offer.name, body: { kind: "plan", key: offer.plan }, todayCents: thenCents, thenCents, firstMonth: false };
}

/** Ozzy Ad Department: $97 first month while the 72h window is open (server state), else the plain monthly plan. */
export function adDepartmentOffer(launchOpen: boolean): LiveOffer {
  return liveOffer(LAUNCH_QUARTER, launchOpen);
}

/** Growth Autopilot: $97 first month while the server says autopilot_launch is open, else the plain monthly plan. */
export function autopilotOffer(launchOpen: boolean): LiveOffer {
  return liveOffer(AUTOPILOT_LAUNCH, launchOpen);
}

/** "$97 your first month, then $197/month" or "$197/month". */
export function livePriceLine(o: LiveOffer): string {
  return o.firstMonth ? `${usd(o.todayCents)} your first month, then ${usd(o.thenCents)}/month` : `${usd(o.thenCents)}/month`;
}

/** "Start for $97" or "Start for $197/month". */
export function liveCtaLabel(o: LiveOffer): string {
  return o.firstMonth ? `Start for ${usd(o.todayCents)}` : `Start for ${usd(o.todayCents)}/month`;
}

/** Credits the $9 unlock grants right now. Same rule as the checkout: every unlock during Cyber Week is a BFCM unlock. */
export function unlockPackCredits(bfcmActive: boolean): number {
  return topupCreditsFor(UNLOCK_PACK, bfcmActive ? { promo: BFCM_PROMO } : null);
}

/** A finished trial pack has something the $9 unlock opens: a ready main ad past the free limit, or a ready bonus ad. */
export function packHasLockedAds(ads: readonly LockCandidate[], freeAds: number): boolean {
  const ready = (a: LockCandidate) => a.status === "ready" && !isReplacedAd(a.qcReport);
  if (ads.some((a) => ready(a) && parseBonus(a.visualBrief))) return true;
  const past = trialLockedAdIds({ isTrial: true }, ads, false, freeAds);
  return ads.some((a) => past.has(a.id) && ready(a));
}

/** Which version of the download modal a run is on. A purchase changes it, so the modal may show once more. */
export type ModalOfferState = "autopilot" | "unlock" | "launch" | "autopilot_launch" | "none";

export function modalOfferState(a: { autopilotLead: boolean; lockedAds: number; unlockAvailable: boolean; launchOpen: boolean; autopilotLaunch: boolean }): ModalOfferState {
  // Growth Autopilot states only while it's for sale (paused for new buyers 1 Dec 2026, AUTOPILOT_ON_SALE false).
  if (a.autopilotLead && AUTOPILOT_ON_SALE) return "autopilot";
  if (a.lockedAds > 0 && a.unlockAvailable) return "unlock";
  if (a.launchOpen) return "launch";
  if (a.autopilotLaunch && AUTOPILOT_ON_SALE) return "autopilot_launch";
  return "none";
}
