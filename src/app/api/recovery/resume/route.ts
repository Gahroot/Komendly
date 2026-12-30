// One-click "resume checkout" from abandoned-checkout recovery emails (public; signed token bound to user + checkout
// + item, expiring). Recreates a fresh Stripe Checkout session for the same item (one-time 20% off on the final step
// while its 72h window is open) and redirects to it. Anything invalid lands on the pricing/billing page instead.
import { NextRequest, NextResponse } from "next/server";
import { checkoutTextKind, komendlyCheckoutText } from "@/lib/checkout-branding";
import { annualPriceIdFor, canBuyUnlimitedWeek, EDITOR_PASS, getOffer, getPlan, getTopup, isPlanForSale, offerCouponId, priceIdFor, UNLIMITED_WEEK } from "@/lib/ads/billing-config";
import { canEditAds } from "@/lib/ads/edit-access";
import { appUrl, getAdsStripe } from "@/lib/ads/billing-stripe";
import { prisma } from "@/lib/prisma";
import { stripe as testimonialsStripe } from "@/lib/stripe";
import { findOfferUser, startFirstVideoCheckout } from "@/lib/first-video-server";
import { withSystemUtm } from "@/lib/growth/systems";
import { discountActive, recoveryCouponParams, RECOVERY_SYSTEM, verifyResumeToken, type ResumePayload } from "@/lib/growth/checkout-recovery";
import { ensureRecoveryCoupon } from "@/lib/growth/checkout-recovery-server";
import { checkoutReturnUrls, launchOfferEndedTerms, launchOfferTerms, oneTimeInvoiceCreation, oneTimePaymentIntentData, savedCardOptions } from "@/lib/ads/plan-checkout";
import { AUTOPILOT_LAUNCH, AUTOPILOT_ON_SALE, LAUNCH_QUARTER, UNLOCK_PACK, type AdsLaunchOffer } from "@/lib/ads/billing-config";
import { getLaunchOfferState } from "@/lib/ads/launch-offer";
import { getAutopilotLaunchState } from "@/lib/ads/autopilot-launch";
import { foundingSpotsLeft } from "@/lib/ads/founding-spots";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";

export const dynamic = "force-dynamic";

const PAID = ["active", "trialing", "past_due"];

function go(path: string, step = "resume_fallback") {
  return NextResponse.redirect(withSystemUtm(`${appUrl()}${path}`, RECOVERY_SYSTEM, { campaign: step, medium: "email" }), 303);
}

export async function GET(request: NextRequest) {
  const p = verifyResumeToken(request.nextUrl.searchParams.get("t") ?? "", process.env.LIFECYCLE_EMAIL_SECRET ?? "");
  if (!p) return go("/pricing");
  // Shopify-billed accounts are never sent to Stripe: the billing page tells them where their plan lives.
  if (await shopifyBillingFor({ userId: p.u })) return go("/ads/billing", p.st);
  const now = new Date();
  const discount = discountActive(p, now);
  await prisma.adsEvent
    .create({ data: { name: "recovery_clicked", userId: p.u, workspaceId: p.w, props: { system: RECOVERY_SYSTEM, billing: p.b, step: p.st, checkoutKey: p.k, discount } } })
    .catch(() => undefined);
  try {
    return p.b === "ads" ? await resumeAds(p, discount) : await resumeTestimonials(p, discount);
  } catch (e) {
    console.error("[checkout_recovery] resume failed", e instanceof Error ? e.message : e);
    return go(p.b === "ads" ? "/ads/billing" : "/pricing", p.st);
  }
}

async function resumeAds(p: ResumePayload, discount: boolean) {
  const stripe = getAdsStripe();
  if (!stripe || !p.w) return go("/ads/pricing", p.st);
  // Bound to the token's user: the workspace must be theirs.
  const ws = await prisma.adsWorkspace.findFirst({ where: { id: p.w, ownerId: p.u } });
  const user = await prisma.user.findUnique({ where: { id: p.u }, select: { email: true } });
  if (!ws || !user || ws.suspendedAt) return go("/ads/billing", p.st);
  let kind: string = p.i.kind;
  let key = p.i.key;
  // $97 first months: the coupon applies only while that offer is open for this workspace (both checks honour
  // offer_extended and the one-use rule). Closed = resume the same plan at its normal price, and the checkout says so.
  const asked = kind === "offer" ? getOffer(key) : undefined;
  let offerEnded: AdsLaunchOffer | null = null;
  if (asked?.couponEnv) {
    const open = asked.key === AUTOPILOT_LAUNCH.key ? (await getAutopilotLaunchState(ws.id)).open : asked.key === LAUNCH_QUARTER.key ? (await getLaunchOfferState(ws.id)).open : false;
    if (!open) {
      offerEnded = asked;
      kind = "plan";
      key = asked.plan;
    }
  }
  const plan = kind === "plan" ? getPlan(key) : undefined;
  const offer = kind === "offer" ? getOffer(key) : undefined;
  const topup = kind === "topup" ? getTopup(key) : undefined;
  if (kind === "plan" && !isPlanForSale(key)) return go("/ads/pricing", p.st);
  // Growth Autopilot paused for new buyers (AUTOPILOT_ON_SALE false): an old recovery link lands on pricing instead.
  if ((offer?.plan ?? plan?.key) === "autopilot" && !AUTOPILOT_ON_SALE) return go("/ads/pricing", p.st);
  // Growth Autopilot founding spots are a real limit (same rule as the main checkout route).
  if ((offer?.plan ?? plan?.key) === "autopilot" && (await foundingSpotsLeft(prisma)) <= 0) {
    return go("/ads/billing", p.st);
  }
  const annual = Boolean(plan) && p.i.interval === "year";
  const priceId = plan ? (annual ? annualPriceIdFor(plan) : priceIdFor(plan)) : offer ? priceIdFor(offer) : topup ? priceIdFor(topup) : null;
  if (!priceId) return go("/ads/pricing", p.st);
  if (topup?.key === UNLIMITED_WEEK.key && !canBuyUnlimitedWeek(ws)) return go("/ads/billing", p.st);
  // Editor pass: a workspace that can already edit (plan, or a running pass) is never charged for it again.
  if (topup?.key === EDITOR_PASS.key && (await canEditAds(ws.id)).allowed) return go("/ads/billing", p.st);
  const recurring = kind !== "topup";
  if (recurring && ws.stripeSubscriptionId && PAID.includes(ws.subscriptionStatus)) return go("/ads/billing", p.st);
  const launchCoupon = offer ? offerCouponId(offer) : null;
  if (offer?.couponEnv && !launchCoupon) return go("/ads/pricing", p.st);
  let customerId = ws.stripeCustomerId;
  if (!customerId) {
    const customer = await stripe.customers.create({ email: user.email, name: ws.name, metadata: { product: "ads", workspaceId: ws.id } }, { idempotencyKey: `cust:ws:${ws.id}` });
    customerId = customer.id;
    await prisma.adsWorkspace.update({ where: { id: ws.id }, data: { stripeCustomerId: customerId } });
  }
  const coupon = discount ? await ensureRecoveryCoupon(stripe, recoveryCouponParams(p)) : null;
  const metadata: Record<string, string> = {
    product: "ads",
    workspaceId: ws.id,
    kind,
    ...(plan ? { plan: plan.key, interval: annual ? "year" : "month" } : offer ? { plan: offer.plan, offer: offer.key } : { topup: key }),
    recoveryKey: p.k,
    recoveryStep: p.st,
  };
  // Same return pages as the main checkout route: the $9 unlock goes back to its pack.
  const unlockRunId = topup?.key === UNLOCK_PACK.key
    ? (await prisma.adRun.findFirst({ where: { workspaceId: ws.id, isTrial: true }, orderBy: { createdAt: "desc" }, select: { id: true } }))?.id ?? null
    : null;
  const launchTerms = offerEnded ? launchOfferEndedTerms(offerEnded, { withPrice: !coupon }) : !coupon && launchCoupon && offer ? launchOfferTerms(offer) : null;
  const session = await stripe.checkout.sessions.create({
    mode: recurring ? "subscription" : "payment",
    customer: customerId,
    line_items: [{ price: priceId, quantity: 1 }],
    metadata,
    ...komendlyCheckoutText(checkoutTextKind(plan?.key ?? offer?.plan ?? null, recurring), { terms: launchTerms }),
    ...(recurring ? { subscription_data: { metadata } } : { payment_intent_data: oneTimePaymentIntentData(metadata), ...oneTimeInvoiceCreation(metadata) }),
    ...savedCardOptions(),
    ...(coupon ? { discounts: [{ coupon }] } : launchCoupon ? { discounts: [{ coupon: launchCoupon }] } : {}),
    ...checkoutReturnUrls({ base: appUrl(), kind, key, offerPlan: offer?.plan, unlockRunId }),
  });
  return session.url ? NextResponse.redirect(session.url, 303) : go("/ads/billing", p.st);
}

async function resumeTestimonials(p: ResumePayload, discount: boolean) {
  if (p.i.kind !== "first_video") return go("/pricing", p.st);
  const user = await findOfferUser(p.u);
  if (!user) return go("/pricing", p.st);
  const coupon = discount ? await ensureRecoveryCoupon(testimonialsStripe, recoveryCouponParams(p)) : null;
  const r = await startFirstVideoCheckout(user, appUrl(), "/pricing?canceled=true", { coupon, metadata: { recoveryKey: p.k, recoveryStep: p.st } });
  if (!r.ok || !r.url) return go("/dashboard", p.st);
  return NextResponse.redirect(r.url, 303);
}
