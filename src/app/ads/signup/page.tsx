import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { ADS_HOME, adsSafeNext } from "@/lib/ads/auth-flow";
import { AuthShell } from "@/components/hub/auth-shell";
import { OzzyAuth } from "@/components/hub/ozzy-auth";
import { REFERRAL_COOKIE, REFERRED_TRIAL_STATIC, lookupReferralCode } from "@/lib/ads/referrals";
import { KLY_COOKIE, isKlyClaimToken } from "@/lib/kly/claim";
import { cleanBusinessName } from "@/lib/ads/outbound/copy";
import { prisma } from "@/lib/prisma";
import { OZZY_CHECK_COOKIE } from "@/lib/ads/ozzy-check";
import { checkLeadEmail } from "@/lib/ads/ozzy-check-server";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";

// `absolute`: the root template would add " | Komendly".
export const metadata = { title: { absolute: "Create your free account" }, robots: { index: false, follow: true } };

export default async function AdsSignupPage({ searchParams }: { searchParams: Promise<{ next?: string; ref?: string }> }) {
  // Cached landing pages (e.g. /free-ads) can't know the session, so they send everyone here; skip signup if signed in.
  const { next, ref } = await searchParams;
  // Signed in already: no form, straight to where they were going (same-site paths only) or the Ad Packs home.
  if (await getCurrentUser()) redirect(adsSafeNext(next, ADS_HOME));
  // Referred visitors (kmd_ref from /r/<code>, or ?ref=) see the 20-ad referral offer.
  const jar = await cookies();
  const code = jar.get(REFERRAL_COOKIE)?.value ?? ref?.toLowerCase();
  const klyToken = jar.get(KLY_COOKIE)?.value;
  const checkId = jar.get(OZZY_CHECK_COOKIE)?.value;
  const [referrer, lead, rawCheckEmail] = await Promise.all([
    code ? lookupReferralCode(code) : Promise.resolve(null),
    isKlyClaimToken(klyToken)
      ? prisma.outboundLead.findUnique({ where: { claimToken: klyToken }, select: { email: true, businessName: true, purgedAt: true, userId: true } }).catch(() => null)
      : Promise.resolve(null),
    checkLeadEmail(checkId),
  ]);
  const kly = lead && !lead.purgedAt && !lead.userId ? { email: lead.email, business: cleanBusinessName(lead.businessName) } : null;
  // Finished Ozzy's ad check in this browser: don't ask for the same address twice.
  const checkEmail = kly ? null : rawCheckEmail;
  return (
    <AuthShell>
      <Suspense fallback={<div className="min-h-[60vh]" />}>
        <OzzyAuth mode="signup" ads referrerName={referrer?.name} freeStatic={referrer ? REFERRED_TRIAL_STATIC : FREE_TRIAL_ADS} defaultEmail={kly?.email ?? checkEmail ?? undefined} giftFor={kly?.business} />
      </Suspense>
    </AuthShell>
  );
}
