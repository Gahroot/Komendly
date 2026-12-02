import { NextRequest, NextResponse } from "next/server";
import { getAdsStripe } from "@/lib/ads/billing-stripe";
import { adsErrorResponse, getOrCreateWorkspace, requireUser } from "@/lib/ads/workspace";

const SESSION_ID = /^cs_(test|live)_\w+$/;
const INVOICE_ID = /^in_\w+$/;

const idOf = (v: unknown): string | null => (typeof v === "string" ? v : v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string" ? (v as { id: string }).id : null);

/**
 * "Receipt" link on the billing page: sends the owner to Stripe's own receipt for one of THEIR payments.
 * ?session=cs_... (a paid Checkout: its invoice if it made one, else the card receipt) or ?invoice=in_... (a renewal).
 * Only this workspace's own Stripe objects; anything else is a plain 404.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireUser();
    const stripe = getAdsStripe();
    if (!stripe) return NextResponse.json({ error: "Billing is not configured yet.", code: "billing_not_configured" }, { status: 503 });
    const ws = await getOrCreateWorkspace(user);
    const sessionId = request.nextUrl.searchParams.get("session") ?? "";
    const invoiceId = request.nextUrl.searchParams.get("invoice") ?? "";
    let url: string | null | undefined;
    if (SESSION_ID.test(sessionId)) {
      const s = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["invoice", "payment_intent.latest_charge"] });
      if (s.metadata?.product !== "ads" || s.metadata?.workspaceId !== ws.id) return NextResponse.json({ error: "Not found", code: "not_found" }, { status: 404 });
      const invoice = s.invoice && typeof s.invoice === "object" ? s.invoice : null;
      const pi = s.payment_intent && typeof s.payment_intent === "object" ? s.payment_intent : null;
      const charge = pi?.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
      url = invoice?.hosted_invoice_url ?? charge?.receipt_url;
    } else if (INVOICE_ID.test(invoiceId)) {
      const inv = await stripe.invoices.retrieve(invoiceId);
      if (!ws.stripeCustomerId || idOf(inv.customer) !== ws.stripeCustomerId) return NextResponse.json({ error: "Not found", code: "not_found" }, { status: 404 });
      url = inv.hosted_invoice_url;
    } else {
      return NextResponse.json({ error: "Not found", code: "not_found" }, { status: 404 });
    }
    if (!url) return NextResponse.json({ error: "Stripe has no receipt for this payment. Write to us and we'll send one.", code: "no_receipt" }, { status: 404 });
    return NextResponse.redirect(url, 302);
  } catch (error) {
    return adsErrorResponse(error);
  }
}
