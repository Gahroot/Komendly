import { NextResponse } from "next/server";
import { requireDeskAccess } from "@/lib/owner-growth/desk-access";
import { adsErrorResponse } from "@/lib/ads/workspace";
import { startOrganicConnect } from "@/lib/growth/organic/customer-server";

export const dynamic = "force-dynamic";

/** Starts the Facebook sign-in for ORGANIC permissions only (separate from the paid-ads connect). Human only. */
export async function GET(req: Request) {
  try {
    const a = await requireDeskAccess(req, { human: true });
    return NextResponse.redirect(await startOrganicConnect(a));
  } catch (e) {
    return adsErrorResponse(e);
  }
}
