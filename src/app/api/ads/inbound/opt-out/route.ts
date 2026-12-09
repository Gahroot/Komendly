// Opt-out link in every owner-growth reply (public; the HMAC token in ?t= is the auth).
// GET shows a confirm button (link scanners must not opt people out); POST opts out, incl. RFC 8058 one-click
// (List-Unsubscribe-Post) from mail apps.
import { NextResponse, type NextRequest } from "next/server";
import { optOutByToken } from "@/lib/owner-growth/server";

export const dynamic = "force-dynamic";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const page = (title: string, body: string, status = 200) => new NextResponse(
  `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head><body style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:520px;margin:15vh auto;padding:0 24px;color:#1a1530"><h1 style="font-size:22px">${esc(title)}</h1>${body}</body></html>`,
  { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
);

export async function GET(req: NextRequest) {
  const t = req.nextUrl.searchParams.get("t") ?? "";
  if (!t) return page("This link isn't complete", "<p>Please use the full link from the email.</p>", 400);
  return page("Stop these emails?", `<p style="font-size:16px;line-height:1.6">We'll stop emailing you about your inquiry.</p><form method="POST" action="?t=${esc(encodeURIComponent(t))}"><button type="submit" style="font-size:16px;padding:12px 18px;border-radius:8px;border:0;background:#6038c5;color:#fff;cursor:pointer">Stop emails</button></form>`);
}

export async function POST(req: NextRequest) {
  const t = req.nextUrl.searchParams.get("t") ?? "";
  const ok = t ? await optOutByToken(t).catch((e) => { console.error("[owner-growth] opt-out failed", e); return false; }) : false;
  if (!ok) return page("This link isn't valid", "<p>It may be incomplete. Reply to the email and ask us to stop, and we will.</p>", 400);
  return page("Done", `<p style="font-size:16px;line-height:1.6">You won't get more emails from us about this. You can close this page.</p>`);
}
