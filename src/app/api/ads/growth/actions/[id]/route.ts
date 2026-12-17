import { NextResponse, type NextRequest } from "next/server";
import { requireDeskAccess } from "@/lib/owner-growth/desk-access";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";
import { approveAttempt, rejectAttempt } from "@/lib/owner-growth/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** { decision: "approve", subject?, text? } (approve = send this exact text) | { decision: "reject", suppress? } */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as { decision?: unknown; subject?: unknown; text?: unknown; suppress?: unknown } | null;
    if (body?.decision === "approve") {
      const access = await requireDeskAccess(req, { human: true });
      const r = await approveAttempt(access, id, { subject: body.subject, text: body.text }, req.nextUrl.origin);
      return NextResponse.json({ ok: true, state: r?.state ?? null, mode: r?.mode ?? null });
    }
    if (body?.decision === "reject") {
      const r = await rejectAttempt(await requireDeskAccess(req), id, { suppress: body.suppress === true });
      return NextResponse.json({ ok: true, state: r.state });
    }
    throw new AdsHttpError(400, "invalid", "Send decision approve or reject.");
  } catch (e) {
    return adsErrorResponse(e);
  }
}
