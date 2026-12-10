import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { isSalesRange } from "@/lib/ads/running/sales";
import { loadSales } from "@/lib/ads/running/sales-server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

/** What Facebook counted for the owner's ads over today / yesterday / 7d / month. Reads Meta live, so it is rate limited. */
export async function GET(request: Request) {
  try {
    const range = new URL(request.url).searchParams.get("range") ?? "7d";
    if (!isSalesRange(range)) throw new AdsHttpError(400, "invalid", "Pick Today, Yesterday, Last 7 days or This month.");
    const a = await requireTeamAccess({ human: true });
    if (!(await rateLimit(`running_sales:${a.workspace.id}`, 120, 3600))) throw new AdsHttpError(429, "rate_limited", "Too many requests. Try again in a while.");
    return NextResponse.json(await loadSales(a.workspace, range), { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
