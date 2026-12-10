import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/ads/abuse";
import { pauseCampaigns } from "@/lib/ads/running/server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

const Body = z.union([z.object({ campaignId: z.string().regex(/^\d+$/) }), z.object({ all: z.literal(true) })]);

/** Pause one campaign ({ campaignId }) or all of them ({ all: true }). Pausing is safe from anywhere; it only ever stops spend. */
export async function POST(request: Request) {
  try {
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid", "Pick a campaign to pause.");
    const a = await requireTeamAccess();
    if (!(await rateLimit(`running_pause:${a.workspace.id}`, 30, 3600))) throw new AdsHttpError(429, "rate_limited", "Too many requests. Try again in a while.");
    const body = parsed.data;
    const r = await pauseCampaigns({ userId: a.user.id, workspace: a.workspace, role: a.role }, "all" in body ? "all" : [body.campaignId]);
    return NextResponse.json({ ok: r.failed.length === 0, ...r });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
