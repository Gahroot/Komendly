import { NextResponse } from "next/server";
import { loadLeads } from "@/lib/ads/running/leads-server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

/** The lead inbox (names, phones and emails of people who filled in the owner's form): signed-in people only, never an API key. */
export async function GET() {
  try {
    const a = await requireTeamAccess({ human: true });
    return NextResponse.json(await loadLeads(a.workspace.id), { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
