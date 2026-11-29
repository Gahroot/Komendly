import { NextResponse } from "next/server";
import { teardownByToken } from "@/lib/growth/ad-teardown-server";

export const dynamic = "force-dynamic";
// The first read after the scan waits for the AI gateway (up to 40 s).
export const maxDuration = 60;

/** Poll one teardown by its unguessable token. Private: only the visitor holding the token sees it; never stored as a page. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const s = await teardownByToken((await params).token);
  if (!s) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(s, { headers: { "Cache-Control": "private, no-store" } });
}
