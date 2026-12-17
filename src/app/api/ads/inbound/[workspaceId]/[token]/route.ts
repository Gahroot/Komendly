// Public per-workspace inbound inquiry endpoint (owner growth service). Auth = the HMAC token in the URL.
// Accepts JSON, form-encoded or multipart (site forms, Zapier-style webhooks, email-forward parsers). Responds fast;
// drafting + the policy gate run after the response. Contract: docs/product/owner-growth-service.md
import { after, NextResponse, type NextRequest } from "next/server";
import { AdsHttpError } from "@/lib/ads/workspace";
import { ingestInbound, processOpportunity } from "@/lib/owner-growth/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const MAX_BYTES = 64 * 1024;

async function readBody(req: NextRequest): Promise<{ body: unknown; html: boolean }> {
  const type = req.headers.get("content-type") ?? "";
  const raw = await req.text();
  if (raw.length > MAX_BYTES) throw new AdsHttpError(413, "too_large", "Payload too large.");
  if (type.includes("application/json")) {
    try { return { body: JSON.parse(raw), html: false }; } catch { throw new AdsHttpError(400, "bad_json", "Body isn't valid JSON."); }
  }
  if (type.includes("application/x-www-form-urlencoded")) {
    return { body: Object.fromEntries(new URLSearchParams(raw)), html: (req.headers.get("accept") ?? "").includes("text/html") };
  }
  if (type.includes("multipart/form-data")) {
    const fd = await new Request(req.url, { method: "POST", headers: { "content-type": type }, body: raw }).formData();
    const body: Record<string, string> = {};
    fd.forEach((v, k) => { if (typeof v === "string" && !(k in body)) body[k] = v; });
    return { body, html: (req.headers.get("accept") ?? "").includes("text/html") };
  }
  throw new AdsHttpError(415, "unsupported", "Send JSON or form data.");
}

const thanks = () => new NextResponse(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Thanks</title></head><body style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:520px;margin:15vh auto;padding:0 24px;color:#1a1530"><h1 style="font-size:22px">Thanks, we got your message</h1><p style="font-size:16px;line-height:1.6">We'll get back to you soon. You can close this page.</p></body></html>`, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(req: NextRequest, ctx: { params: Promise<{ workspaceId: string; token: string }> }) {
  const { workspaceId, token } = await ctx.params;
  try {
    const { body, html } = await readBody(req);
    const r = await ingestInbound(workspaceId, token, body, Date.now(), req.headers.get("x-komendly-site-signature") ?? undefined);
    // Replays (same id / same content) re-run processing, which is idempotent and finishes a crashed earlier run.
    after(() => processOpportunity(r.opportunityId, { origin: req.nextUrl.origin }).then(() => undefined).catch((e) => console.error("[owner-growth] process failed", e)));
    if (html) return thanks();
    // Always 200: Elementor's webhook treats anything else (even 202) as a failed submission.
    return NextResponse.json({ ok: true, status: r.status, opportunityId: r.opportunityId, mode: r.mode }, { status: 200, headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof AdsHttpError) return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status });
    console.error("[owner-growth] inbound failed", e);
    return NextResponse.json({ ok: false, error: "Something went wrong.", code: "internal" }, { status: 500 });
  }
}
