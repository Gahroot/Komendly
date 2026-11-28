// Checkout success-page fulfilment (Stripe's guidance: fulfil from the webhook AND on the success page, idempotently, so a
// late or failed webhook never leaves a payer waiting: https://docs.stripe.com/checkout/fulfillment). The success URLs
// (/ads/runs/<id> after the $9 unlock, /ads/billing, /ads/team) call this before they render, so the pack is unlocked and
// credits are in on first paint. Same handlers as the webhook (billing-webhook.ts), every effect keyed per session/invoice.
import type Stripe from "stripe";
import { getAdsStripe } from "./billing-stripe";
import { fulfilCheckoutSession, fulfilPaidInvoice } from "./billing-webhook";
import { recordDeliveryIssue } from "./delivery-server";

export type CheckoutSyncResult = "fulfilled" | "unpaid" | "skipped" | "failed";

const SESSION_ID = /^cs_(test|live)_[\w]+$/;

/** Never throws: a sync failure is logged (AdsEvent checkout_sync_failed) and the webhook still retries. */
export async function syncAdsCheckout(sessionId: string | undefined | null, workspaceId: string, stripe: Stripe | null = getAdsStripe()): Promise<CheckoutSyncResult> {
  if (!sessionId || !SESSION_ID.test(sessionId) || !stripe) return "skipped";
  try {
    const s = await stripe.checkout.sessions.retrieve(sessionId);
    // Only this workspace's own ads sessions (a shared/guessed session id can't fulfil someone else's purchase here).
    if (s.metadata?.product !== "ads" || s.metadata?.workspaceId !== workspaceId) return "skipped";
    if (s.payment_status === "unpaid") return "unpaid"; // delayed payment method: async_payment_succeeded fulfils it later
    await fulfilCheckoutSession(s);
    // Subscriptions get their credits from the first invoice (normally invoice.paid): fulfil it here too once it's paid.
    const invoiceId = typeof s.invoice === "string" ? s.invoice : s.invoice?.id;
    if (s.mode === "subscription" && invoiceId) {
      const inv = await stripe.invoices.retrieve(invoiceId);
      if (inv.status === "paid") await fulfilPaidInvoice(inv);
    }
    return "fulfilled";
  } catch (err) {
    await recordDeliveryIssue("checkout_sync_failed", { workspaceId, props: { checkoutSessionId: sessionId } }, err);
    return "failed";
  }
}
