// A live customer video: sends the browser to a short-lived storage link (so phones can seek and stream). Only for
// stories the founder (or the checks) approved and the customer agreed to show.
import { NextResponse } from "next/server";
import { liveVideoUrl } from "@/lib/ads/proof-loop-server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[a-z0-9]{10,40}$/i.test(id)) return new NextResponse(null, { status: 404 });
  const url = await liveVideoUrl(id).catch(() => null);
  if (!url) return new NextResponse(null, { status: 404 });
  return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "private, max-age=120" } });
}
