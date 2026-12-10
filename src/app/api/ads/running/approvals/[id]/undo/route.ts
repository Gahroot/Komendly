import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { undoApproval } from "@/lib/ads/running/approvals-server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

/** Takes an OK back: turns that ad on again. This spends money again, so it needs the owner, the monthly limit and the meta_activate flag. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AdsHttpError(400, "invalid", "We can't find that one.");
    const a = await requireTeamAccess({ human: true });
    if (!(await rateLimit(`running_resume:${a.workspace.id}`, 10, 3600))) throw new AdsHttpError(429, "rate_limited", "Too many requests. Try again in a while.");
    await undoApproval({ userId: a.user.id, workspace: a.workspace, role: a.role }, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
