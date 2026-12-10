import { NextResponse } from "next/server";
import { loadFreeAuditReport } from "@/lib/growth/free-audit-server";

export const dynamic = "force-dynamic";

/** The report as JSON (poll until status is "ready"). The token is the secret: only the requester has it. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const report = await loadFreeAuditReport(token).catch(() => null);
  return report ? NextResponse.json(report, { headers: { "cache-control": "no-store" } }) : NextResponse.json({ error: "not_found" }, { status: 404 });
}
