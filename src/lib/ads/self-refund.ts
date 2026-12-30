// 30-day guarantee, self-serve ("Refund my first payment"): reuses the admin refund path (issueAdsRefund: Stripe
// refund + AdsRefund row + credit clawback clamped at 0), then cancels the subscription. Once per user/email/card.
import type Stripe from "stripe";
import type { AdsWorkspace, User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { issueAdsRefund } from "./billing-admin";
import { getAdsStripe } from "./billing-stripe";
import { recordDeliveryIssue } from "./delivery-server";
import { trackAdsEvent } from "./events";
import { refundThreeMonths } from "./three-months-server";
import { stopTeamFor } from "./team/stop";
import { selfRefundEligibility, SELF_REFUND_MESSAGES, type SelfRefundEligibility, type SelfRefundReason } from "./self-refund-rules";

const LIVE = ["active", "trialing", "past_due"];
const norm = (email: string) => email.trim().toLowerCase();

async function priorSelfRefund(userId: string, email: string, cardFingerprint: string | null): Promise<boolean> {
  const or: object[] = [{ userId }, { props: { path: ["email"], equals: norm(email) } }];
  if (cardFingerprint) or.push({ props: { path: ["cardFingerprint"], equals: cardFingerprint } });
  return Boolean(await prisma.adsEvent.findFirst({ where: { name: "self_refund", OR: or }, select: { id: true } }));
}

export async function getSelfRefundEligibility(
  ws: AdsWorkspace,
  user: Pick<User, "id" | "email">,
  now: Date = new Date(),
  cardFingerprint: string | null = null,
  preloaded?: {
    first?: { props: unknown; createdAt: Date } | null;
    workspaceRefunds?: number;
  },
): Promise<SelfRefundEligibility> {
  const [first, workspaceRefunds, prior] = await Promise.all([
    preloaded && "first" in preloaded
      ? Promise.resolve(preloaded.first)
      : prisma.adsEvent.findFirst({ where: { name: "paid_converted", workspaceId: ws.id }, orderBy: { createdAt: "asc" }, select: { props: true, createdAt: true } }),
    preloaded && "workspaceRefunds" in preloaded
      ? Promise.resolve(preloaded.workspaceRefunds!)
      : prisma.adsRefund.count({ where: { workspaceId: ws.id } }),
    priorSelfRefund(user.id, user.email, cardFingerprint),
  ]);
  const props = (first?.props ?? {}) as { invoiceId?: unknown; amountCents?: unknown };
  const firstPaid = first && typeof props.invoiceId === "string" && typeof props.amountCents === "number" ? { invoiceId: props.invoiceId, amountCents: props.amountCents, at: first.createdAt } : null;
  return selfRefundEligibility({ firstPaid, subscriptionLive: Boolean(ws.stripeSubscriptionId) && LIVE.includes(ws.subscriptionStatus), workspaceRefunds, priorSelfRefund: prior, now });
}

/** The charge behind an invoice (Stripe API 2025+: invoice -> invoice payment -> payment intent -> latest charge). */
async function chargeForInvoice(stripe: Stripe, invoiceId: string): Promise<Stripe.Charge | null> {
  const payments = await stripe.invoicePayments.list({ invoice: invoiceId, limit: 5 });
  for (const p of payments.data) {
    const pi = p.payment.payment_intent;
    const piId = typeof pi === "string" ? pi : pi?.id;
    if (piId) {
      const intent = await stripe.paymentIntents.retrieve(piId, { expand: ["latest_charge"] });
      const ch = intent.latest_charge;
      if (ch && typeof ch !== "string") return ch;
    }
    const charge = p.payment.charge;
    if (charge) return typeof charge === "string" ? stripe.charges.retrieve(charge) : charge;
  }
  return null;
}

export type SelfRefundResult = { ok: true; amountCents: number } | { ok: false; error: string };

export async function runSelfRefund(ws: AdsWorkspace, user: Pick<User, "id" | "email">, reason: SelfRefundReason | null): Promise<SelfRefundResult> {
  const pre = await getSelfRefundEligibility(ws, user);
  if (!pre.ok) return { ok: false, error: SELF_REFUND_MESSAGES[pre.reason] };
  const stripe = getAdsStripe();
  if (!stripe || !ws.stripeSubscriptionId) return { ok: false, error: "Refunds aren't available right now. Please try again later." };
  const charge = await chargeForInvoice(stripe, pre.invoiceId);
  if (!charge || !charge.paid || charge.refunded) return { ok: false, error: "We couldn't find that payment. Please try again later." };
  const fingerprint = charge.payment_method_details?.card?.fingerprint ?? null;
  // Second check with the card: one refund per card, even across accounts (only re-checks fingerprint if present).
  if (fingerprint) {
    const cardDup = await prisma.adsEvent.findFirst({ where: { name: "self_refund", props: { path: ["cardFingerprint"], equals: fingerprint } }, select: { id: true } });
    if (cardDup) return { ok: false, error: SELF_REFUND_MESSAGES.already_refunded };
  }
  // Claw back what that invoice granted (plan credits + launch bonus), clamped at 0 by refundCredits.
  const granted = await prisma.creditLedger.aggregate({ where: { workspaceId: ws.id, stripeRef: { in: [pre.invoiceId, `offer_bonus:${pre.invoiceId}`] }, delta: { gt: 0 } }, _sum: { delta: true } });
  const amountCents = charge.amount - charge.amount_refunded;
  const res = await issueAdsRefund({ workspaceId: ws.id, actorId: user.id, amountCents, credits: granted._sum.delta ?? 0, reason: `self_refund${reason ? `: ${reason}` : ""}`, viaStripe: true, chargeId: charge.id, idempotencyKey: `self_refund:${ws.id}:${pre.invoiceId}` });
  if (!res.ok) return { ok: false, error: "The refund didn't go through. Please try again in a minute." };
  // The plan ends now, so months paid ahead go back too. A failure must not undo the refund that already went through: it is logged for a person.
  const ahead = await refundThreeMonths(ws, user.id).catch(async (e) => { await recordDeliveryIssue("prepay_refund_failed", { workspaceId: ws.id, props: { userId: user.id } }, e); return 0; });
  // Ozzy's team stops at once (the charge.refunded webhook does the same, idempotently).
  await stopTeamFor(ws.id, { status: "stopped", reason: "refund", summary: "Your payment was refunded, so the team paused your ads." }).catch((e) => console.error("[ads/team] stop after self-refund failed", e));
  await trackAdsEvent("self_refund", { id: `self_refund:${ws.id}:${pre.invoiceId}`, workspaceId: ws.id, userId: user.id, props: { reason, invoiceId: pre.invoiceId, amountCents, threeMonthsRefundedCents: ahead, email: norm(user.email), cardFingerprint: fingerprint, plan: ws.adsPlan, refundId: res.refundId } });
  // Cancel now; the customer.subscription.deleted webhook records the churn. Mark it here too so the page is right at once.
  await stripe.subscriptions.cancel(ws.stripeSubscriptionId, { prorate: false }).catch(() => null);
  await prisma.adsWorkspace.update({ where: { id: ws.id }, data: { subscriptionStatus: "canceled", canceledAt: new Date() } });
  return { ok: true, amountCents: amountCents + ahead };
}
