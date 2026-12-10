import { NextResponse } from "next/server";
import { loadFeed } from "@/lib/ads/running/feed-server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

/** The activity feed and the alerts choice. Signed-in people only. */
export async function GET() {
  try {
    const a = await requireTeamAccess({ human: true });
    return NextResponse.json(await loadFeed({ userId: a.user.id, workspace: a.workspace, role: a.role }), { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
