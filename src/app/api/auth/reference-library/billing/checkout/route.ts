import { NextRequest, NextResponse } from "next/server";
import { adsErrorResponse } from "@/lib/ads/workspace";
import { startReferenceLibraryCheckout, syncReferenceLibraryCheckoutReturn } from "@/lib/reference-library/billing-checkout-server";

export async function POST() {
  try {
    return NextResponse.json(await startReferenceLibraryCheckout());
  } catch (err) {
    return adsErrorResponse(err);
  }
}

export async function GET(request: NextRequest) {
  try {
    return NextResponse.json(await syncReferenceLibraryCheckoutReturn(request.nextUrl.searchParams.get("session_id")));
  } catch (err) {
    return adsErrorResponse(err);
  }
}
