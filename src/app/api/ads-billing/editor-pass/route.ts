import { NextResponse } from "next/server";
import { editorPassForSale } from "@/lib/ads/billing-config";
import { adsErrorResponse, requireUser } from "@/lib/ads/workspace";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";

export const dynamic = "force-dynamic";

/**
 * Is the one-time editor pass for sale (its Stripe price id is set)? Signed-in users only. Answers a bare yes/no so a client
 * component never needs the env; the checkout route enforces the same rule, so this is only about showing the button.
 */
export async function GET() {
  try {
    const user = await requireUser();
    // Never for a Shopify-billed store (no Stripe purchase for it).
    if (await shopifyBillingFor({ userId: user.id })) return NextResponse.json({ forSale: false }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ forSale: editorPassForSale() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
