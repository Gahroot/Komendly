// Ads Stripe webhook handlers. Every credit effect is idempotent via CreditLedger.stripeRef.
import type Stripe from "stripe";
import { recordOfferConversions } from "@/lib/offer-intel/server";
import { prisma } from "@/lib/prisma";
import { annualCredits, EDITOR_PASS, intervalFromPriceId, getOffer, getPlan, getTopup, offerCreditsFor, offerFirstPaymentCents, UNLOCK_PACK, UNLOCK_PACK_NOTE, UNLIMITED_WEEK, offerFromPriceId, planFromPriceId, TEAM_PLAN_KEYS, type AdsLaunchOffer } from "./billing-config";
import { applyCreditMutation, endUnlimitedWeek, grantEditorPass, grantSubscriptionCredits, grantTopup, grantUnlimitedWeek, refundCredits, upgradeTopUpCredits, voidEditorPass } from "./credits";
import { trackAdsEvent } from "./events";
import { adsPaymentAlert } from "./payment-alert";
import { getAdsStripe } from "./billing-stripe";
import { amountExclTax, commissionsForStripeEvent } from "./commissions";
import { isTrialStartInvoice, recordFreeMonthClaim, statusAfterCheckout } from "./referral-billing";
import { STUDIO_LAUNCH_OFFER } from "@/lib/hub/money-model";
import { grantPlanTestimonials, planTestimonialsFor } from "@/lib/hub/plan-testimonials";
import { recordCheckoutRecovered } from "@/lib/growth/checkout-recovery";
import { recordCheckoutSession } from "@/lib/growth/checkout-recovery-server";
import { recordPaymentFailed, recordWinbackPayment } from "@/lib/growth/winback";
import { recordTeamHired, stopTeamFor } from "./team/stop";
import { hiresTeam } from "./team/rules";
import { bfcmAnnualBonusFor, topupCreditsFor } from "./bfcm";
import { recordDeliveryIssue } from "./delivery-server";
import { isWeekTrialMeta, WEEK_TRIAL_CREDITS } from "./week-trial";
import { recordWeekTrialStart } from "./week-trial-server";
import { PREPAY_KIND } from "./three-months";
import { grantThreeMonths, keepPaidMonths, reverseThreeMonths } from "./three-months-server";


type Meta = Stripe.Metadata | null | undefined;
const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : v?.id ?? null);

async function findWorkspace(meta: Meta, customer: string | null) {
  const wsId = meta?.workspaceId;
  if (wsId) {
    const ws = await prisma.adsWorkspace.findUnique({ where: { id: wsId } });
    if (ws) return ws;
  }
  return customer ? prisma.adsWorkspace.findUnique({ where: { stripeCustomerId: customer } }) : null;
}

/** Saved once per key (Stripe retries webhooks): the AdsEvent row and its Meta CAPI forward. */
async function trackOncePer(name: "purchased" | "renewed", key: "checkoutSessionId" | "invoiceId", data: { workspaceId: string; userId: string; props: Record<string, unknown> }) {
  const id = data.props[key];
  if (typeof id !== "string") return;
  const seen = await prisma.adsEvent.findFirst({ where: { name, workspaceId: data.workspaceId, props: { path: [key], equals: id } }, select: { id: true } });
  if (!seen) await trackAdsEvent(name, { ...data, id: `${name}:${key}:${id}` });
}

/**
 * Fulfil one ads Checkout Session. Called by the webhook (completed / async_payment_succeeded) AND by the success page
 * (billing-sync.ts), so a late or failed webhook never leaves a payer without credits or an unlocked pack. Every effect is
 * idempotent per session (CreditLedger.stripeRef `checkout:<id>`, once-per-key events), so any order/replay is safe.
 */
export async function fulfilCheckoutSession(s: Stripe.Checkout.Session) {
  const ws = await findWorkspace(s.metadata, idOf(s.customer));
  if (!ws) {
    // Paid but no workspace to credit: nothing can be granted, so make it loud instead of a silent 200.
    if (s.payment_status === "paid") await recordDeliveryIssue("checkout_unmatched", { props: { checkoutSessionId: s.id, workspaceId: s.metadata?.workspaceId ?? null, customer: idOf(s.customer), amountCents: s.amount_total ?? 0 } });
    return;
  }
  // Every paid checkout is a "purchased" AdsEvent; only subscription checkouts reach Meta (Purchase:<sessionId>).
  // A free week's $0 checkout is not a sale: its "purchased" comes with the first real payment (fulfilPaidInvoice).
  if (s.payment_status === "paid" && !isWeekTrialMeta(s.metadata)) {
    await trackOncePer("purchased", "checkoutSessionId", {
      workspaceId: ws.id,
      userId: ws.ownerId,
      props: { checkoutSessionId: s.id, kind: s.metadata?.kind ?? s.mode, key: s.metadata?.offer ?? s.metadata?.plan ?? s.metadata?.topup, mode: s.mode, amountCents: s.amount_total ?? 0, currency: s.currency ?? "usd", livemode: s.livemode },
    });
    // Offer experiments: a paid checkout is a `purchased` conversion for the visitor who started it (idempotent, flag-gated, never throws).
    await recordOfferConversions("purchased", s.metadata?.kmdVid, { workspaceId: ws.id, sessionId: s.id });
    // Abandoned-checkout recovery: a payment within 14 days of a recovery email = checkout_recovered (once per checkout).
    await recordCheckoutRecovered(prisma, { userId: ws.ownerId, workspaceId: ws.id, billing: "ads", amountCents: s.amount_total ?? 0, ref: s.id });
    // Win-back: a churned customer paying again within 60 days of a winback email = winback_recovered (once per churn).
    await recordWinbackPayment(prisma, { userId: ws.ownerId, workspaceId: ws.id, billing: "ads", amountCents: s.amount_total ?? 0, ref: s.id });
    // Founder "PAID" email (live mode, real accounts, once per subscription / one-time session; never throws).
    await adsPaymentAlert({
      livemode: s.livemode,
      kind: s.mode === "subscription" ? "subscription" : "one_time",
      workspaceId: ws.id,
      subscriptionId: idOf(s.subscription),
      checkoutSessionId: s.id,
      amountCents: s.amount_total ?? 0,
      currency: s.currency,
      what: String(s.metadata?.offer ?? s.metadata?.plan ?? s.metadata?.topup ?? s.mode),
    });
  }
  const customer = idOf(s.customer);
  if (customer && !ws.stripeCustomerId) await prisma.adsWorkspace.update({ where: { id: ws.id }, data: { stripeCustomerId: customer } });
  if (s.mode === "payment" && s.metadata?.kind === "topup" && s.payment_status === "paid") {
    const pack = getTopup(s.metadata.topup ?? "");
    // unlock_pack is a topup row too, so bonus-unlock opens the locked bonus ads; its note marks it for the Starter coupon.
    // Unlimited week: no credits, unlimitedUntil +7 days (checkout success may run it too: both idempotent per session).
    if (pack?.key === UNLIMITED_WEEK.key) await grantUnlimitedWeek(ws.id, `checkout:${s.id}`);
    // Editor pass: a 0-credit ledger row (note EDIT_PASS_NOTE) is the whole entitlement; the unique stripeRef makes a replay a no-op.
    else if (pack?.key === EDITOR_PASS.key) await grantEditorPass(ws.id, `checkout:${s.id}`);
    // BFCM $9 unlock (metadata promo=bfcm): the stacked bonus credits ride on the same row, so a replay grants nothing.
    else if (pack) await grantTopup(ws.id, `checkout:${s.id}`, topupCreditsFor(pack, s.metadata), pack.key === UNLOCK_PACK.key ? UNLOCK_PACK_NOTE : undefined);
  }
  // The next 3 months, paid ahead: credit on the Stripe account that pays the next three renewals.
  if (s.mode === "payment" && s.metadata?.kind === PREPAY_KIND && s.payment_status === "paid") await grantThreeMonths(ws, s);
  if (s.mode === "subscription") {
    const plan = getPlan(s.metadata?.plan ?? "");
    await prisma.adsWorkspace.update({
      where: { id: ws.id },
      data: { stripeSubscriptionId: idOf(s.subscription), ...(plan ? { adsPlan: plan.key } : {}), subscriptionStatus: statusAfterCheckout(s.metadata), canceledAt: null },
    });
    await recordFreeMonthClaim(ws.id, ws.ownerId, s.metadata, s.id);
    await recordWeekTrialStart(ws, s);
    if (s.metadata?.legacySwitch && s.payment_status === "paid") await endLegacyTestimonialPlan(s.metadata.legacySwitch, ws.ownerId);
    // Ozzy's team: hired once per workspace (team plans only: Growth Autopilot / Agency, incl. the founding first-month offer).
    // Ad Department is DIY and never hires the team. Portal upgrades are recorded in onSubscriptionChanged.
    if (s.payment_status === "paid" && hiresTeam(s.metadata?.kind ?? "", s.metadata?.plan)) await recordTeamHired(ws.id, ws.ownerId, { plan: s.metadata?.plan, checkoutSessionId: s.id });
  }
}

/** One-click switch: the grandfathered testimonial subscription ends at its period end (no refund, no double plan). Idempotent. */
async function endLegacyTestimonialPlan(subscriptionId: string, userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { stripeSubscriptionId: true } });
  if (user?.stripeSubscriptionId !== subscriptionId) return; // only the buyer's own legacy subscription
  const stripe = getAdsStripe();
  if (!stripe) return;
  await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true, metadata: { switchedTo: "ozzy" } });
  await prisma.user.update({ where: { id: userId }, data: { cancelAtPeriodEnd: true } });
}

// Price ids of the invoice's charge lines (proration credits for the old price are negative: skipped).
// The price is the source of truth: subscription metadata keeps the ORIGINAL plan after a portal switch.
function chargedPrices(inv: Stripe.Invoice): string[] {
  return (inv.lines?.data ?? []).filter((l) => (l.amount ?? 0) >= 0).map((l) => idOf(l.pricing?.price_details?.price ?? null)).filter((p): p is string => Boolean(p));
}

function invoicePlanKey(inv: Stripe.Invoice): string | null {
  for (const price of chargedPrices(inv)) {
    const plan = planFromPriceId(price);
    if (plan) return plan.key;
  }
  const meta = inv.parent?.subscription_details?.metadata;
  return meta?.plan && getPlan(meta.plan) ? meta.plan : null;
}

function invoiceIsAnnual(inv: Stripe.Invoice): boolean {
  const prices = chargedPrices(inv);
  if (prices.some((p) => intervalFromPriceId(p) !== null)) return prices.some((p) => intervalFromPriceId(p) === "year");
  return inv.parent?.subscription_details?.metadata?.interval === "year";
}

function invoiceOffer(inv: Stripe.Invoice): AdsLaunchOffer | undefined {
  const prices = chargedPrices(inv);
  for (const price of prices) {
    const offer = offerFromPriceId(price);
    if (offer) return offer;
  }
  // Metadata only when no plan price is charged (e.g. price ids missing from env); a switched plan wins.
  if (prices.some((p) => planFromPriceId(p))) return undefined;
  return getOffer(inv.parent?.subscription_details?.metadata?.offer ?? "");
}

/** Credits one paid period of this invoice's plan/offer is worth. */
function periodCredits(inv: Stripe.Invoice, plan: { monthlyCredits: number } & Parameters<typeof annualCredits>[0], offer: AdsLaunchOffer | undefined, first: boolean): number {
  return offer ? offerCreditsFor(offer, first) : invoiceIsAnnual(inv) ? annualCredits(plan) : plan.monthlyCredits;
}

/** Period credits + plan state for a paid subscription invoice (webhook invoice.paid, and the success-page sync). Idempotent per invoice. */
export async function fulfilPaidInvoice(inv: Stripe.Invoice) {
  const sub = inv.parent?.subscription_details;
  if (!sub || !inv.id) return;
  const ws = await findWorkspace(sub.metadata, idOf(inv.customer));
  const offer = invoiceOffer(inv);
  const planKey = offer?.plan ?? invoicePlanKey(inv);
  const plan = planKey ? getPlan(planKey) : undefined;
  const balanceApplied = (inv.ending_balance ?? 0) - (inv.starting_balance ?? 0);
  const paidByCredit = inv.total > 0 && inv.amount_paid === 0 && balanceApplied > 0;
  if (!ws || !plan) {
    if (inv.amount_paid > 0 && sub.metadata?.product === "ads") await recordDeliveryIssue("checkout_unmatched", { workspaceId: ws?.id ?? null, props: { invoiceId: inv.id, plan: planKey ?? null, workspaceFound: Boolean(ws), amountCents: inv.amount_paid } });
    return;
  }
  // Win-back: a previously failed invoice now paid (payment_recovered after a winback email). Never throws.
  if (inv.amount_paid > 0) await recordWinbackPayment(prisma, { userId: ws.ownerId, workspaceId: ws.id, billing: "ads", invoiceId: inv.id, amountCents: inv.amount_paid, ref: inv.id });
  // Credits on new periods (create/cycle). stripeRef = invoice id keeps it idempotent.
  // Launch Quarter: 60 credits per quarter, +5 bonus on the first invoice. Annual prepay: all 12 months of credits
  // on each yearly invoice (unused ones expire at the next renewal).
  if (inv.billing_reason === "subscription_create" || inv.billing_reason === "subscription_cycle") {
    // The free week's $0 invoice grants a small amount; the full month comes with the first real payment.
    const weekTrial = isTrialStartInvoice(inv) && isWeekTrialMeta(sub.metadata);
    await grantSubscriptionCredits(ws.id, inv.id, weekTrial ? WEEK_TRIAL_CREDITS : periodCredits(inv, plan, offer, inv.billing_reason === "subscription_create"));
  } else if (inv.billing_reason === "subscription_update" && inv.amount_paid > 0) {
    // Paid upgrade mid-period (e.g. Starter -> Agency, monthly -> yearly): sum all grants in this period so multi-step upgrades don't over-grant.
    const lastExpire = await prisma.creditLedger.findFirst({ where: { workspaceId: ws.id, reason: "expire" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    const periodGrants = await prisma.creditLedger.aggregate({
      where: { workspaceId: ws.id, reason: "subscription_grant", ...(lastExpire ? { createdAt: { gt: lastExpire.createdAt } } : {}) },
      _sum: { delta: true },
    });
    const extra = upgradeTopUpCredits(periodCredits(inv, plan, offer, false), periodGrants._sum.delta ?? 0);
    if (extra > 0) await applyCreditMutation({ workspaceId: ws.id, reason: "subscription_grant", delta: extra, stripeRef: inv.id, note: `upgrade to ${plan.key} (+${extra})` });
  }
  await grantInvoiceExtras(inv, ws, plan.key, offer, paidByCredit);
  const periodEnd = inv.lines?.data?.[0]?.period?.end;
  await prisma.adsWorkspace.update({
    where: { id: ws.id },
    data: {
      adsPlan: plan.key,
      subscriptionStatus: isTrialStartInvoice(inv) ? "trialing" : "active",
      stripeSubscriptionId: idOf(sub.subscription),
      ...(periodEnd ? { currentPeriodEnd: new Date(periodEnd * 1000) } : {}),
    },
  });
  if (isTrialStartInvoice(inv)) return; // free-month trial: $0, not a conversion yet
  // Renewal-period report: queue one row per paid renewal invoice (including credit-covered prepaid renewals); the owner-growth cron sends it behind sys_renewal_report.
  if (inv.billing_reason === "subscription_cycle" && (inv.amount_paid > 0 || paidByCredit) && inv.livemode) {
    await import("@/lib/owner-growth/report-server").then((m) => m.queueRenewalReport(ws.id, inv.id!)).catch((e) => console.error("[ads-billing] renewal report not queued", inv.id, e instanceof Error ? e.message : e));
  }
  const already = await prisma.adsEvent.findFirst({ where: { name: "paid_converted", workspaceId: ws.id } });
  if (!already) {
    // Coupon offers (like $97 launch_department) ride on the plan's Stripe price, so invoiceOffer() skips them to keep
    // periodCredits() full; record the offer key on paid_converted separately so the $397 3-month offer can open.
    const metaOffer = getOffer(sub.metadata?.offer ?? "");
    const netPaid = amountExclTax(inv.amount_paid, inv.total_taxes);
    const convertedOffer =
      offer ??
      (metaOffer?.couponEnv &&
      metaOffer.plan === plan.key &&
      (inv.billing_reason === "subscription_create" || isWeekTrialMeta(sub.metadata)) &&
      inv.amount_paid > 0 &&
      netPaid <= offerFirstPaymentCents(metaOffer)
        ? metaOffer
        : undefined);
    await trackAdsEvent("paid_converted", { id: `paid_converted:${ws.id}`, workspaceId: ws.id, userId: ws.ownerId, props: { plan: plan.key, ...(convertedOffer ? { offer: convertedOffer.key } : {}), invoiceId: inv.id, amountCents: inv.amount_paid, livemode: inv.livemode } });
  } else if (inv.billing_reason === "subscription_cycle") await trackOncePer("renewed", "invoiceId", { workspaceId: ws.id, userId: ws.ownerId, props: { plan: plan.key, invoiceId: inv.id, amountCents: inv.amount_paid, livemode: inv.livemode } });
  // A free week that turned into a customer: its checkout was $0, so the first real payment is the "purchased" (payments list, Meta Purchase).
  if (!already && inv.amount_paid > 0 && inv.billing_reason === "subscription_cycle" && isWeekTrialMeta(sub.metadata)) {
    await trackOncePer("purchased", "invoiceId", { workspaceId: ws.id, userId: ws.ownerId, props: { invoiceId: inv.id, subscriptionId: idOf(sub.subscription), kind: "offer", key: "week_trial", mode: "subscription", amountCents: inv.amount_paid, currency: inv.currency ?? "usd", livemode: inv.livemode } });
  }
  // New subscription money (first invoice, or the first paid invoice after a free-month trial): founder "PAID" email.
  // Same key as the checkout alert (sub:<id>), so a paid checkout + its invoice send one email. Renewals don't alert.
  if (inv.amount_paid > 0 && (inv.billing_reason === "subscription_create" || !already)) {
    await adsPaymentAlert({ livemode: inv.livemode, kind: "subscription", workspaceId: ws.id, subscriptionId: idOf(sub.subscription), invoiceId: inv.id, amountCents: inv.amount_paid, currency: inv.currency, what: offer?.key ?? plan.key });
  }
}

/** Studio launch bonus (first paid invoice) + plan testimonials (every paid period of Scale/Agency). Idempotent per invoice. */
async function grantInvoiceExtras(inv: Stripe.Invoice, ws: { id: string; ownerId: string }, planKey: Parameters<typeof planTestimonialsFor>[0], offer: AdsLaunchOffer | undefined, paidByCredit = false) {
  if (!inv.id || (inv.amount_paid <= 0 && !paidByCredit)) return; // $0 (free-month trial start) invoices earn nothing extra
  const meta = inv.parent?.subscription_details?.metadata;
  // BFCM annual prepay: bonus credits once, on the first yearly invoice (own stripeRef: idempotent on webhook replays).
  const bfcmBonus = bfcmAnnualBonusFor(meta, inv.billing_reason, invoiceIsAnnual(inv), inv.amount_paid);
  if (bfcmBonus > 0) await applyCreditMutation({ workspaceId: ws.id, reason: "offer_bonus", delta: bfcmBonus, stripeRef: `bfcm_bonus:${inv.id}`, note: "Black Friday annual bonus" });
  if (inv.billing_reason === "subscription_create" && meta?.offer === STUDIO_LAUNCH_OFFER.key && STUDIO_LAUNCH_OFFER.bonusCredits > 0) {
    await applyCreditMutation({ workspaceId: ws.id, reason: "offer_bonus", delta: STUDIO_LAUNCH_OFFER.bonusCredits, stripeRef: `offer_bonus:${inv.id}`, note: `${STUDIO_LAUNCH_OFFER.name} bonus` });
  }
  const periodic = inv.billing_reason === "subscription_create" || inv.billing_reason === "subscription_cycle" || inv.billing_reason === "subscription_update";
  const minutes = offer ? 0 : planTestimonialsFor(planKey, invoiceIsAnnual(inv));
  if (periodic && minutes > 0) {
    const r = await grantPlanTestimonials(prisma, ws.ownerId, inv.id, minutes);
    if (r.status === "granted") console.log(`[ads-billing] plan testimonials ${planKey}: +${r.granted} (expired ${r.expired}) user ${ws.ownerId} invoice ${inv.id}`);
  }
}

async function onSubscriptionChanged(sub: Stripe.Subscription, deleted: boolean) {
  const ws = await findWorkspace(sub.metadata, idOf(sub.customer));
  if (!ws) return;
  const status = deleted ? "canceled" : sub.status;
  const price = idOf(sub.items.data[0]?.price ?? null);
  // Price first: metadata keeps the original plan after a switch in the Customer Portal.
  const plan = (price ? planFromPriceId(price) : undefined) ?? (price && offerFromPriceId(price) ? undefined : getPlan(sub.metadata?.plan ?? ""));
  const periodEnd = sub.items.data[0]?.current_period_end;
  const becameCanceled = status === "canceled" && ws.subscriptionStatus !== "canceled";
  await prisma.adsWorkspace.update({
    where: { id: ws.id },
    data: {
      subscriptionStatus: status,
      stripeSubscriptionId: sub.id,
      ...(plan ? { adsPlan: plan.key } : {}),
      ...(periodEnd ? { currentPeriodEnd: new Date(periodEnd * 1000) } : {}),
      ...(becameCanceled ? { canceledAt: sub.canceled_at ? new Date(sub.canceled_at * 1000) : new Date() } : {}),
    },
  });
  // Portal upgrade onto a team plan (e.g. Ad Department -> Growth Autopilot): no checkout runs, so record the hire here.
  // "active" only, like the checkout path's paid check (a free-month trial isn't a hire yet).
  // recordTeamHired is once per workspace, so webhook retries and the checkout path never write a second row.
  if (!deleted && plan && (TEAM_PLAN_KEYS as readonly string[]).includes(plan.key) && status === "active") {
    await recordTeamHired(ws.id, ws.ownerId, { plan: plan.key, subscriptionId: sub.id, via: "subscription_update" });
  }
  // Ozzy's team: subscription over (canceled at period end, or now) -> stop and pause the campaign. Idempotent on retries.
  // Cancelled with months still paid ahead: the plan runs until those months are over.
  if (!deleted) await keepPaidMonths(ws, sub);
  if (status === "canceled") await stopTeamFor(ws.id, { status: "stopped", reason: "subscription_ended", summary: "Your team subscription ended, so the team paused your ads." });
  if (becameCanceled) {
    await trackAdsEvent("churned", {
      workspaceId: ws.id,
      userId: ws.ownerId,
      props: {
        subscriptionId: sub.id,
        plan: ws.adsPlan,
        reason: sub.cancellation_details?.reason ?? null,
        feedback: sub.cancellation_details?.feedback ?? null,
        comment: sub.cancellation_details?.comment ?? null,
      },
    });
  }
}

/** A fully refunded "next 3 months" payment: its unused months come off the Stripe account and extended cancel_at pulls back. */
async function refundedPrepay(ch: Stripe.Charge, workspaceId: string) {
  const stripe = getAdsStripe(), pi = idOf(ch.payment_intent), customer = idOf(ch.customer);
  if (!stripe || !pi || !customer) return;
  const session = (await stripe.checkout.sessions.list({ payment_intent: pi, limit: 1 })).data[0];
  if (session) await reverseThreeMonths(customer, session.id, workspaceId);
}

async function onChargeRefunded(ch: Stripe.Charge) {
  const ws = await findWorkspace(ch.metadata, idOf(ch.customer));
  if (!ws) return;
  // Ozzy's team: a full refund of a subscription payment (Stripe dashboard, admin or self-refund) pauses the campaign now.
  if (ch.refunded && ch.metadata?.kind !== "topup" && ch.metadata?.kind !== PREPAY_KIND) await stopTeamFor(ws.id, { status: "stopped", reason: "refund", summary: "Your payment was refunded, so the team paused your ads." });
  if (ch.refunded && ch.metadata?.kind === PREPAY_KIND) await refundedPrepay(ch, ws.id);
  const refunds = (ch.refunds?.data ?? []).filter((r): r is Stripe.Refund & { id: string } => Boolean(r?.id));
  const refundIds = refunds.map((r) => r.id);
  const pack = ch.metadata?.kind === "topup" ? getTopup(ch.metadata.topup ?? "") : undefined;
  const totalPackCredits = pack && ch.amount > 0 ? topupCreditsFor(pack, ch.metadata) : 0;

  if (refundIds.length === 0) {
    const ref = `${ch.id}:${ch.amount_refunded}`;
    if (ch.metadata?.kind === "topup" && ch.metadata.topup === EDITOR_PASS.key && ch.amount_refunded > 0) {
      await voidEditorPass(ws.id, ref, ch.created ? new Date(ch.created * 1000) : undefined);
    }
    const known = await prisma.adsRefund.findFirst({ where: { stripeRefundId: ref } });
    if (known) return;
    const credits = pack && ch.amount > 0 ? Math.round((totalPackCredits * ch.amount_refunded) / ch.amount) : 0;
    if (credits > 0) await refundCredits(ws.id, ref, credits);
    if (pack?.key === UNLIMITED_WEEK.key && ch.amount_refunded > 0) await endUnlimitedWeek(ws.id, ref);
    await prisma.adsRefund.upsert({
      where: { stripeRefundId: ref },
      create: { workspaceId: ws.id, stripeRefundId: ref, amountCents: ch.amount_refunded, credits, reason: "stripe_dashboard", actorId: "stripe" },
      update: {},
    });
    return;
  }

  const knownRows = await prisma.adsRefund.findMany({
    where: { stripeRefundId: { in: refundIds } },
    select: { stripeRefundId: true, amountCents: true, credits: true },
  });
  const knownIds = new Set(knownRows.map((r) => r.stripeRefundId).filter((id): id is string => Boolean(id)));
  let alreadyClawed = knownRows.reduce((sum, r) => sum + Math.max(0, r.credits), 0);
  const knownAmount = knownRows.reduce((sum, r) => sum + Math.max(0, r.amountCents), 0);
  const unprocessed = refunds.filter((r) => !knownIds.has(r.id));

  // Keep editor-pass voiding idempotent per refund even if an admin refund row already exists.
  if (ch.metadata?.kind === "topup" && ch.metadata.topup === EDITOR_PASS.key && ch.amount_refunded > 0) {
    for (const r of refunds) await voidEditorPass(ws.id, r.id, ch.created ? new Date(ch.created * 1000) : undefined);
  }
  if (unprocessed.length === 0) return;

  const fallbackRemaining = Math.max(0, ch.amount_refunded - knownAmount);
  for (let i = 0; i < unprocessed.length; i++) {
    const r = unprocessed[i]!;
    const amountCents = typeof r.amount === "number" ? r.amount : i === 0 ? fallbackRemaining : 0;
    const rawCredits = pack && ch.amount > 0 ? Math.round((totalPackCredits * amountCents) / ch.amount) : 0;
    const credits = Math.min(Math.max(0, totalPackCredits - alreadyClawed), rawCredits);
    alreadyClawed += credits;
    if (credits > 0) await refundCredits(ws.id, r.id, credits);
    if (pack?.key === UNLIMITED_WEEK.key && amountCents > 0) await endUnlimitedWeek(ws.id, r.id);
    await prisma.adsRefund.upsert({
      where: { stripeRefundId: r.id },
      create: { workspaceId: ws.id, stripeRefundId: r.id, amountCents, credits, reason: "stripe_dashboard", actorId: "stripe" },
      update: {},
    });
  }
}

/** Dispatch a verified Stripe event. Returns false if the event type is ignored. */
export async function handleAdsStripeEvent(event: Stripe.Event): Promise<boolean> {
  await commissionsForStripeEvent(event); // partner commissions: wrapped, never throws
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      // Delayed payment methods complete the session "unpaid" first and pay later (async_payment_succeeded): fulfil both.
      if (event.data.object.metadata?.product !== "ads") return false;
      await fulfilCheckoutSession(event.data.object);
      return true;
    case "checkout.session.expired": {
      // Abandoned checkout (recovery): make sure the start is recorded (owner of the workspace in its metadata).
      const x = event.data.object;
      if (x.metadata?.product !== "ads") return false;
      const ws = await findWorkspace(x.metadata, idOf(x.customer));
      if (ws) await recordCheckoutSession(prisma, x, { userId: ws.ownerId, workspaceId: ws.id }, "expired");
      return true;
    }
    case "invoice.payment_failed": {
      // Win-back: payment_failed once per invoice (the engine sends the update-your-card sequence).
      const inv = event.data.object;
      const sub = inv.parent?.subscription_details;
      if (!sub || !inv.id) return false;
      const ws = await findWorkspace(sub.metadata, idOf(inv.customer));
      if (!ws) return false;
      await recordPaymentFailed(prisma, { userId: ws.ownerId, workspaceId: ws.id, billing: "ads", invoiceId: inv.id, subscriptionId: idOf(sub.subscription), amountCents: inv.amount_due, plan: invoicePlanKey(inv) ?? ws.adsPlan });
      return true;
    }
    case "invoice.paid":
      await fulfilPaidInvoice(event.data.object);
      return true;
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await onSubscriptionChanged(event.data.object, event.type === "customer.subscription.deleted");
      return true;
    case "charge.refunded":
      await onChargeRefunded(event.data.object);
      return true;
    default:
      return false;
  }
}
