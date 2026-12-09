import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createSession, createUser, getUserByEmail, setSessionCookie } from "@/lib/auth";
import { rateLimit } from "@/lib/ads/abuse";
import { fingerprintFrom } from "@/lib/ads/run";
import { trackAdsEvent } from "@/lib/ads/events";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { giftByToken } from "@/lib/ads/gifts";
import { startHref } from "@/lib/ads/url-submit";
import { FIRST_TOUCH_COOKIE, parseFirstTouch } from "@/lib/analytics/first-touch";
import { prisma } from "@/lib/prisma";
import { KLY_COOKIE } from "@/lib/kly/claim";
import { linkKlyLeadAtSignup } from "@/lib/kly/attribution";
import { claimOutboundGift } from "@/lib/kly/gift-claim";
import { LANDING_ONE_TAP } from "@/lib/kly/landing-experiment";
import { outboundLanding } from "@/lib/kly/landing-server";

const PER_HOUR_PER_IP = 5;

/**
 * Kly gift-page experiment, arm "one-tap" (docs/exec/experiments/kly-one-tap-claim.md): the owner taps one button and
 * gets a free Komendly account on the inbox we emailed, with no form and no password. Only when the claim link from
 * that email set kmd_kly for this lead (same proof the normal sign-up uses to skip email verification). Anything else
 * falls back to the normal sign-up (control path). POST only (a form button), so link scanners never create accounts.
 */
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const token = String(form?.get("token") ?? "");
  const gift = /^[A-Za-z0-9_-]{8,64}$/.test(token) ? await giftByToken(token).catch(() => null) : null;
  if (!gift) return NextResponse.redirect(new URL("/free-ads?utm_source=outbound&utm_medium=email", request.url), 303);
  const start = (signedIn: boolean) => startHref(gift.recipientUrl, "auto", signedIn);
  const fallback = () => NextResponse.redirect(new URL(start(false), request.url), 303);
  const landing = await outboundLanding(token).catch(() => null);
  if (!landing || landing.variant !== LANDING_ONE_TAP || request.cookies.get(KLY_COOKIE)?.value !== landing.claimToken) return fallback();
  if (await getUserByEmail(landing.email)) return NextResponse.redirect(new URL(`/ads/login?next=${encodeURIComponent(start(true))}`, request.url), 303);
  const ip = fingerprintFrom(request).ip ?? "unknown";
  if (!(await rateLimit(`ads-signup:${ip}`, PER_HOUR_PER_IP, 3600))) return fallback();
  try {
    // Random password: they come back with "Forgot password" (a link to the same inbox) or stay signed in (30-day session).
    const user = await createUser({ name: null, email: landing.email, password: randomBytes(24).toString("base64url") });
    const workspace = await getOrCreateWorkspace(user);
    const klyLead = await linkKlyLeadAtSignup(landing.claimToken, { userId: user.id, workspaceId: workspace.id });
    if (klyLead) await claimOutboundGift(workspace.id, user.id, "signed_up");
    // The claim link was opened from this exact inbox: already proven (same rule as /api/ads/auth/signup sameInbox).
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    const firstTouch = parseFirstTouch(request.cookies.get(FIRST_TOUCH_COOKIE)?.value);
    await trackAdsEvent("signed_up", { workspaceId: workspace.id, userId: user.id, props: { firstTouch, klyLead: klyLead ?? landing.leadId, via: "kly_one_tap", landing: LANDING_ONE_TAP } });
    await setSessionCookie(await createSession(user.id));
    return NextResponse.redirect(new URL(start(true), request.url), 303);
  } catch (error) {
    console.error("[kly] one-tap claim failed", error);
    return fallback();
  }
}
