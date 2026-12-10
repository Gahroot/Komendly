import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/ads/abuse";
import { setLeadStatus } from "@/lib/ads/running/leads-server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

const Body = z.object({ status: z.string().max(20) });

/** Change one lead's status: New, Called, Booked or Not interested. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success || id.length > 40) throw new AdsHttpError(400, "invalid", "Pick New, Called, Booked or Not interested.");
    const a = await requireTeamAccess({ human: true });
    if (!(await rateLimit(`running_lead_status:${a.workspace.id}`, 300, 3600))) throw new AdsHttpError(429, "rate_limited", "Too many changes. Try again in a while.");
    const status = await setLeadStatus({ userId: a.user.id, workspace: a.workspace, role: a.role }, id, parsed.data.status);
    return NextResponse.json({ ok: true, status });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
