import { NextResponse, type NextRequest } from "next/server";
import { requireDeskAccess } from "@/lib/owner-growth/desk-access";
import { adsErrorResponse } from "@/lib/ads/workspace";
import { recordOwnerOutcome } from "@/lib/owner-growth/server";

export const dynamic = "force-dynamic";

/** Owner-entered result: { outcome: "won" | "lost", value?: dollars }. Shown apart from provider-verified results. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const r = await recordOwnerOutcome(await requireDeskAccess(req), id, await req.json().catch(() => null));
    return NextResponse.json({ ok: true, outcome: r.outcome });
  } catch (e) {
    return adsErrorResponse(e);
  }
}
