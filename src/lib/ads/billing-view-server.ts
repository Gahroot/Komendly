// Server reads for what the billing page and the account menu say (see billing-view.ts for the words). Prisma + Stripe live here.
import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { getAdsStripe } from "./billing-stripe";
import { classifyTopups, paymentRows, type LiveSubscription, type PaymentRow, type PurchaseState } from "./billing-view";
import { editPassEndsFor } from "./edit-access";

/** What this workspace bought outside a plan: the $9 unlock, a running $19 editor pass, a credit pack. Never throws into a page. */
export async function loadPurchaseState(workspaceId: string, now: Date = new Date()): Promise<PurchaseState> {
  try {
    const [topups, editPassEnds] = await Promise.all([
      prisma.creditLedger.findMany({ where: { workspaceId, reason: "topup", delta: { gt: 0 } }, select: { note: true, delta: true }, orderBy: { createdAt: "desc" }, take: 50 }),
      editPassEndsFor(workspaceId, now),
    ]);
    return { ...classifyTopups(topups), editPassEnds };
  } catch {
    return { unlockedPack: false, boughtCredits: false, editPassEnds: null };
  }
}

const LIVE_TIMEOUT_MS = 2500;

/** Pure: the cancel facts and billing interval of a Stripe subscription (period end is on the item in current API versions, on the subscription in older ones). */
export function liveSubscriptionOf(sub: Pick<Stripe.Subscription, "cancel_at_period_end" | "cancel_at" | "items"> & { current_period_end?: number }): LiveSubscription {
  const firstItem = sub.items?.data?.[0];
  const periodEnd = firstItem?.current_period_end ?? sub.current_period_end ?? null;
  const unix = sub.cancel_at ?? periodEnd;
  const cancelAtPeriodEnd = Boolean(sub.cancel_at_period_end || sub.cancel_at);
  const rawInterval = firstItem?.price?.recurring?.interval;
  const interval: "month" | "year" | undefined = rawInterval === "year" ? "year" : rawInterval === "month" ? "month" : undefined;
  return {
    cancelAtPeriodEnd,
    endsAt: unix ? new Date(unix * 1000) : null,
    ...(interval ? { interval } : {}),
  };
}

/**
 * Read the subscription from Stripe on page render (the workspace row has no "cancelling" flag, and there is no schema change).
 * Fails soft: no key, no subscription, a Stripe error or a slow answer all give null and the page shows its stored text.
 */
export async function loadLiveSubscription(subscriptionId: string | null | undefined, stripe: Stripe | null = getAdsStripe()): Promise<LiveSubscription | null> {
  if (!subscriptionId || !stripe) return null;
  try {
    const sub = await Promise.race([
      stripe.subscriptions.retrieve(subscriptionId),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("stripe timeout")), LIVE_TIMEOUT_MS)),
    ]);
    return liveSubscriptionOf(sub);
  } catch {
    return null;
  }
}

/** Paid checkouts and renewals with the amount we stored when Stripe confirmed them (AdsEvent purchased/renewed). Newest first. */
export async function loadPayments(workspaceId: string): Promise<PaymentRow[]> {
  try {
    const events = await prisma.adsEvent.findMany({ where: { workspaceId, name: { in: ["purchased", "renewed"] } }, orderBy: { createdAt: "desc" }, take: 50, select: { name: true, createdAt: true, props: true } });
    return paymentRows(events);
  } catch {
    return [];
  }
}
