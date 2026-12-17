import { NextResponse, type NextRequest } from "next/server";
import { requireDeskAccess } from "@/lib/owner-growth/desk-access";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";
import { loadOrganicView, organicItemAction } from "@/lib/growth/organic/customer-server";

export const dynamic = "force-dynamic";

/** { action: "approve" | "edit" (captions) | "skip" }. Skip only stops a post, so any member (also an agent) may skip; approve/edit are human-only. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const body = (await req.json().catch(() => null)) as { action?: unknown; captions?: unknown } | null;
    if (!body || typeof body.action !== "string") throw new AdsHttpError(400, "bad_request", "Missing action.");
    const a = await requireDeskAccess(req, { human: body.action !== "skip" });
    await organicItemAction(a, (await ctx.params).id, body);
    return NextResponse.json(await loadOrganicView(a), { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    return adsErrorResponse(e);
  }
}
