import { recordOfferConversions, VISITOR_COOKIE } from "@/lib/offer-intel/server";
import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { passwordSchema } from "@/lib/ads/password-rules";
import { createSession, createUser, getUserByEmail, setSessionCookie } from "@/lib/auth";
import { rateLimit } from "@/lib/ads/abuse";
import { BOT_BLOCKED_MESSAGE, botDetected } from "@/lib/bot-check/server";
import { fingerprintFrom } from "@/lib/ads/run";
import { sendVerificationEmail } from "@/lib/ads/verify";
import { FIRST_TOUCH_COOKIE, LAST_TOUCH_COOKIE, parseFirstTouch, withLastTouchUtm } from "@/lib/analytics/first-touch";
import { trackAdsEvent } from "@/lib/ads/events";
import { GIFT_COOKIE, REFERRAL_COOKIE, recordReferralAtSignup } from "@/lib/ads/referrals";
import { adsErrorResponse, AdsHttpError, getHomeWorkspace } from "@/lib/ads/workspace";
import { STUDIO_INVITE_COOKIE } from "@/lib/studio/invite";
import { claimStudioInviteAtSignup } from "@/lib/studio/invite-server";
import { KLY_COOKIE, sameInbox } from "@/lib/kly/claim";
import { prisma } from "@/lib/prisma";
import { linkKlyLeadAtSignup } from "@/lib/kly/attribution";
import { claimOutboundGift } from "@/lib/kly/gift-claim";
import { REVIEW_TOOL_COOKIE } from "@/lib/growth/review-video-tool";
import { claimToolVideoAtSignup } from "@/lib/growth/review-video-tool-server";
import { ANON_ID_COOKIE, EXP_COOKIE, parseAssignments } from "@/lib/analytics/experiments";
import { normalizeTrade, TRADE_COOKIE } from "@/lib/ads/trade";
import { tagWorkspaceTrade } from "@/lib/ads/trade-server";
import { businessSignals, OTHER_TRADE, SITE_COOKIE } from "@/lib/ads/lead-qualify";
import { isCheckId, OZZY_CHECK_COOKIE } from "@/lib/ads/ozzy-check";
import { claimGiveawayEntryFromCookie } from "@/lib/ads/giveaway-server";

const BodySchema = z.object({
  /** Optional: the landing sign-up asks only for email + password. Emails greet "Hi there" without it. */
  name: z.string().trim().max(100).optional().transform((v) => v || null),
  email: z.string().trim().email().max(254),
  password: passwordSchema,
  /** Referral code from the landing URL (?ref=), used when the kmd_ref cookie is missing. */
  ref: z.string().max(40).optional(),
});

const SIGNUPS_PER_HOUR_PER_IP = 5;

/** /ads sign-up: no payment needed (free trial); signs in and sends the verification email. */
export async function POST(request: NextRequest) {
  try {
    // Burst guard against scripted account creation (trial farming): per client IP.
    const ip = fingerprintFrom(request).ip ?? "unknown";
    if (!(await rateLimit(`ads-signup:${ip}`, SIGNUPS_PER_HOUR_PER_IP, 3600))) {
      throw new AdsHttpError(429, "rate_limited", "Too many sign-ups from this network. Try again later.");
    }
    const parsed = BodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_input", "Enter a valid email and a password of at least 8 characters.");
    // Before any account, email or pixel event exists.
    if (await botDetected(request, "signup")) throw new AdsHttpError(403, "bot_check", BOT_BLOCKED_MESSAGE);
    if (await getUserByEmail(parsed.data.email)) throw new AdsHttpError(409, "email_taken", "An account with this email already exists. Sign in instead.");
    const user = await createUser({ name: parsed.data.name, email: parsed.data.email, password: parsed.data.password }).catch((error: unknown) => {
      if ((error as { code?: string } | null)?.code === "P2002") {
        throw new AdsHttpError(409, "email_taken", "An account with this email already exists. Sign in instead.");
      }
      throw error;
    });
    const workspace = await getHomeWorkspace(user);
    // Attribution: which blog post / campaign first brought this user (set by middleware from UTM params).
    // lastTouch (kmd_lt) is the latest attributed visit, e.g. a blog CTA click after an organic first visit; its UTM fills
    // a first touch that has none, so the CTA campaign survives (readers and purchases only look at firstTouch).
    const lastTouch = parseFirstTouch(request.cookies.get(LAST_TOUCH_COOKIE)?.value);
    const firstTouch = withLastTouchUtm(parseFirstTouch(request.cookies.get(FIRST_TOUCH_COOKIE)?.value), lastTouch);
    // Kly (cold outbound): link the lead whose claim link set kmd_kly. Never throws.
    const klyLead = await linkKlyLeadAtSignup(request.cookies.get(KLY_COOKIE)?.value, { userId: user.id, workspaceId: workspace.id });
    // Their gifted ad is waiting in the new account (claims the outbound gift, copies the ad). Never throws.
    const [, preVerified] = await Promise.all([
      klyLead ? claimOutboundGift(workspace.id, user.id, "signed_up") : Promise.resolve(),
      // Same inbox we emailed (they clicked our link from it): already proven, so skip the confirmation step.
      klyLead ? prisma.outboundLead.findUnique({ where: { id: klyLead }, select: { email: true } }).then((l) => sameInbox(l?.email, user.email)).catch(() => false) : Promise.resolve(false),
    ]);
    // Trade landing page (/free-ads/roofers sets kmd_trade): count roofer sign-ups and payers separately.
    const trade = normalizeTrade(request.cookies.get(TRADE_COOKIE)?.value);
    // Soft qualification (never blocks): is this a real business? Stored on the event so the scoreboard can split them.
    const rawTrade = request.cookies.get(TRADE_COOKIE)?.value;
    const tradePicked = Boolean(trade) || rawTrade === OTHER_TRADE;
    const signals = businessSignals({ email: user.email, website: safeDecode(request.cookies.get(SITE_COOKIE)?.value), tradePicked });
    const visitorId = request.cookies.get(VISITOR_COOKIE)?.value;
    const offerTask = () => recordOfferConversions("signed_up", visitorId, { workspaceId: workspace.id });
    try {
      after(offerTask);
    } catch {
      void offerTask();
    }
    const fp = fingerprintFrom(request);
    const checkId = request.cookies.get(OZZY_CHECK_COOKIE)?.value;
    const studioInvite = request.cookies.get(STUDIO_INVITE_COOKIE)?.value;
    const [, , , , , , sessionToken] = await Promise.all([
      preVerified ? prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } }) : Promise.resolve(),
      trade ? tagWorkspaceTrade(workspace.id, trade, { userId: user.id, via: "signup" }) : Promise.resolve(),
      trackAdsEvent("signed_up", { workspaceId: workspace.id, userId: user.id, props: { firstTouch, lastTouch, ...(trade ? { trade } : {}), ...(rawTrade === OTHER_TRADE ? { trade_other: true } : {}), ...signals, ...(klyLead ? { klyLead } : {}), ...(isCheckId(checkId) ? { ozzyCheck: checkId } : {}), anonId: request.cookies.get(ANON_ID_COOKIE)?.value, exp: parseAssignments(request.cookies.get(EXP_COOKIE)?.value) } }),
      recordReferralAtSignup({
        code: request.cookies.get(REFERRAL_COOKIE)?.value ?? parsed.data.ref,
        giftId: request.cookies.get(GIFT_COOKIE)?.value ?? null,
        user,
        workspace,
        fp,
      }),
      // Free review-video tool (/tools/review-video-ad set kmd_rv): the video joins this workspace. Never throws.
      claimToolVideoAtSignup(request.cookies.get(REVIEW_TOOL_COOKIE)?.value, workspace.id),
      // Ozzy Studio invite (/studio/invite/<token>): the friend gets 2 free videos. Never fails sign-up.
      studioInvite ? claimStudioInviteAtSignup({ token: studioInvite, user, workspace, fp, friendIsNew: true }) : Promise.resolve(),
      createSession(user.id),
      // Giveaway (/giveaway form set kmd_gw): this sign-up is the entry. Idempotent, never throws.
      claimGiveawayEntryFromCookie(user, workspace, (n) => request.cookies.get(n)?.value, "signup"),
    ]);
    await setSessionCookie(sessionToken);
    if (!preVerified) await sendVerificationEmail(user, request.nextUrl.origin).catch((error) => console.error("[ads] verification email failed", error));
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    return adsErrorResponse(error);
  }
}

function safeDecode(v: string | undefined): string | null {
  try {
    return v ? decodeURIComponent(v).slice(0, 200) : null;
  } catch {
    return null;
  }
}
