import { NextRequest, NextResponse } from "next/server";
import { checkPreSignup, rateLimit } from "@/lib/ads/abuse";
import { trackAdsEvent } from "@/lib/ads/events";
import { fingerprintFrom } from "@/lib/ads/run";
import { trialDomainFor } from "@/lib/ads/trial-domain";

/**
 * Public, pre-sign-up: would a new account get the free ad pack for this website? Returns { used, domain, reason }.
 * `used` = the website already had its pack (older clients read only this); `reason` also covers this device and
 * network (ip_used is soft: a verified email can still unlock it). Rate-limited per IP; fails open.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { url?: unknown };
  const domain = typeof body.url === "string" ? trialDomainFor(body.url) : null;
  if (!domain || typeof body.url !== "string") return NextResponse.json({ used: false, domain: null, reason: null });
  try {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
    if (!(await rateLimit(`trial_check:${ip}`, 30, 3600))) return NextResponse.json({ used: false, domain, reason: null });
    const reason = await checkPreSignup(body.url, fingerprintFrom(request));
    if (reason === "domain_used") await trackAdsEvent("trial_domain_blocked", { props: { stage: "pre_signup" } }).catch(() => undefined);
    return NextResponse.json({ used: reason === "domain_used", domain, reason });
  } catch {
    return NextResponse.json({ used: false, domain, reason: null });
  }
}
