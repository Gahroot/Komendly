// Pricing-page "Choose <plan>" -> billing page that opens Stripe for that plan (no second plan pick), plus the pieces
// every ads Checkout shares (return URLs, saved-card options, launch-offer terms, the billing launch-offer slot). Pure.
import { checkPayHref } from "./ozzy-check";
import { AUTOPILOT_LAUNCH, AUTOPILOT_ON_SALE, EDITOR_PASS, getPlan, isPlanForSale, LAUNCH_QUARTER, offerFirstPaymentCents, UNLOCK_PACK, type AdsLaunchOffer } from "./billing-config";
import { EDIT_PASS_DAYS } from "./edit-contract";
import { checkoutTerms } from "./public-offer";
import { hiresTeam } from "./team/rules";

export function planCheckoutPath(plan: string, yearly: boolean): string {
  return `/ads/billing?plan=${encodeURIComponent(plan)}${yearly ? "&billing=year" : ""}`;
}

/** The plan to auto-open checkout for, or null (unknown/hidden plan, already paid, returning from Stripe, suspended). */
export function autoCheckoutPlan(p: { plan?: string; paid: boolean; checkout?: string; suspended: boolean; configured: boolean }): string | null {
  if (!p.plan || p.paid || p.checkout || p.suspended || !p.configured) return null;
  return isPlanForSale(p.plan) ? p.plan : null;
}

/** Signed-out visitor on /ads/billing: a plan pick means a new buyer, so sign-up (keeping the plan); else sign-in. */
export function signedOutBillingRedirect(plan: string | undefined, yearly: boolean): string {
  return plan && isPlanForSale(plan)
    ? `/ads/signup?next=${encodeURIComponent(planCheckoutPath(plan, yearly))}`
    : `/ads/login?next=${encodeURIComponent(yearly ? "/ads/billing?billing=year" : "/ads/billing")}`;
}

/**
 * Stripe success/cancel URLs for every ads Checkout (main route and the recovery-email resume route).
 * Success: hiring Ozzy's team (Growth Autopilot / Agency) lands on the team page, the $9 unlock on the pack it unlocked,
 * everything else (Ad Department too) on billing. Cancel: the $9 unlock and the editor pass go back to the pack/ad they came
 * from; everything else to billing with `declined=<key>` so it can show the open offer.
 */
export function checkoutReturnUrls(i: { base: string; kind: string; key: string; offerPlan?: string | null; unlockRunId?: string | null; freeMonth?: boolean; editReturn?: { runId: string; adId?: string | null } | null; studioReturn?: string | null; packReturn?: string | null; checkSite?: string | null }): { success_url: string; cancel_url: string } {
  // Paid at the Studio paywall: back to the same chat (its typed request is restored there), not to billing.
  if (i.studioReturn) return { success_url: `${i.base}/studio/${encodeURIComponent(i.studioReturn)}?checkout=success&session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${i.base}/studio/${encodeURIComponent(i.studioReturn)}?checkout=canceled` };
  // "Want Ozzy to run these?" on a pack: back to that pack, where the next step is Ozzy setting these very ads up.
  if (i.packReturn && (i.offerPlan ?? i.key) === "ad_department") return { success_url: `${i.base}/ads/runs/${i.packReturn}?checkout=success&bought=ad_department&session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${i.base}/ads/runs/${i.packReturn}?checkout=canceled&declined=ad_department` };
  // Bought from Ozzy's ad check: straight to making their ads. Backed out: the same page, which then offers the free week.
  if (i.checkSite) return { success_url: `${i.base}/ads/start?url=${encodeURIComponent(i.checkSite)}&goal=leads&checkout=success&session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${i.base}${checkPayHref(i.checkSite)}&stopped=1` };
  const unlock = i.kind === "topup" && i.key === UNLOCK_PACK.key;
  // Editor pass: back to the run page the buyer came from (the ad they were editing), else billing.
  const editPass = i.kind === "topup" && i.key === EDITOR_PASS.key;
  if (editPass && i.editReturn) {
    const page = `${i.base}/ads/runs/${i.editReturn.runId}`;
    const ad = i.editReturn.adId ? `&ad=${encodeURIComponent(i.editReturn.adId)}` : ""; // no ad (came from the "pack unlocked" card): back to the pack page
    return { success_url: `${page}?checkout=success&bought=${EDITOR_PASS.key}${ad}&session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${page}?checkout=canceled${ad}` };
  }
  const path = hiresTeam(i.kind, i.kind === "offer" ? i.offerPlan : i.key) ? "/ads/team" : unlock && i.unlockRunId ? `/ads/runs/${i.unlockRunId}` : "/ads/billing";
  return {
    success_url: `${i.base}${path}?checkout=success${unlock ? `&bought=${UNLOCK_PACK.key}` : editPass ? `&bought=${EDITOR_PASS.key}` : ""}&session_id={CHECKOUT_SESSION_ID}`,
    // The $9 unlock: a cancel goes back to the pack (the pack page says "No payment was made"), never to the $97/$197 plans.
    cancel_url: unlock && i.unlockRunId ? `${i.base}/ads/runs/${i.unlockRunId}?checkout=canceled` : `${i.base}/ads/billing?checkout=canceled${i.kind === "topup" || i.freeMonth ? "" : `&declined=${encodeURIComponent(i.key)}`}`,
  };
}

/** Card on file: every Checkout shows the saved card, so the next purchase is a tap. */
export function savedCardOptions() {
  return { saved_payment_method_options: { allow_redisplay_filters: ["always" as const, "limited" as const, "unspecified" as const] } };
}

/** Where "See your free ads first" goes: the ads home (signed in), or sign-up that lands there. Never the video chat. */
export function freeAdsHref(signedIn: boolean): string {
  return signedIn ? "/ads/app" : `/ads/signup?next=${encodeURIComponent("/ads/app")}`;
}

/** One-time payments save the card on the customer (subscriptions save it anyway). */
export function oneTimePaymentIntentData<M extends Record<string, string>>(metadata: M) {
  return { metadata, setup_future_usage: "off_session" as const };
}

/** One-time (payment-mode) Checkouts also make a Stripe invoice, so $9/$19 buyers get a receipt. Same metadata (product "ads") so webhooks route it. */
export function oneTimeInvoiceCreation<M extends Record<string, string>>(metadata: M) {
  return { invoice_creation: { enabled: true, invoice_data: { metadata } } };
}

/** "$97 today, then $197/month, renews monthly. ..." from config. `planPriceCents` = the price the coupon rides on. */
export function launchOfferTerms(offer: AdsLaunchOffer, planPriceCents: number = getPlan(offer.plan)?.priceCents ?? offer.priceCents): string {
  const off = offer.priceCents - offerFirstPaymentCents(offer);
  return checkoutTerms({ priceCents: planPriceCents }, { firstPaymentCents: planPriceCents - off });
}

/** Resume after a launch offer closed: says the first-month price ended and (withPrice) what this checkout charges. */
export function launchOfferEndedTerms(offer: AdsLaunchOffer, opts: { withPrice?: boolean } = {}): string {
  const plan = getPlan(offer.plan);
  const ended = `Your ${usd(offerFirstPaymentCents(offer))} first-month price has ended.`;
  return opts.withPrice === false || !plan ? ended : `${ended} You pay the normal price: ${checkoutTerms(plan)}`;
}

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export interface OfferWindow { open: boolean; expiresAt: Date | null }
export interface BillingLaunchOffer { offer: AdsLaunchOffer; expiresAt: Date | null; declined: boolean }

/**
 * The launch offers billing shows first (and sells): open, buyable, not paid/suspended. The one just declined in
 * Stripe comes first, then the one that ends soonest. The Growth Autopilot first month only while it is on sale
 * (`autopilotOnSale`, default the AUTOPILOT_ON_SALE switch).
 */
export function billingLaunchOffers(i: {
  department: OfferWindow;
  autopilot: OfferWindow;
  autopilotSpotsLeft: number;
  paid: boolean;
  suspended: boolean;
  configured: boolean;
  declined?: string | null;
  buyable: (offer: AdsLaunchOffer) => boolean;
  autopilotOnSale?: boolean;
}): BillingLaunchOffer[] {
  if (i.paid || i.suspended || !i.configured) return [];
  const list: BillingLaunchOffer[] = [];
  const add = (offer: AdsLaunchOffer, w: OfferWindow) => {
    if (w.open && i.buyable(offer)) list.push({ offer, expiresAt: w.expiresAt, declined: i.declined === offer.key || i.declined === offer.plan });
  };
  add(LAUNCH_QUARTER, i.department);
  if ((i.autopilotOnSale ?? AUTOPILOT_ON_SALE) && i.autopilotSpotsLeft > 0) add(AUTOPILOT_LAUNCH, i.autopilot);
  const end = (o: BillingLaunchOffer) => o.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY;
  return list.sort((a, b) => Number(b.declined) - Number(a.declined) || end(a) - end(b));
}

export type CheckoutReturnState = "paid" | "pending" | "failed";

/** What the success-page sync really returned: only "fulfilled" means paid. */
export function checkoutReturnState(sync: "fulfilled" | "unpaid" | "skipped" | "failed"): CheckoutReturnState {
  return sync === "fulfilled" ? "paid" : sync === "failed" ? "failed" : "pending";
}

export const JOINED_LINE = "You're in. Ozzy is making this week's ads now.";
/** What the success notice says for a weekly-drop plan buyer: payment first, then what happens next. */
export const JOINED_NOTICE = `Payment received. ${JOINED_LINE}`;

/** Billing notice after Stripe returns with checkout=success. `weeklyDrop` = the buyer is now on a weekly-drop plan. */
export function checkoutReturnMessage(state: CheckoutReturnState, weeklyDrop: boolean, bought?: string): string {
  if (state === "paid" && bought === EDITOR_PASS.key) return `Payment received. Your editor pass is on: you can edit your ads for the next ${EDIT_PASS_DAYS} days.`;
  if (state === "paid") return weeklyDrop ? JOINED_NOTICE : "Payment received. Your credits are in your account.";
  if (state === "pending") return "Stripe is still confirming your payment. Your plan and credits show here once it clears.";
  return "We couldn't confirm your payment yet. If Stripe charged you, your plan shows here within a few minutes. Still missing? Email nolan@komendly.com.";
}

/** Where "See this week's ads" goes: the run made since `since` (the weekly drop), else the app home. */
export function joinedRunHref(run: { id: string; createdAt: Date } | null, since: Date): string {
  return run && run.createdAt >= since ? `/ads/runs/${run.id}` : "/ads/app";
}

/** The checkout the "Start Ozzy Ad Department" button (/ads/billing?plan=...) opens: the viewer's open first-month offer, else the plan. */
export interface AutoCheckoutRequest { kind: "plan" | "offer"; key: string; interval?: "month" | "year"; placement?: "billing_offer" }

/**
 * A plan picked on a pricing page opens ONE checkout. When that plan has an open launch offer for this workspace (monthly
 * only), the checkout is the offer (the $100-off first-month coupon); otherwise the normal plan checkout. The server
 * re-checks the window and the coupon, so this only chooses which request to send.
 */
export function autoCheckoutRequest(i: { planKey: string; yearly: boolean; offers: readonly BillingLaunchOffer[] }): AutoCheckoutRequest {
  const open = i.yearly ? undefined : i.offers.find((o) => o.offer.plan === i.planKey);
  return open ? { kind: "offer", key: open.offer.key, placement: "billing_offer" } : { kind: "plan", key: i.planKey, interval: i.yearly ? "year" : "month" };
}

/** What a pricing page may say about the $97 first month to this viewer. */
export type FirstMonthView =
  | { state: "open"; expiresAt: Date | null }
  | { state: "after_free_ads" }
  | { state: "none" };

/**
 * open: this workspace can buy the first month right now (say the price and the time left).
 * after_free_ads: not yet, but the free ads still start the window (signed out, or no free ads finished): say how it works, never "available".
 * none: not obtainable (already on a plan, suspended, not sold, or the window closed): say nothing about $97.
 */
export function firstMonthView(i: { signedIn: boolean; paid: boolean; suspended: boolean; buyable: boolean; window?: OfferWindow }): FirstMonthView {
  if (!i.buyable || i.paid || i.suspended) return { state: "none" };
  if (!i.signedIn || !i.window) return { state: "after_free_ads" };
  if (i.window.open) return { state: "open", expiresAt: i.window.expiresAt };
  return i.window.expiresAt === null ? { state: "after_free_ads" } : { state: "none" };
}

/** Where the "Billing" link goes: ads customers (and everyone new) to /ads/billing; testimonial-video customers to their own page. */
export function billingHomeHref(i: { paidOzzyPlan: boolean; legacyTestimonialPlan: boolean; testimonialMinutes: number }): "/ads/billing" | "/dashboard/billing" {
  if (i.paidOzzyPlan) return "/ads/billing";
  return i.legacyTestimonialPlan || i.testimonialMinutes > 0 ? "/dashboard/billing" : "/ads/billing";
}
