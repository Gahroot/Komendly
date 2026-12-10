import { NextResponse } from "next/server";
import { loadRunningView } from "@/lib/ads/running/server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

/** The Running ads page data: campaigns, this month's numbers, the monthly limit. Signed-in people only (no API keys). */
export async function GET() {
  try {
    const a = await requireTeamAccess({ human: true });
    return NextResponse.json(await loadRunningView(a.workspace), { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
