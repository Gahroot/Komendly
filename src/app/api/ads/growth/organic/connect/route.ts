import { NextResponse } from "next/server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { adsErrorResponse } from "@/lib/ads/workspace";
import { startOrganicConnect } from "@/lib/growth/organic/customer-server";

export const dynamic = "force-dynamic";

/** Starts the Facebook sign-in for ORGANIC permissions only (separate from the paid-ads connect). Human only. */
export async function GET() {
  try {
    const a = await requireTeamAccess({ human: true });
    return NextResponse.redirect(await startOrganicConnect(a));
  } catch (e) {
    return adsErrorResponse(e);
  }
}
