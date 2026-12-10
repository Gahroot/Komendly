import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/ads/abuse";
import { decideApproval } from "@/lib/ads/running/approvals-server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

const Body = z.object({ decision: z.enum(["approved", "declined"]) });

/** "OK, do it" ({decision:"approved"}: pauses that ad on Facebook) or "Not now" ({decision:"declined"}: nothing changes). A signed-in person only. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success || !/^[0-9a-f-]{36}$/i.test(id)) throw new AdsHttpError(400, "invalid", "Choose OK, do it or Not now.");
    const a = await requireTeamAccess({ human: true });
    if (!(await rateLimit(`running_approve:${a.workspace.id}`, 60, 3600))) throw new AdsHttpError(429, "rate_limited", "Too many requests. Try again in a while.");
    const r = await decideApproval({ userId: a.user.id, workspace: a.workspace, role: a.role }, id, parsed.data.decision);
    return NextResponse.json({ ok: true, ...r });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
