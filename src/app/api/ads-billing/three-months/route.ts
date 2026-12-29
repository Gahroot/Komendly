// Checkout for "the next 3 months for $397" (src/lib/ads/three-months.ts). Signed in, server-checked: only right after the $97.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { appUrl, getAdsStripe } from "@/lib/ads/billing-stripe";
import { trackAdsEvent } from "@/lib/ads/events";
import { oneTimeInvoiceCreation, oneTimePaymentIntentData, savedCardOptions } from "@/lib/ads/plan-checkout";
import { continueHref, nextPath, PREPAY_KIND, THREE_MONTHS_KEY, THREE_MONTHS_PATH, THREE_MONTHS_PRICE_CENTS, THREE_MONTHS_TERMS } from "@/lib/ads/three-months";
import { threeMonthsOpen } from "@/lib/ads/three-months-server";
import { adsErrorResponse, getHomeWorkspace, requireUser } from "@/lib/ads/workspace";
import { komendlyCheckoutText } from "@/lib/checkout-branding";

const Body = z.object({ next: z.string().max(600).optional(), sessionId: z.string().regex(/^cs_(test|live)_\w+$/).max(200).optional() });

export async function POST(request: NextRequest) {
  try {
    const user = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "invalid" }, { status: 400 });
    const stripe = getAdsStripe();
    if (!stripe) return NextResponse.json({ error: "Billing is not configured yet.", code: "billing_not_configured" }, { status: 503 });
    const ws = await getHomeWorkspace(user);
    const gone = () => NextResponse.json({ error: "This price isn't open anymore. Your plan is safe: nothing changed.", code: "offer_expired" }, { status: 410 });
    if (!(await threeMonthsOpen(ws))) return gone();
    const sub = await stripe.subscriptions.retrieve(ws.stripeSubscriptionId!);
    if (sub.status !== "active" || sub.cancel_at_period_end || sub.cancel_at) return gone();
    const next = nextPath(parsed.data.next);
    const metadata = { product: "ads", workspaceId: ws.id, kind: PREPAY_KIND, topup: THREE_MONTHS_KEY };
    const first = parsed.data.sessionId;
    const back = `${appUrl()}${THREE_MONTHS_PATH}?next=${encodeURIComponent(next)}${first ? `&first=${first}` : ""}`;
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer: ws.stripeCustomerId!,
      line_items: [{ price_data: { currency: "usd", unit_amount: THREE_MONTHS_PRICE_CENTS, product_data: { name: "Ozzy Ad Department, next 3 months" } }, quantity: 1 }],
      metadata,
      ...komendlyCheckoutText("pack"),
      custom_text: { submit: { message: THREE_MONTHS_TERMS } },
      payment_intent_data: oneTimePaymentIntentData(metadata),
      ...oneTimeInvoiceCreation(metadata),
      ...savedCardOptions(),
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      success_url: `${back}&added=1&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl()}${continueHref(next, first ?? null)}`,
    });
    await trackAdsEvent("checkout_started", { workspaceId: ws.id, userId: user.id, props: { kind: PREPAY_KIND, key: THREE_MONTHS_KEY, sessionId: session.id, placement: "after_first_month" } });
    return NextResponse.json({ url: session.url });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
