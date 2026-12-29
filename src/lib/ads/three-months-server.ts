// Server side of "the next 3 months for $397" (rules and words: three-months.ts): who may buy it, the Stripe credit it buys,
// what a cancel and a refund do. Every Stripe change is looked up before it is made, so webhook + success page + retries are safe.
import type Stripe from "stripe";
import type { AdsWorkspace } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";
import { issueAdsRefund } from "./billing-admin";
import { LAUNCH_QUARTER } from "./billing-config";
import { getAdsStripe } from "./billing-stripe";
import { applyCreditMutation } from "./credits";
import { addBillingMonths, THREE_MONTHS_CREDIT_CENTS, THREE_MONTHS_FLAG, THREE_MONTHS_MONTHLY_CENTS, THREE_MONTHS_NOTE, THREE_MONTHS_WINDOW_HOURS } from "./three-months";

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : v?.id ?? null);
type Ws = Pick<AdsWorkspace, "id" | "ownerId" | "adsPlan" | "subscriptionStatus" | "stripeSubscriptionId" | "stripeCustomerId" | "suspendedAt">;

/** Unreadable = off: this extra must never get in the way of the $97 checkout itself. */
export async function threeMonthsOn(): Promise<boolean> {
  try {
    return (await prisma.adsFeatureFlag.findUnique({ where: { key: THREE_MONTHS_FLAG }, select: { enabled: true } }))?.enabled !== false;
  } catch { return false; }
}

/** Open: paid the discounted first month in the last 24 hours, plan running, never bought this. */
export async function threeMonthsOpen(ws: Ws, now = new Date()): Promise<boolean> {
  if (ws.suspendedAt || !ws.stripeSubscriptionId || !ws.stripeCustomerId || ws.subscriptionStatus !== "active" || ws.adsPlan !== LAUNCH_QUARTER.plan) return false;
  const [on, paid, bought, shopify] = await Promise.all([
    threeMonthsOn(),
    prisma.adsEvent.findFirst({ where: { workspaceId: ws.id, name: "paid_converted" }, orderBy: { createdAt: "asc" }, select: { createdAt: true, props: true } }),
    prisma.creditLedger.findFirst({ where: { workspaceId: ws.id, note: THREE_MONTHS_NOTE }, select: { id: true } }),
    shopifyBillingFor({ userId: ws.ownerId }),
  ]);
  const props = (paid?.props ?? {}) as { offer?: unknown; amountCents?: unknown };
  return on && !bought && !shopify && Boolean(paid) && props.offer === LAUNCH_QUARTER.key && Number(props.amountCents) > 0 && now.getTime() - paid!.createdAt.getTime() < THREE_MONTHS_WINDOW_HOURS * 3_600_000;
}

const findTxn = async (stripe: Stripe, customer: string, key: "prepay" | "prepayReversed", sessionId: string) =>
  (await stripe.customers.listBalanceTransactions(customer, { limit: 100 })).data.find((t) => t.metadata?.[key] === sessionId);

/** Paid: put the three months on the customer's Stripe account, then record it (0 credits; the renewals grant the plan's credits). */
export async function grantThreeMonths(ws: { id: string; stripeCustomerId: string | null }, s: Stripe.Checkout.Session): Promise<void> {
  const ref = `checkout:${s.id}`;
  if (await prisma.creditLedger.findUnique({ where: { stripeRef: ref }, select: { id: true } })) return;
  const stripe = getAdsStripe(), customer = idOf(s.customer) ?? ws.stripeCustomerId;
  if (!stripe || !customer) throw new Error("three months paid but no Stripe customer"); // the webhook retries
  if (!(await findTxn(stripe, customer, "prepay", s.id))) {
    await stripe.customers.createBalanceTransaction(customer, { amount: -THREE_MONTHS_CREDIT_CENTS, currency: "usd", description: "3 months of Ozzy Ad Department, paid ahead", metadata: { product: "ads", workspaceId: ws.id, prepay: s.id } }, { idempotencyKey: `prepay:${s.id}` });
  }
  await applyCreditMutation({ workspaceId: ws.id, reason: "topup", delta: 0, stripeRef: ref, note: THREE_MONTHS_NOTE });
}

const purchaseOf = (workspaceId: string) => prisma.creditLedger.findFirst({ where: { workspaceId, note: THREE_MONTHS_NOTE, stripeRef: { startsWith: "checkout:" } }, orderBy: { createdAt: "desc" }, select: { stripeRef: true } });

/** Months still paid for and not used yet. A renewal bill waiting to go out already has its month. */
async function monthsLeft(stripe: Stripe, customer: string, subscription: string): Promise<number> {
  const [c, drafts] = await Promise.all([stripe.customers.retrieve(customer), stripe.invoices.list({ customer, subscription, status: "draft", limit: 5 })]);
  if (c.deleted) return 0;
  return Math.max(0, Math.floor(-c.balance / THREE_MONTHS_MONTHLY_CENTS) - drafts.data.length);
}

/**
 * They cancelled while months are still paid for: Stripe would stop at the end of this month, so move the end to when the paid
 * months run out. Only ever moves a cancel that lands on this period's end, so it can't chase its own update.
 */
export async function keepPaidMonths(ws: { id: string }, sub: Stripe.Subscription): Promise<void> {
  const end = sub.items.data[0]?.current_period_end, customer = idOf(sub.customer);
  const stopsNow = sub.cancel_at_period_end || (sub.cancel_at !== null && end !== undefined && sub.cancel_at <= end + 3600);
  if (!stopsNow || !end || !customer || sub.status !== "active" || !(await purchaseOf(ws.id))) return;
  const stripe = getAdsStripe();
  if (!stripe) return;
  const n = await monthsLeft(stripe, customer, sub.id);
  if (n > 0) await stripe.subscriptions.update(sub.id, { cancel_at: addBillingMonths(end, n, sub.billing_cycle_anchor), proration_behavior: "none" });
}

/** The payment was refunded: take the unused months back off the Stripe account. Safe to repeat. */
export async function reverseThreeMonths(customer: string, sessionId: string): Promise<void> {
  const stripe = getAdsStripe();
  if (!stripe || !(await findTxn(stripe, customer, "prepay", sessionId)) || (await findTxn(stripe, customer, "prepayReversed", sessionId))) return;
  const c = await stripe.customers.retrieve(customer);
  const amount = c.deleted ? 0 : Math.min(THREE_MONTHS_CREDIT_CENTS, -c.balance);
  if (amount > 0) await stripe.customers.createBalanceTransaction(customer, { amount, currency: "usd", description: "3 months refunded", metadata: { product: "ads", prepayReversed: sessionId } }, { idempotencyKey: `prepay_reversed:${sessionId}` });
}

/** The 30-day guarantee ends the plan, so the months paid ahead go back too. Returns the cents refunded (0 = nothing bought). */
export async function refundThreeMonths(ws: { id: string; stripeCustomerId: string | null }, actorId: string): Promise<number> {
  const sessionId = (await purchaseOf(ws.id))?.stripeRef?.slice("checkout:".length);
  const stripe = getAdsStripe();
  if (!sessionId || !stripe) return 0;
  const s = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent.latest_charge"] });
  const pi = s.payment_intent, charge = pi && typeof pi !== "string" ? pi.latest_charge : null;
  if (!charge || typeof charge === "string" || !charge.paid || charge.refunded) return 0;
  const amountCents = charge.amount - charge.amount_refunded;
  const r = await issueAdsRefund({ workspaceId: ws.id, actorId, amountCents, credits: 0, reason: "self_refund: three_months", viaStripe: true, chargeId: charge.id, idempotencyKey: `self_refund:${ws.id}:${sessionId}` });
  if (!r.ok) throw new Error(r.error);
  if (ws.stripeCustomerId) await reverseThreeMonths(ws.stripeCustomerId, sessionId);
  return amountCents;
}
