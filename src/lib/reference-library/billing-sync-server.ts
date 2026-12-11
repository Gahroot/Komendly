import type { ReferenceEntitlement } from "@prisma/client";
import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";
import { isReferenceLibraryStripeObject, paidReferenceExpiry, referenceStripeBinding, referenceSubscriptionDetails, stripeObjectId, terminalReferenceSubscription, type ReferenceStripeBinding } from "./billing-stripe";

export function matchesReferenceAttempt(row: ReferenceEntitlement | null, binding: ReferenceStripeBinding): row is ReferenceEntitlement {
  return row !== null && row.workspaceId === binding.workspaceId && row.stripeAttemptId === binding.attemptId && row.stripePriceId === binding.priceId;
}

class SyncConflict extends Error {}

async function syncSubscription(binding: ReferenceStripeBinding, subscriptionId: string, eventId?: string, deletion?: Stripe.Subscription, expectedCustomer?: string) {
  if (eventId && await prisma.referenceBillingEvent.findUnique({ where: { id: eventId }, select: { id: true } })) return;
  for (let retry = 0; retry < 5; retry++) {
    const row = await prisma.referenceEntitlement.findUnique({ where: { workspaceId: binding.workspaceId } });
    if (!matchesReferenceAttempt(row, binding) || (row.stripeSubscriptionId && row.stripeSubscriptionId !== subscriptionId) ||
        terminalReferenceSubscription(row.stripeSubscriptionStatus)) return;

    // Stripe events (and checkout returns) are triggers, not ordered snapshots. Read the current
    // subscription after reading the DB version; if another sync writes first, refetch both.
    // A signed deletion is terminal for this subscription ID even if another read is in flight.
    const sub = deletion ?? await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] });
    const actual = referenceStripeBinding(sub.metadata);
    const customerId = stripeObjectId(sub.customer);
    if (sub.id !== subscriptionId || !actual || !matchesReferenceAttempt(row, actual) || !customerId ||
        (row.stripeCustomerId && row.stripeCustomerId !== customerId) || (expectedCustomer && expectedCustomer !== customerId)) return;
    const paidThrough = deletion ? null : paidReferenceExpiry(sub, binding.priceId);
    const now = new Date();
    const expiresAt = paidThrough ?? (row.expiresAt < now ? row.expiresAt : now);
    const status = deletion ? "canceled" : sub.status;

    try {
      await prisma.$transaction(async (tx) => {
        if (eventId) {
          const inserted = await tx.referenceBillingEvent.createMany({ data: { id: eventId, workspaceId: row.workspaceId }, skipDuplicates: true });
          if (!inserted.count) return;
        }
        const changed = await tx.referenceEntitlement.updateMany({
          where: { workspaceId: row.workspaceId, stripeAttemptId: row.stripeAttemptId, stripeVersion: row.stripeVersion },
          data: {
            stripeVersion: { increment: 1 }, stripeCustomerId: customerId, stripeSubscriptionId: sub.id,
            stripeSubscriptionStatus: status, expiresAt,
            // revokedAt is an operator override. Stripe never clears or writes it.
          },
        });
        if (!changed.count) throw new SyncConflict(); // receipt rolls back with a lost CAS
      });
      return;
    } catch (error) {
      if (!(error instanceof SyncConflict)) throw error;
    }
  }
  throw new Error("Reference Library billing sync could not acquire the current state; retry.");
}

export async function syncReferenceCheckoutSession(session: Stripe.Checkout.Session, eventId?: string) {
  const binding = referenceStripeBinding(session.metadata);
  if (!binding || session.mode !== "subscription") return;
  const row = await prisma.referenceEntitlement.findUnique({ where: { workspaceId: binding.workspaceId } });
  const customer = stripeObjectId(session.customer);
  if (!matchesReferenceAttempt(row, binding) || (row.stripeCheckoutId && row.stripeCheckoutId !== session.id) ||
      (row.stripeCustomerId && customer && row.stripeCustomerId !== customer)) return;
  // Even an expired/unpaid Session can repair the ID if Checkout creation crashed after Stripe accepted it.
  if (!row.stripeCheckoutId) {
    await prisma.referenceEntitlement.updateMany({
      where: { workspaceId: row.workspaceId, stripeAttemptId: binding.attemptId, stripeCheckoutId: null },
      data: { stripeCheckoutId: session.id, stripeVersion: { increment: 1 } },
    });
  }
  const subId = stripeObjectId(session.subscription);
  if (subId && customer && session.status === "complete" && session.payment_status === "paid") {
    await syncSubscription(binding, subId, eventId, undefined, customer);
  }
}

/** Dispatch only after Stripe signature validation. True means don't run other product handlers. */
export async function handleReferenceStripeEvent(event: Stripe.Event): Promise<boolean> {
  if (!isReferenceLibraryStripeObject(event.data.object)) return false;
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired":
      await syncReferenceCheckoutSession(event.data.object, event.id);
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
    case "customer.subscription.deleted": {
      const sub = event.data.object;
      const binding = referenceStripeBinding(sub.metadata);
      if (binding) await syncSubscription(binding, sub.id, event.id, event.type === "customer.subscription.deleted" ? sub : undefined);
      break;
    }
    case "invoice.paid":
    case "invoice.payment_succeeded":
    case "invoice.payment_failed":
    case "invoice.voided":
    case "invoice.marked_uncollectible": {
      const invoice = event.data.object;
      const { metadata, subscription } = referenceSubscriptionDetails(invoice);
      const binding = referenceStripeBinding(metadata) ?? referenceStripeBinding(invoice.metadata) ??
        (typeof subscription === "object" ? referenceStripeBinding(subscription?.metadata) : null);
      const subId = stripeObjectId(subscription);
      if (binding && subId) await syncSubscription(binding, subId, event.id);
      break;
    }
  }
  return true;
}
