import { NextResponse } from "next/server";
import { adsErrorResponse } from "@/lib/ads/workspace";
import { openReferenceLibraryBillingPortal } from "@/lib/reference-library/billing-checkout-server";

export async function POST() {
  try {
    return NextResponse.json(await openReferenceLibraryBillingPortal());
  } catch (err) {
    return adsErrorResponse(err);
  }
}
