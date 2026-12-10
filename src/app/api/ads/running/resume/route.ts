import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/ads/abuse";
import { resumeCampaign } from "@/lib/ads/running/server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

const Body = z.object({ campaignId: z.string().regex(/^\d+$/) });

/** Turn a paused campaign back on. This spends money again, so: a signed-in person only, a monthly limit with room left, the meta_activate flag. */
export async function POST(request: Request) {
  try {
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid", "Pick a campaign to turn on.");
    const a = await requireTeamAccess({ human: true });
    if (!(await rateLimit(`running_resume:${a.workspace.id}`, 10, 3600))) throw new AdsHttpError(429, "rate_limited", "Too many requests. Try again in a while.");
    await resumeCampaign({ userId: a.user.id, workspace: a.workspace, role: a.role }, parsed.data.campaignId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
