// Cancel-save: POST = switch my monthly Ad Department / Agency subscription to Starter instead of cancelling.
// Replay guard (CLAUDE.md): this moves no credits and creates no CreditPurchase. It only swaps the Stripe price, which
// is safe to retry: (1) an atomic rateLimit claim per workspace, (2) the swap is refused unless the live item still
// carries the CURRENT plan's monthly price (a second call sees Starter and stops), (3) a Stripe idempotency key per
// subscription+price. The webhook (onSubscriptionChanged) maps the new price to adsPlan too; we set the same value now.
import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { getAdsStripe } from "@/lib/ads/billing-stripe";
import { getPlan, priceIdFor } from "@/lib/ads/billing-config";
import { CANCEL_SAVE_EVENT, CANCEL_SAVE_TARGET, cancelSaveOffer } from "@/lib/ads/cancel-save";
import { getCookieUser } from "@/lib/auth";
import { currentAgent } from "@/lib/agent-keys/context";
import { prisma } from "@/lib/prisma";
import { adsErrorResponse, getHomeWorkspace } from "@/lib/ads/workspace";
import { refuseIfShopifyBilled } from "@/lib/shopify/billing-mode";

export async function POST() {
  try {
    // A plan change is the owner's call: API keys and connected assistants are refused (policy.ts is left as published).
    const user = currentAgent() ? null : await getCookieUser();
    if (!user) return NextResponse.json({ error: "Only you can change your plan. Sign in on komendly.com to do this.", code: "api_key_refused" }, { status: 403 });
    const shopifyBilled = await refuseIfShopifyBilled({ userId: user.id });
    if (shopifyBilled) return shopifyBilled;
    const stripe = getAdsStripe();
    if (!stripe) return NextResponse.json({ error: "Billing is not configured yet.", code: "billing_not_configured" }, { status: 503 });
    const ws = await getHomeWorkspace(user);
    const current = getPlan(ws.adsPlan);
    const target = getPlan(CANCEL_SAVE_TARGET);
    const targetPrice = target ? priceIdFor(target) : null;
    const currentPrice = current ? priceIdFor(current) : null;
    if (!ws.stripeSubscriptionId || !current || !target || !targetPrice || !currentPrice) return NextResponse.json({ error: "This plan can't be switched here. Use Manage subscription.", code: "not_eligible" }, { status: 409 });
    if (!(await rateLimit(`cancel_save_downgrade:${ws.id}`, 3, 3600))) return NextResponse.json({ error: "Please wait a moment and try again.", code: "rate_limited" }, { status: 429 });
    const sub = await stripe.subscriptions.retrieve(ws.stripeSubscriptionId);
    const item = sub.items.data[0];
    const interval = item?.price.id === currentPrice ? "month" : null;
    if (!item || !cancelSaveOffer({ adsPlan: ws.adsPlan, subscriptionStatus: sub.status, stripeSubscriptionId: sub.id }, interval)) {
      return NextResponse.json({ error: "This plan can't be switched here. Use Manage subscription.", code: "not_eligible" }, { status: 409 });
    }
    // No proration: they already paid this month for the bigger plan; Starter's price starts at the next renewal invoice.
    await stripe.subscriptions.update(
      sub.id,
      { items: [{ id: item.id, price: targetPrice }], proration_behavior: "none", cancel_at_period_end: false, cancel_at: null },
      { idempotencyKey: `cancel_save:${sub.id}:${currentPrice}:${targetPrice}:${item.current_period_end ?? 0}` },
    );
    await prisma.adsWorkspace.update({ where: { id: ws.id }, data: { adsPlan: target.key } });
    await prisma.adsEvent.create({ data: { name: CANCEL_SAVE_EVENT, workspaceId: ws.id, userId: user.id, props: { from: current.key, to: target.key, subscriptionId: sub.id } } });
    return NextResponse.json({ ok: true, plan: target.key });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
