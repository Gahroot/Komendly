// Server-only: starts every Ads Stripe Checkout. Two doors: /api/ads-billing/checkout (signed in) and /api/ads/save/checkout
// (the signed save link of one pack: the $97 first month or its free week, nothing else).
import type { AdsWorkspace, User } from "@prisma/client";
import { after, NextRequest, NextResponse } from "next/server";
import { checkoutTextKind, komendlyCheckoutText } from "@/lib/checkout-branding";
import { z } from "zod";
import { annualPriceIdFor, AUTOPILOT_FULL_MESSAGE, AUTOPILOT_LAUNCH, AUTOPILOT_ON_SALE, canBuyUnlimitedWeek, EDITOR_PASS, editorPassForSale, UNLIMITED_WEEK, getOffer, getPlan, isPlanForSale, LAUNCH_QUARTER, offerCouponId, getTopup, priceIdFor, UNLOCK_PACK, UNLOCK_PACK_NOTE, unlockPackCouponId } from "@/lib/ads/billing-config";
import { getLaunchOfferState } from "@/lib/ads/launch-offer";
import { getAutopilotLaunchState } from "@/lib/ads/autopilot-launch";
import { appUrl, getAdsStripe } from "@/lib/ads/billing-stripe";
import { trackAdsEvent } from "@/lib/ads/events";
import { recordOfferConversions, VISITOR_COOKIE } from "@/lib/offer-intel/server";
import { prisma } from "@/lib/prisma";
import { adsErrorResponse, getHomeWorkspace } from "@/lib/ads/workspace";
import { FREE_MONTH_KIND, freeMonthCheckoutParams } from "@/lib/ads/referral-billing";
import { referralSummary } from "@/lib/ads/referrals";
import { isStudioLaunchOfferOpen, STUDIO_LAUNCH_OFFER } from "@/lib/hub/money-model";
import { isLegacyTestimonialSubscriber } from "@/lib/first-video-offer";
import { foundingSpotsLeft } from "@/lib/ads/founding-spots";
import { workspaceTrade } from "@/lib/ads/trade-server";
import { BFCM_ENDED_LINE, BFCM_PROMO, isBfcmActive } from "@/lib/ads/bfcm";
import { bfcmAnnualFor } from "@/lib/ads/billing-config";
import { checkoutReturnUrls, launchOfferTerms, oneTimeInvoiceCreation, oneTimePaymentIntentData, savedCardOptions } from "@/lib/ads/plan-checkout";
import { canEditAds } from "@/lib/ads/edit-access";
import { refuseIfShopifyBilled } from "@/lib/shopify/billing-mode";
import { weekTrialEnds, WEEK_TRIAL_DAYS, WEEK_TRIAL_META, weekTrialTerms } from "@/lib/ads/week-trial";
import { getWeekTrialState } from "@/lib/ads/week-trial-server";
import { BOT_BLOCKED_MESSAGE, botDetected } from "@/lib/bot-check/server";
import { viaThreeMonths } from "@/lib/ads/three-months";
import { threeMonthsOn } from "@/lib/ads/three-months-server";
import { CHECK_PLACEMENT } from "@/lib/ads/ozzy-check";
import { normalizePageUrl } from "@/lib/ads/url-submit";

/** Shown when a stale page asks for Growth Autopilot while it is not for sale. */
const AUTOPILOT_NOT_FOR_SALE_MESSAGE = "That plan isn't available right now. Ozzy Ad Department is: see the pricing page.";

// Studio launch offer: {plan: "growth", offer: "studio_launch"} (or {kind: "plan", key: "growth", offer: "studio_launch"}):
// the existing Growth monthly price + bonus credits on the first invoice (webhook), only inside the 72h window.
const Body = z.preprocess(
  (v) => (v && typeof v === "object" && !("kind" in v) && "plan" in v ? { ...v, kind: "plan", key: (v as { plan: unknown }).plan } : v),
  z.object({
    kind: z.enum(["plan", "topup", "offer", FREE_MONTH_KIND]),
    key: z.string().max(40),
    placement: z.string().max(40).optional(),
    /** $9 unlock: the run page to come back to (must be this workspace's run; default = the latest free pack). */
    returnRunId: z.string().max(40).optional(),
    interval: z.enum(["month", "year"]).optional(),
    /** The $97 first month with 7 free days in front (card required). Only {kind: "offer", key: "launch_department"}; server-checked. */
    weekTrial: z.boolean().optional(),
    offer: z.literal(STUDIO_LAUNCH_OFFER.key).optional(),
    /** Grandfathered testimonial subscriber switching to an Ozzy plan: the webhook cancels the old plan at period end. */
    switchFromLegacy: z.boolean().optional(),
    /** Editor pass: the ad the buyer was editing (must be this workspace's ad); they come back to its run page. */
    returnAdId: z.string().max(40).optional(),
    /** Studio paywall: the chat to come back to (must be this workspace's session). */
    returnStudioId: z.string().max(40).optional(),
    /** Ozzy's ad check: the website to make ads from right after paying (checked again by /ads/start). */
    returnSite: z.string().max(300).optional(),
    /** Black Friday to Cyber Monday: the $9 unlock with bonus credits, or a BFCM annual price. Server-checked deadline. */
    promo: z.literal(BFCM_PROMO).optional(),
  }),
);

/** `saveToken`: opened from the no-sign-in save page, so Stripe comes back there (the pack page would ask for a password). */
export async function adsCheckout(
  request: NextRequest,
  user: User,
  body: unknown,
  saveToken?: string,
  preflight?: { shopifyChecked?: boolean; homeWorkspace?: AdsWorkspace },
): Promise<NextResponse> {
  try {
    if (!preflight?.shopifyChecked) {
      const shopifyBilled = await refuseIfShopifyBilled({ userId: user.id });
      if (shopifyBilled) return shopifyBilled;
    }
    const stripe = getAdsStripe();
    if (!stripe) return NextResponse.json({ error: "Billing is not configured yet.", code: "billing_not_configured" }, { status: 503 });
    const parsed = Body.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "invalid" }, { status: 400 });
    const { kind, placement } = parsed.data;
    if (await botDetected(request, "checkout", user.id)) return NextResponse.json({ error: BOT_BLOCKED_MESSAGE, code: "bot_check" }, { status: 403 });
    // Pages opened before the founding offer launched still send the old offer key: sell them the current launch offer.
    const key = kind === "offer" && parsed.data.key === "launch_quarter" ? LAUNCH_QUARTER.key : parsed.data.key;
    const studioLaunch = parsed.data.offer === STUDIO_LAUNCH_OFFER.key;
    if (studioLaunch && (kind !== "plan" || key !== STUDIO_LAUNCH_OFFER.plan || parsed.data.interval === "year")) {
      return NextResponse.json({ error: "That offer is only for the monthly Growth plan.", code: "invalid" }, { status: 400 });
    }
    // Growth Autopilot paused for new buyers (AUTOPILOT_ON_SALE false): no plan, first month or BFCM annual from a stale page.
    if (!AUTOPILOT_ON_SALE && ((kind === "plan" && key === "autopilot") || (kind === "offer" && key === AUTOPILOT_LAUNCH.key))) {
      return NextResponse.json({ error: AUTOPILOT_NOT_FOR_SALE_MESSAGE, code: "plan_unavailable" }, { status: 410 });
    }
    // New subscriptions only on plans for sale (Growth/Scale are hidden during the founding offer; their
    // existing subscribers change plans in the Customer Portal, never here). Only the current launch offer is sold.
    if (kind === "plan" && !isPlanForSale(key)) return NextResponse.json({ error: "That plan isn't available anymore.", code: "unknown_price" }, { status: 400 });
    if (kind === "offer" && key !== LAUNCH_QUARTER.key && key !== AUTOPILOT_LAUNCH.key) return NextResponse.json({ error: "This launch offer has expired.", code: "offer_expired" }, { status: 410 });
    const annual = kind === "plan" && parsed.data.interval === "year";
    // BFCM: real deadline (Mon 30 Nov 2026 23:59:59 PT), checked here so a stale page can't buy after it.
    // Every $9 unlock bought inside the window gets the BFCM bonus, even from buttons that don't send promo (a 28 Nov
    // buyer got 3 credits instead of 10 because the run-screen unlock button had no promo tag).
    const bfcm = parsed.data.promo === BFCM_PROMO || (kind === "topup" && key === UNLOCK_PACK.key && isBfcmActive());
    const bfcmAnnual = bfcm && annual && !studioLaunch ? bfcmAnnualFor(key) : undefined;
    if (bfcm && !(bfcmAnnual || (kind === "topup" && key === UNLOCK_PACK.key))) return NextResponse.json({ error: "That option isn't part of the Cyber Week offer.", code: "invalid" }, { status: 400 });
    if (bfcm && !isBfcmActive()) return NextResponse.json({ error: BFCM_ENDED_LINE, code: "offer_expired" }, { status: 410 });
    const freeMonth = kind === FREE_MONTH_KIND;
    // Editor pass: never sold without its Stripe price id (priceIdFor below is then null; this makes the reason explicit).
    if (kind === "topup" && key === EDITOR_PASS.key && !editorPassForSale()) return NextResponse.json({ error: "The editor pass isn't available right now. Plans include editing: see the plans page.", code: "unknown_price" }, { status: 400 });
    const item = kind === "plan" || freeMonth ? getPlan(freeMonth ? "starter" : key) : kind === "offer" ? getOffer(key) : getTopup(key);
    const plan = kind === "plan" ? getPlan(key) : undefined;
    const priceId = bfcmAnnual ? process.env[bfcmAnnual.priceEnv] || null : annual ? (plan ? annualPriceIdFor(plan) : null) : item ? priceIdFor(item) : null;
    if (!item || !priceId) return NextResponse.json({ error: "That option isn't available.", code: "unknown_price" }, { status: 400 });

    const ws = preflight?.homeWorkspace ?? (await getHomeWorkspace(user));
    if (ws.suspendedAt) return NextResponse.json({ error: "This workspace is suspended.", code: "suspended" }, { status: 403 });
    // Unlimited week: an add-on for active paid plans only (and only while it is for sale).
    if (kind === "topup" && key === UNLIMITED_WEEK.key && !canBuyUnlimitedWeek(ws)) {
      return NextResponse.json({ error: "Unlimited week is an add-on for paid plans. Pick a plan first.", code: "needs_plan" }, { status: 409 });
    }
    // Editor pass: not for a workspace that already edits (a plan includes it; a running pass is not stacked or paid twice).
    let editReturn: { runId: string; adId: string } | null = null;
    if (kind === "topup" && key === EDITOR_PASS.key) {
      const access = await canEditAds(ws.id);
      if (access.allowed) {
        const message = access.reason === "pass" ? "Your editor pass is still running." : "Your plan already includes editing.";
        return NextResponse.json({ error: message, code: "already_can_edit", reason: access.reason }, { status: 409 });
      }
      const ad = parsed.data.returnAdId ? await prisma.ad.findFirst({ where: { id: parsed.data.returnAdId, workspaceId: ws.id }, select: { id: true, runId: true } }) : null;
      if (ad) editReturn = { runId: ad.runId, adId: ad.id };
      else if (parsed.data.returnRunId) {
        const run = await prisma.adRun.findFirst({ where: { id: parsed.data.returnRunId, workspaceId: ws.id }, select: { id: true } });
        if (run) editReturn = { runId: run.id, adId: "" };
      }
    }
    const studioReturn = parsed.data.returnStudioId ? (await prisma.studioSession.findFirst({ where: { id: parsed.data.returnStudioId, workspaceId: ws.id }, select: { id: true } }))?.id ?? null : null;
    const autopilotLaunch = kind === "offer" && key === AUTOPILOT_LAUNCH.key;
    // Growth Autopilot first month: server-enforced (finished free pack, 7 days, once per workspace).
    if (autopilotLaunch && !(await getAutopilotLaunchState(ws.id)).open) {
      return NextResponse.json({ error: "This first-month offer isn't available on this account.", code: "offer_expired" }, { status: 410 });
    }
    let launchOfferOpen: boolean | undefined;
    if (kind === "offer" && !autopilotLaunch) {
      launchOfferOpen = (await getLaunchOfferState(ws.id)).open;
      if (!launchOfferOpen) return NextResponse.json({ error: "This launch offer has expired.", code: "offer_expired" }, { status: 410 });
    }
    const weekTrial = Boolean(parsed.data.weekTrial);
    if (weekTrial && (kind !== "offer" || key !== LAUNCH_QUARTER.key || !(await getWeekTrialState(ws, undefined, { offerOpen: launchOfferOpen })).open)) {
      return NextResponse.json({ error: "The free week isn't available on this account.", code: "offer_expired" }, { status: 410 });
    }
    if (studioLaunch && !isStudioLaunchOfferOpen(ws.studioOfferReadyAt, new Date())) {
      return NextResponse.json({ error: "This launch offer has expired.", code: "offer_expired" }, { status: 410 });
    }
    // Growth Autopilot: founding spots are a real limit (first AUTOPILOT_FOUNDING_SPOTS businesses).
    if ((autopilotLaunch || (kind === "plan" && key === "autopilot")) && (await foundingSpotsLeft(prisma)) <= 0) {
      return NextResponse.json({ error: AUTOPILOT_FULL_MESSAGE, code: "founding_full" }, { status: 409 });
    }
    if (freeMonth && (await referralSummary(user, ws)).freeMonth !== "available") {
      return NextResponse.json({ error: "Your free month isn't available on this account.", code: "free_month_unavailable" }, { status: 409 });
    }
    const recurring = kind !== "topup";
    if (recurring && ws.stripeSubscriptionId && ["active", "trialing", "past_due"].includes(ws.subscriptionStatus)) {
      return NextResponse.json({ error: "You already have a plan. Use Manage subscription to change it.", code: "has_subscription" }, { status: 409 });
    }
    let customerId = ws.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create(
        { email: user.email, name: ws.name, metadata: { product: "ads", workspaceId: ws.id } },
        { idempotencyKey: `cust:ws:${ws.id}` },
      );
      customerId = customer.id;
      await prisma.adsWorkspace.update({ where: { id: ws.id }, data: { stripeCustomerId: customerId } });
    }
    const legacySwitch = kind === "plan" && parsed.data.switchFromLegacy && isLegacyTestimonialSubscriber(user) ? user.stripeSubscriptionId : null;
    const offer = kind === "offer" ? getOffer(key) : undefined;
    // $9 unlock_pack credited off the first Starter month: only for buyers of the pack who never subscribed.
    const couponId = kind === "plan" && key === "starter" && !annual && !studioLaunch && !legacySwitch ? unlockPackCouponId() : null;
    // Launch offers (72h post-trial, Studio launch): $100 off the first hero-plan invoice. No coupon = not sold.
    const launchCoupon = offer ? offerCouponId(offer) : studioLaunch ? offerCouponId(LAUNCH_QUARTER) : null;
    if ((offer?.couponEnv || studioLaunch) && !launchCoupon) return NextResponse.json({ error: "That option isn't available.", code: "unknown_price" }, { status: 400 });
    const unlockCredit = couponId && !ws.stripeSubscriptionId
      ? Boolean(await prisma.creditLedger.findFirst({ where: { workspaceId: ws.id, reason: "topup", note: UNLOCK_PACK_NOTE, delta: { gt: 0 } }, select: { id: true } }))
      : false;
    const visitorId = request.cookies.get(VISITOR_COOKIE)?.value?.slice(0, 64); // lets the webhook count `purchased` for offer experiments
    const metadata = { product: "ads", workspaceId: ws.id, kind, ...(visitorId ? { kmdVid: visitorId } : {}), ...(kind === "plan" || freeMonth ? { plan: freeMonth ? "starter" : key, interval: annual ? "year" : "month", ...(studioLaunch ? { offer: STUDIO_LAUNCH_OFFER.key } : {}), ...(legacySwitch ? { legacySwitch } : {}) } : offer ? { plan: offer.plan, offer: offer.key, ...(weekTrial ? WEEK_TRIAL_META : {}) } : { topup: key }), ...(bfcm ? { promo: BFCM_PROMO } : {}) };
    // The $9 unlock returns to the pack that was just unlocked (it used to land on billing and buyers couldn't find their ads).
    const unlockRunId = kind === "topup" && key === UNLOCK_PACK.key
      ? (parsed.data.returnRunId ? (await prisma.adRun.findFirst({ where: { id: parsed.data.returnRunId, workspaceId: ws.id }, select: { id: true } }))?.id : undefined) ??
        (await prisma.adRun.findFirst({ where: { workspaceId: ws.id, isTrial: true }, orderBy: { createdAt: "desc" }, select: { id: true } }))?.id ?? null
      : null;
    const packReturn = kind !== "topup" && placement === "post_download" && parsed.data.returnRunId
      ? (await prisma.adRun.findFirst({ where: { id: parsed.data.returnRunId, workspace: { OR: [{ id: ws.id }, { parentWorkspaceId: ws.id }] } }, select: { id: true } }))?.id ?? null
      : null;
    const returnUrls = checkoutReturnUrls({ base: appUrl(), kind, key, offerPlan: offer?.plan, unlockRunId, freeMonth, editReturn, studioReturn, packReturn, checkSite: kind === "offer" && placement === CHECK_PLACEMENT ? normalizePageUrl(parsed.data.returnSite ?? "") : null });
    // The $97 first month: once it is paid, the next 3 months are offered before the page they were going to.
    if (offer?.key === LAUNCH_QUARTER.key && !weekTrial && (await threeMonthsOn())) returnUrls.success_url = viaThreeMonths(returnUrls.success_url, appUrl());
    const session = await stripe.checkout.sessions.create({
      mode: recurring ? "subscription" : "payment",
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      metadata,
      // Launch offers say the real first charge and renewal ("$97 today, then $197/month") above the pay button.
      ...komendlyCheckoutText(checkoutTextKind(offer ? offer.plan : freeMonth ? "starter" : kind === "plan" ? key : null, recurring, kind === "topup" ? key : null), { terms: weekTrial ? weekTrialTerms(weekTrialEnds(new Date())) : launchCoupon ? (offer ? launchOfferTerms(offer) : launchOfferTerms(LAUNCH_QUARTER, item.priceCents)) : null }),
      ...(recurring
        ? { subscription_data: { metadata, ...(freeMonth ? { trial_period_days: freeMonthCheckoutParams().trialDays } : weekTrial ? { trial_period_days: WEEK_TRIAL_DAYS } : {}) } }
        : { payment_intent_data: oneTimePaymentIntentData(metadata), ...oneTimeInvoiceCreation(metadata) }),
      // Card on file (shared with the recovery resume route): the next purchase shows the saved card.
      ...(saveToken ? {} : savedCardOptions()),
      ...(launchCoupon ? { discounts: [{ coupon: launchCoupon }] } : unlockCredit && couponId ? { discounts: [{ coupon: couponId }] } : {}),
      ...(freeMonth || weekTrial ? { payment_method_collection: freeMonthCheckoutParams().payment_method_collection } : {}),
      ...(saveToken ? { success_url: `${appUrl()}/ads/save/${saveToken}?checkout=success`, cancel_url: `${appUrl()}/ads/save/${saveToken}?checkout=canceled` } : returnUrls),
    });
    const trade = await workspaceTrade(ws.id);
    const downsell = placement === "downsell" || placement === "unlock_pack";
    const eventWrites: Array<Promise<unknown>> = [
      trackAdsEvent("checkout_started", { workspaceId: ws.id, userId: user.id, props: { kind: weekTrial ? "week_trial" : kind, key, sessionId: session.id, ...(trade ? { trade } : {}), ...(studioLaunch ? { offer: STUDIO_LAUNCH_OFFER.key, app: "studio", amountCents: item.priceCents, currency: "USD" } : {}), ...(annual ? { interval: "year" } : {}), ...(bfcm ? { promo: BFCM_PROMO } : {}), ...(placement ? { placement } : {}), ...(unlockCredit ? { coupon: "unlock_pack_credit" } : {}) } }),
    ];
    if (studioLaunch) eventWrites.push(trackAdsEvent("studio_checkout_started", { workspaceId: ws.id, userId: user.id, props: { offer: STUDIO_LAUNCH_OFFER.key, plan: key, amountCents: item.priceCents } }));
    if (kind === "offer" || studioLaunch || (placement && !downsell)) eventWrites.push(trackAdsEvent("upsell_accepted", { workspaceId: ws.id, userId: user.id, props: { kind, key, ...(placement ? { placement } : {}) } }));
    if (downsell) eventWrites.push(trackAdsEvent("downsell_accepted", { workspaceId: ws.id, userId: user.id, props: { kind, key, ...(placement ? { placement } : {}) } }));
    await Promise.all(eventWrites);
    const rawVisitorId = request.cookies.get(VISITOR_COOKIE)?.value;
    const offerTask = () => recordOfferConversions("checkout_started", rawVisitorId, { workspaceId: ws.id, key });
    try {
      after(offerTask);
    } catch {
      void offerTask();
    }
    return NextResponse.json({ url: session.url });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
