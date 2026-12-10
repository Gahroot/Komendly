import type Stripe from "stripe";

export const REFERENCE_LIBRARY_PRODUCT = "reference_library";

export function stripeObjectId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id ?? null;
}

type Marked = { metadata?: Stripe.Metadata | null };
type SubscriptionDetails = Marked & { subscription?: string | Stripe.Subscription | null };

export function referenceSubscriptionDetails(value: unknown) {
  const object = value as { parent?: { subscription_details?: SubscriptionDetails | null }; subscription_details?: SubscriptionDetails | null; subscription?: SubscriptionDetails["subscription"] } | null;
  const details = object?.parent?.subscription_details ?? object?.subscription_details;
  const subscription = details?.subscription ?? object?.subscription;
  return { subscription, metadata: details?.metadata };
}

export function isReferenceLibraryStripeObject(value: unknown): boolean {
  const { metadata, subscription } = referenceSubscriptionDetails(value);
  return [
    (value as Marked | null)?.metadata,
    metadata,
    typeof subscription === "object" ? subscription?.metadata : null,
  ].some((entry) => entry?.product === REFERENCE_LIBRARY_PRODUCT);
}

export function referenceStripeBinding(metadata: Stripe.Metadata | null | undefined) {
  if (metadata?.product !== REFERENCE_LIBRARY_PRODUCT || !metadata.workspaceId || !metadata.attemptId || !metadata.priceId) return null;
  return { workspaceId: metadata.workspaceId, attemptId: metadata.attemptId, priceId: metadata.priceId };
}

export type ReferenceStripeBinding = NonNullable<ReturnType<typeof referenceStripeBinding>>;

export function terminalReferenceSubscription(status: string | null) {
  return status === "canceled" || status === "incomplete_expired";
}

const stripeDate = (value: number | null | undefined) => (
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 8.64e12 ? new Date(value * 1000) : null
);

/** No free trial or guessed period; older Stripe versions put the period at subscription level. */
export function paidReferenceExpiry(sub: Stripe.Subscription, priceId: string): Date | null {
  const item = sub.items.data[0];
  const invoice = sub.latest_invoice;
  if (sub.status !== "active" || sub.pause_collection || sub.ended_at || sub.items.has_more || sub.items.data.length !== 1 ||
      item?.price.id !== priceId || item.quantity !== 1 || !invoice || typeof invoice === "string" ||
      invoice.status !== "paid" || !(invoice.amount_paid > 0)) return null;
  const legacy = sub as Stripe.Subscription & { current_period_end?: number };
  const periodEnd = stripeDate(item.current_period_end ?? legacy.current_period_end);
  const line = invoice.lines?.data.find((entry) => {
    const details = entry.parent?.subscription_item_details;
    const old = entry as typeof entry & { price?: Stripe.Price; subscription_item?: string | null; proration?: boolean };
    return (details?.subscription_item ?? old.subscription_item) === item.id && !(details?.proration ?? old.proration) &&
      stripeObjectId(entry.pricing?.price_details?.price ?? old.price) === priceId && entry.amount > 0;
  });
  // An older paid invoice must not grant the newly opened, still-unpaid billing period.
  const paidThrough = stripeDate(line?.period.end);
  if (!periodEnd || !paidThrough) return null;
  const cancelAt = stripeDate(sub.cancel_at);
  return new Date(Math.min(periodEnd.getTime(), paidThrough.getTime(), cancelAt?.getTime() ?? Infinity));
}
