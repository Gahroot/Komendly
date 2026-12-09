import { NextRequest, NextResponse } from "next/server";
import { ingestCalcomWebhook } from "@/lib/owner-growth/providers-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Cal.com webhook, one URL per workspace: https://www.komendly.com/api/integrations/calcom/webhook/<workspaceId>.
 * The body must carry X-Cal-Signature-256 = hex(HMAC-SHA256(that workspace's generated secret, raw body)).
 * Bookings (created / rescheduled / cancelled / rejected), MEETING_ENDED and no-shows move the inquiry with the
 * attendee's email (or create one, source "calcom").
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await ctx.params;
  if (!/^[a-z0-9]{10,40}$/i.test(workspaceId)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const raw = await request.text();
  if (raw.length > 512_000) return NextResponse.json({ error: "too_large" }, { status: 413 });
  try {
    const r = await ingestCalcomWebhook(workspaceId, raw, request.headers.get("x-cal-signature-256"));
    return NextResponse.json({ ok: r.status === 200, result: r.result }, { status: r.status });
  } catch (e) {
    console.error("[calcom] webhook failed", workspaceId, e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
