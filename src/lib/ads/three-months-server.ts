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

export const THREE_MONTHS_REVERSED_NOTE = "three_months_reversed";

/** Open: paid the discounted first month in the last 24 hours, plan running, never bought this. */
export async function threeMonthsOpen(
  ws: Ws,
  now = new Date(),
  preloaded?: { paid?: { createdAt: Date; props: unknown } | null; bought?: boolean },
): Promise<boolean> {
  if (ws.suspendedAt || !ws.stripeSubscriptionId || !ws.stripeCustomerId || ws.subscriptionStatus !== "active" || ws.adsPlan !== LAUNCH_QUARTER.plan) return false;
  const [on, paid, bought, shopify] = await Promise.all([
    threeMonthsOn(),
    preloaded && "paid" in preloaded
      ? Promise.resolve(preloaded.paid)
      : prisma.adsEvent.findFirst({ where: { workspaceId: ws.id, name: "paid_converted" }, orderBy: { createdAt: "asc" }, select: { createdAt: true, props: true } }),
    preloaded && "bought" in preloaded
      ? Promise.resolve(preloaded.bought ? { id: "preloaded" } : null)
      : prisma.creditLedger.findFirst({ where: { workspaceId: ws.id, note: THREE_MONTHS_NOTE }, select: { id: true } }),
    shopifyBillingFor({ userId: ws.ownerId }),
  ]);
  const props = (paid?.props ?? {}) as { offer?: unknown; amountCents?: unknown };
  return on && !bought && !shopify && Boolean(paid) && props.offer === LAUNCH_QUARTER.key && Number(props.amountCents) > 0 && now.getTime() - paid!.createdAt.getTime() < THREE_MONTHS_WINDOW_HOURS * 3_600_000;
}

async function listAllBalanceTxns(stripe: Stripe, customer: string): Promise<Stripe.CustomerBalanceTransaction[]> {
  const out: Stripe.CustomerBalanceTransaction[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await stripe.customers.listBalanceTransactions(customer, { limit: 100, ...(startingAfter ? { starting_after: startingAfter } : {}) });
    out.push(...res.data);
    if (!res.has_more || res.data.length === 0) break;
    startingAfter = res.data[res.data.length - 1]!.id;
  }
  return out;
}

const hasTxn = (txns: Stripe.CustomerBalanceTransaction[], key: "prepay" | "prepayReversed", sessionId: string) =>
  txns.some((t) => t.metadata?.[key] === sessionId);

/** Paid: put the three months on the customer's Stripe account, then record it (0 credits; the renewals grant the plan's credits). */
export async function grantThreeMonths(ws: { id: string; stripeCustomerId: string | null }, s: Stripe.Checkout.Session): Promise<void> {
  const ref = `checkout:${s.id}`;
  if (await prisma.creditLedger.findUnique({ where: { stripeRef: ref }, select: { id: true } })) return;
  const existingPrepay = await prisma.creditLedger.findFirst({ where: { workspaceId: ws.id, note: THREE_MONTHS_NOTE, stripeRef: { startsWith: "checkout:" } }, select: { id: true, stripeRef: true } });
  if (existingPrepay) {
    // Another session already granted the 3-month prepay for this workspace; flag loudly instead of double-crediting.
    const { recordDeliveryIssue } = await import("./delivery-server");
    await recordDeliveryIssue("prepay_duplicate", { workspaceId: ws.id, props: { checkoutSessionId: s.id, existingRef: existingPrepay.stripeRef } }).catch(() => undefined);
    return;
  }
  const stripe = getAdsStripe(), customer = idOf(s.customer) ?? ws.stripeCustomerId;
  if (!stripe || !customer) throw new Error("three months paid but no Stripe customer"); // the webhook retries
  const txns = await listAllBalanceTxns(stripe, customer);
  if (!hasTxn(txns, "prepay", s.id)) {
    await stripe.customers.createBalanceTransaction(customer, { amount: -THREE_MONTHS_CREDIT_CENTS, currency: "usd", description: "3 months of Ozzy Ad Department, paid ahead", metadata: { product: "ads", workspaceId: ws.id, prepay: s.id } }, { idempotencyKey: `prepay:${s.id}` });
  }
  await applyCreditMutation({ workspaceId: ws.id, reason: "topup", delta: 0, stripeRef: ref, note: THREE_MONTHS_NOTE });
}

const purchasesOf = (workspaceId: string) =>
  prisma.creditLedger.findMany({ where: { workspaceId, note: THREE_MONTHS_NOTE, stripeRef: { startsWith: "checkout:" } }, orderBy: { createdAt: "desc" }, select: { stripeRef: true } });

const purchaseOf = (workspaceId: string) =>
  prisma.creditLedger.findFirst({ where: { workspaceId, note: THREE_MONTHS_NOTE, stripeRef: { startsWith: "checkout:" } }, orderBy: { createdAt: "desc" }, select: { stripeRef: true } });

function monthlyCentsFor(sub?: Stripe.Subscription): number {
  const price = sub?.items.data[0]?.price;
  if (price?.recurring?.interval === "month" && price.unit_amount && price.unit_amount > 0) return price.unit_amount;
  return THREE_MONTHS_MONTHLY_CENTS;
}

/** Months still paid for and not used yet. A renewal bill waiting to go out (draft or open) already has its month. */
async function monthsLeft(stripe: Stripe, customer: string, subscription: string, monthlyCents = THREE_MONTHS_MONTHLY_CENTS): Promise<number> {
  const [c, drafts, opens] = await Promise.all([
    stripe.customers.retrieve(customer),
    stripe.invoices.list({ customer, subscription, status: "draft", limit: 5 }),
    stripe.invoices.list({ customer, subscription, status: "open", limit: 5 }),
  ]);
  if (c.deleted) return 0;
  return Math.max(0, Math.floor(-c.balance / monthlyCents) - drafts.data.length - opens.data.length);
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
  const n = await monthsLeft(stripe, customer, sub.id, monthlyCentsFor(sub));
  if (n > 0) await stripe.subscriptions.update(sub.id, { cancel_at: addBillingMonths(end, n, sub.billing_cycle_anchor), proration_behavior: "none" });
}

/** If a refunded prepay previously pushed cancel_at out past the current period, pull cancel_at back so they aren't billed unexpectedly. */
async function pullbackCancelAt(stripe: Stripe, customer: string, workspaceId: string | undefined): Promise<void> {
  if (!workspaceId) return;
  const ws = await prisma.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { stripeSubscriptionId: true, subscriptionStatus: true } }).catch(() => null);
  if (!ws?.stripeSubscriptionId || ws.subscriptionStatus !== "active") return;
  const sub = await stripe.subscriptions.retrieve(ws.stripeSubscriptionId).catch(() => null);
  const end = sub?.items.data[0]?.current_period_end;
  if (!sub || sub.status !== "active" || !end || sub.cancel_at === null || sub.cancel_at <= end + 3600) return;
  const n = await monthsLeft(stripe, customer, sub.id, monthlyCentsFor(sub));
  const target = n > 0 ? addBillingMonths(end, n, sub.billing_cycle_anchor) : end;
  if (target < sub.cancel_at - 3600) {
    await stripe.subscriptions.update(sub.id, { cancel_at: target, proration_behavior: "none" });
  }
}

/** The payment was refunded: take the unused months back off the Stripe account and pull back any extended cancel_at. Safe to repeat. */
export async function reverseThreeMonths(customer: string, sessionId: string, workspaceId?: string): Promise<void> {
  const stripe = getAdsStripe();
  if (!stripe) return;
  const txns = await listAllBalanceTxns(stripe, customer);
  if (!hasTxn(txns, "prepay", sessionId)) return;
  if (!hasTxn(txns, "prepayReversed", sessionId)) {
    const c = await stripe.customers.retrieve(customer);
    const amount = c.deleted ? 0 : Math.min(THREE_MONTHS_CREDIT_CENTS, -c.balance);
    if (amount > 0) await stripe.customers.createBalanceTransaction(customer, { amount, currency: "usd", description: "3 months refunded", metadata: { product: "ads", prepayReversed: sessionId } }, { idempotencyKey: `prepay_reversed:${sessionId}` });
  }
  await pullbackCancelAt(stripe, customer, workspaceId);
  if (workspaceId) {
    await applyCreditMutation({ workspaceId, reason: "refund", delta: 0, stripeRef: `prepay_reversed:${sessionId}`, note: THREE_MONTHS_REVERSED_NOTE }).catch(() => undefined);
  }
}

/** The 30-day guarantee ends the plan, so the months paid ahead go back too. Returns the cents refunded (0 = nothing bought). */
export async function refundThreeMonths(ws: { id: string; stripeCustomerId: string | null }, actorId: string): Promise<number> {
  const rows = await purchasesOf(ws.id);
  const stripe = getAdsStripe();
  if (rows.length === 0 || !stripe) return 0;
  let totalRefunded = 0;
  for (const row of rows) {
    const sessionId = row.stripeRef?.slice("checkout:".length);
    if (!sessionId) continue;
    const s = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent.latest_charge"] });
    const customer = idOf(s.customer) ?? ws.stripeCustomerId;
    const pi = s.payment_intent, charge = pi && typeof pi !== "string" ? pi.latest_charge : null;
    if (!charge || typeof charge === "string" || !charge.paid) continue;
    if (charge.refunded) {
      // Already refunded in Stripe (e.g. retry after crash between refund and balance reversal): still ensure credit/cancel_at reversal ran.
      if (customer) await reverseThreeMonths(customer, sessionId, ws.id);
      continue;
    }
    const amountCents = charge.amount - charge.amount_refunded;
    const r = await issueAdsRefund({ workspaceId: ws.id, actorId, amountCents, credits: 0, reason: "self_refund: three_months", viaStripe: true, chargeId: charge.id, idempotencyKey: `self_refund:${ws.id}:${sessionId}` });
    if (!r.ok) throw new Error(r.error);
    if (customer) await reverseThreeMonths(customer, sessionId, ws.id);
    totalRefunded += amountCents;
  }
  return totalRefunded;
}
