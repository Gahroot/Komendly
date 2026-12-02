// "How did your ads do?" one-tap answers (proof_checkin_d7/_d14 emails). Signed link, no login. GET only shows the four
// buttons (mail scanners open links, so a GET never records anything); POST records the answer, keeps the link's token
// in an HttpOnly cookie (never in a page address Meta Pixel / GA could read) and sends them on.
import { NextRequest, NextResponse } from "next/server";
import { recordProofAnswer, proofPerson } from "@/lib/ads/proof-loop-server";
import { opensForm, PROOF_ANSWERS, PROOF_COOKIE, PROOF_COOKIE_SECONDS, proofAnswer } from "@/lib/ads/proof-loop";
import { proofHtml, PROOF_BUTTON, userIdFromLink } from "@/lib/ads/proof-http";
import { escapeHtml } from "@/lib/email/layout";

export const dynamic = "force-dynamic";

const DEAD = "<h1>That link didn't work</h1><p>Just reply to my email and tell me how your ads did.</p>";

export async function GET(request: NextRequest) {
  if (!userIdFromLink(request)) return proofHtml("Link not valid", DEAD, 400);
  const action = escapeHtml(request.nextUrl.pathname + request.nextUrl.search);
  const buttons = PROOF_ANSWERS.map((a) => `<button type="submit" name="answer" value="${a.key}" style="${PROOF_BUTTON}">${escapeHtml(a.label)}</button>`).join("");
  return proofHtml("How did your ads do?", `<h1 style="font-size:22px">How did your ads do?</h1><p>Tap the one that fits. I read every answer.</p><form method="post" action="${action}">${buttons}</form>`);
}

export async function POST(request: NextRequest) {
  const userId = userIdFromLink(request);
  if (!userId) return proofHtml("Link not valid", DEAD, 400);
  const form = await request.formData().catch(() => null);
  const answer = proofAnswer(form?.get("answer"));
  if (!answer) return proofHtml("Pick one", "<h1>Pick one of the answers</h1><p>Go back and tap the closest one.</p>", 400);
  if (!(await proofPerson(userId))) return proofHtml("Link not valid", DEAD, 400);
  await recordProofAnswer(userId, answer);
  const res = NextResponse.redirect(new URL(`/ads/share?a=${answer}`, request.url), 303);
  if (opensForm(answer) || answer === "early" || answer === "not_posted") {
    res.cookies.set(PROOF_COOKIE, request.nextUrl.searchParams.get("t") ?? "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: PROOF_COOKIE_SECONDS });
  }
  return res;
}
