import { NextRequest, NextResponse } from "next/server";
import { auditByToken } from "@/lib/growth/meta-ads-audit-server";

export const dynamic = "force-dynamic";

/** Poll one audit by its unguessable token (?trade=<benchmark slug> picks the comparison). Private, no-store. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const trade = request.nextUrl.searchParams.get("trade")?.slice(0, 60) || null;
  const s = await auditByToken((await params).token, trade);
  if (!s) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(s, { headers: { "Cache-Control": "private, no-store" } });
}
