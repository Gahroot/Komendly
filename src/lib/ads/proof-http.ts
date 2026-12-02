// Small shared bits for the proof routes: the plain night-sky page the email links open (same look as email-reason),
// and "who is this" from the HttpOnly cookie the check-in tap sets. Web only.
import { NextResponse, type NextRequest } from "next/server";
import { verifyEmailToken } from "@/lib/ads/lifecycle/tokens";
import { PROOF_COOKIE } from "@/lib/ads/proof-loop";
import { escapeHtml } from "@/lib/email/layout";

export function proofHtml(title: string, body: string, status = 200): NextResponse {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:ui-sans-serif,system-ui,sans-serif;color:#fff1d6;background:#0c0820"><div style="max-width:420px;width:100%;padding:32px 24px;text-align:center">${body}</div></body></html>`;
  return new NextResponse(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export const PROOF_BUTTON = "display:block;width:100%;box-sizing:border-box;margin:10px 0;padding:14px 16px;border:1px solid #fff1d6;border-radius:12px;background:transparent;color:#fff1d6;font-size:16px;cursor:pointer";
export const PROOF_BUTTON_GOLD = "display:block;width:100%;box-sizing:border-box;margin:10px 0;padding:14px 16px;border:0;border-radius:12px;background:#ffd04a;color:#1a1033;font-size:16px;font-weight:600;cursor:pointer";

function secret(): string {
  return process.env.LIFECYCLE_EMAIL_SECRET ?? "";
}

/** The person behind the signed check-in link in the address (`t`). */
export function userIdFromLink(request: NextRequest): string | null {
  const p = verifyEmailToken(request.nextUrl.searchParams.get("t") ?? "", secret());
  return p?.p === "proof" ? p.u : null;
}

/** The person behind the cookie set when they tapped an answer (the link's own token, kept out of page addresses). */
export function userIdFromCookie(request: NextRequest): string | null {
  const p = verifyEmailToken(request.cookies.get(PROOF_COOKIE)?.value ?? "", secret());
  return p?.p === "proof" ? p.u : null;
}

/** The submission behind a founder approve/reject link. */
export function submissionIdFromLink(request: NextRequest): string | null {
  const p = verifyEmailToken(request.nextUrl.searchParams.get("t") ?? "", secret());
  return p?.p === "proofok" ? p.s : null;
}
