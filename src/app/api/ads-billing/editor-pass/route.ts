import { NextResponse } from "next/server";
import { editorPassForSale } from "@/lib/ads/billing-config";
import { adsErrorResponse, requireUser } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

/**
 * Is the one-time editor pass for sale (its Stripe price id is set)? Signed-in users only. Answers a bare yes/no so a client
 * component never needs the env; the checkout route enforces the same rule, so this is only about showing the button.
 */
export async function GET() {
  try {
    await requireUser();
    return NextResponse.json({ forSale: editorPassForSale() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
