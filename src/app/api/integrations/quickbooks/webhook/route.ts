import { after, NextRequest, NextResponse } from "next/server";
import { ingestQboChanges } from "@/lib/owner-growth/providers-server";
import { parseQboWebhook, qboEnv, verifyIntuitSignature } from "@/lib/owner-growth/providers/quickbooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * QuickBooks Online webhook (Payment / Invoice / Estimate / RefundReceipt). Verified with intuit-signature =
 * base64(HMAC-SHA256(INTUIT_WEBHOOK_VERIFIER_TOKEN, raw body)). Intuit wants a 200 within 3 s, so the work runs in after();
 * a failure there is caught up by the hourly CDC poll (/api/cron/owner-growth).
 */
export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (raw.length > 1_000_000) return NextResponse.json({ error: "too_large" }, { status: 413 });
  const env = qboEnv();
  if (!env?.verifierToken) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  if (!verifyIntuitSignature(raw, request.headers.get("intuit-signature"), env.verifierToken)) return NextResponse.json({ error: "bad_signature" }, { status: 401 });
  const changes = parseQboWebhook(raw);
  if (changes.length) {
    after(async () => {
      try {
        const r = await ingestQboChanges(changes);
        console.log("[quickbooks] webhook", JSON.stringify(r));
      } catch (e) {
        console.error("[quickbooks] webhook ingest failed", e);
      }
    });
  }
  return NextResponse.json({ ok: true, changes: changes.length });
}
