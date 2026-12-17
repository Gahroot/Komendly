import { NextResponse, type NextRequest } from "next/server";
import { requireDeskAccess } from "@/lib/owner-growth/desk-access";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";
import { pendingAuthRequests, resolveAuthRequests } from "@/lib/growth-workspace/decisions-server";

export const dynamic = "force-dynamic";

/**
 * { action: "dismiss" }: the owner turns down an assistant's authorization request. Approving is not done here: the owner
 * grants spend or policy through the normal signed-in authorization on /ads/team, which resolves the request.
 * Human only (cookie session): an API key or connected assistant is refused by requireTeamAccess({ human: true }).
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as { action?: unknown } | null;
    if (body?.action !== "dismiss") throw new AdsHttpError(400, "invalid", "Send action dismiss.");
    const access = await requireDeskAccess(req, { human: true });
    if (access.role !== "owner" && access.role !== "admin") throw new AdsHttpError(403, "owner_only", "Only the account owner can answer this request.");
    if (!(await pendingAuthRequests(access.workspace.id)).some((r) => r.id === id)) throw new AdsHttpError(404, "not_found", "Not found.");
    await resolveAuthRequests(access.workspace.id, access.user.id, "dismissed", { id });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return adsErrorResponse(e);
  }
}
