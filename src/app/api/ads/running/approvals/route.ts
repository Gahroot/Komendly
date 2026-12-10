import { NextResponse } from "next/server";
import { loadApprovals } from "@/lib/ads/running/approvals-server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

/** What is waiting for the owner's OK ("Needs your OK"). Signed-in people only. */
export async function GET() {
  try {
    const a = await requireTeamAccess({ human: true });
    return NextResponse.json(await loadApprovals(a.workspace, a.role), { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
