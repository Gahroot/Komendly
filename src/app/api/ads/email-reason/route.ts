// "Tell me why" link in the early fresh-ad email (fresh_m1). GET shows the answers as buttons (mail scanners open links,
// so a GET never records anything); POST records one AdsEvent `winback_reason`. Signed token (p: "reason"), no login.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyEmailToken } from "@/lib/ads/lifecycle/tokens";
import { WINBACK_REASONS, winbackReason } from "@/lib/ads/lifecycle/reasons";
import { escapeHtml } from "@/lib/email/layout";

function page(title: string, body: string, status = 200): NextResponse {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:ui-sans-serif,system-ui,sans-serif;color:#fff1d6;background:#0c0820"><div style="max-width:420px;width:100%;padding:32px 24px;text-align:center">${body}</div></body></html>`;
  return new NextResponse(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

function userIdFrom(request: NextRequest): string | null {
  const p = verifyEmailToken(request.nextUrl.searchParams.get("t") ?? "", process.env.LIFECYCLE_EMAIL_SECRET ?? "");
  return p?.p === "reason" ? p.u : null;
}

const BUTTON = "display:block;width:100%;box-sizing:border-box;margin:10px 0;padding:14px 16px;border:1px solid #fff1d6;border-radius:12px;background:transparent;color:#fff1d6;font-size:16px;cursor:pointer";

export async function GET(request: NextRequest) {
  if (!userIdFrom(request)) return page("Link not valid", "<h1>That link didn't work</h1><p>Just reply to the email and tell me what's holding you back.</p>", 400);
  const action = escapeHtml(request.nextUrl.pathname + request.nextUrl.search);
  const buttons = WINBACK_REASONS.map((r) => `<button type="submit" name="reason" value="${r.key}" style="${BUTTON}">${escapeHtml(r.label)}</button>`).join("");
  return page("What's holding you back?", `<h1 style="font-size:22px">What's holding you back?</h1><p>Pick the closest one. I read every answer.</p><form method="post" action="${action}">${buttons}</form>`);
}

export async function POST(request: NextRequest) {
  const userId = userIdFrom(request);
  if (!userId) return page("Link not valid", "<h1>That link didn't work</h1>", 400);
  const form = await request.formData().catch(() => null);
  const reason = winbackReason(form?.get("reason"));
  if (!reason) return page("Pick one", "<h1>Pick one of the answers</h1><p>Go back and tap the closest one.</p>", 400);
  const ws = await prisma.adsWorkspace.findFirst({ where: { ownerId: userId, parentWorkspaceId: null }, select: { id: true } });
  await prisma.adsEvent.create({ data: { name: "winback_reason", userId, workspaceId: ws?.id ?? null, props: { reason, via: "email", kind: "fresh_m1" } } });
  return page("Thanks", "<h1>Thank you</h1><p>That helps. If you want to add more, just reply to my email.</p>");
}
