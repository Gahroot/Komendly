// Lifecycle email loop (engine side): select due users (shared pure logic), write personalised copy
// with Codex (validated, fallback template), render the branded email, send via SMTP, record
// AdsEvent email_sent {kind, subject} for idempotency. Kill switch: AdsFeatureFlag lifecycle_email.
import { AUTOPILOT_FOUNDING_SPOTS, LAUNCH_QUARTER, launchOfferExpiresAt } from "../../../src/lib/ads/billing-config";
import { autopilotOfferFor, diyOfferFor } from "../../../src/lib/ads/lifecycle/offers";
import { successOwnsMail } from "../subsuccess/owns";
import type { CopyContext } from "../../../src/lib/ads/lifecycle/copy";
import { tradeTermFor } from "../../../src/lib/ads/lifecycle/trade-term";
import { looksLikeAgency } from "../../../src/lib/ads/lifecycle/facts";
import { freeAdsBlock, type LinkBlock } from "../../../src/lib/ads/lifecycle/free-ads";
import { founderFrom, founderNote } from "../../../src/lib/ads/lifecycle/founder";
import { isUnlockKind, UNLOCK_REPLY_TO, unlockEmail, type UnlockKind } from "../../../src/lib/ads/lifecycle/unlock-emails";
import { CYBER_WEEK_KIND, cyberWeekEmail, cyberWeekVariant, cyberWeekWindowOpen } from "../../../src/lib/ads/lifecycle/cyber-week";
import { isProofCheckinKind, PROOF_CHECKIN_FLAG, proofBrake, proofCheckinEmail, type ProofCheckinKind } from "../../../src/lib/ads/lifecycle/proof-checkin";
import { loadLifecycleCandidates } from "../../../src/lib/ads/lifecycle/load";
import { BEST_AD_KINDS, dueEmail, isFreshKind, offerWindowStart, packFilesGone, rankAdsForEmail, isStartKind, isVerifyKind, refreshedPackAllowed, type LifecycleCandidate, type LifecycleKind } from "../../../src/lib/ads/lifecycle/select";
import { renderLifecycleHtml, renderLifecycleText, unsubscribeHeaders, type LifecycleEmailInput } from "../../../src/lib/ads/lifecycle/template";
import { bonusLabel, freeTrialAdsFor, isReplacedAd, parseBonus } from "../../../src/lib/ads/bonus-access";
import { makeReferralCode } from "../../../src/lib/ads/referral-code";
import { addPreview } from "../jobs/bonus";
import { nurtureState, startNurtureRun, type NurtureState } from "../jobs/nurture";
import type { Storage } from "../storage/s3";
import { IMG_TOKEN_TTL_DAYS, newVerificationSecrets, signEmailToken, verificationCodeHash, verificationLinkHash } from "../../../src/lib/ads/lifecycle/tokens";
import type { Db } from "../db";
import { errMsg, log } from "../log";
import type { AIProvider } from "../providers/types";
import { writeCopy } from "./copywriter";
import { studioDropTick } from "./studio-drop";
import { STUDIO_DROP_FLAG, studioPsFor, withUtm } from "../../../src/lib/ads/lifecycle/studio-drop";
import type { SendMail } from "./mail";

export const LIFECYCLE_FLAG = "lifecycle_email";
const MAX_PER_TICK = 25;
const CODE_TTL_MS = 24 * 3_600_000;

export interface LifecycleDeps {
  db: Db;
  provider: AIProvider | null;
  send: SendMail;
  /** Needed for the monthly fresh-ad preview image (blurred "preview" AdAsset); without it the email has no image. */
  storage?: Storage;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

export interface SendResult {
  userId: string;
  email: string;
  kind: LifecycleKind;
  subject: string;
  source: "ai" | "fallback";
  status: "sent" | "dry_run" | "skipped" | "failed";
  detail?: string;
}

function appUrl(env: NodeJS.ProcessEnv): string {
  return (env.LIFECYCLE_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "");
}

function linkFor(base: string, path: string, kind: LifecycleKind): string {
  return `${base}${path}${path.includes("?") ? "&" : "?"}utm_source=email&utm_medium=lifecycle&utm_campaign=${kind}`;
}

/** Click-tracked link (/api/ads/email-click/<signed token> -> records email_clicked {kind} -> redirects to the app path). */
/** Off unless LIFECYCLE_CLICK_TRACKING=1 (set only once the web with /api/ads/email-click is deployed): plain URLs then. */
export function trackedLink(base: string, secret: string, userId: string, kind: LifecycleKind, path: string, env: NodeJS.ProcessEnv = process.env): string {
  const tagged = withUtm(path, kind);
  if (!secret || env.LIFECYCLE_CLICK_TRACKING !== "1") return `${base}${tagged}`;
  return `${base}/api/ads/email-click/${signEmailToken({ p: "click", u: userId, k: kind, l: tagged }, secret)}`;
}

/** Kinds that carry the "Ways to get more free ads" block (needs the user's referral code). */
/** Not on BEST_AD_KINDS: those are one-image, one-button emails. */
const FREE_ADS_BLOCK_KINDS: ReadonlySet<LifecycleKind> = new Set(["day10_free_ads", "free_ads_ways"]);

/** The workspace's referral code, created on first use (same format/table as the web's ensureReferralCode). */
export async function ensureReferralCodeDb(db: Db, workspaceId: string, userId: string, name: string | null): Promise<string> {
  const existing = await db.adsReferralCode.findUnique({ where: { workspaceId }, select: { code: true } });
  if (existing) return existing.code;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      return (await db.adsReferralCode.create({ data: { code: makeReferralCode(name), workspaceId, userId }, select: { code: true } })).code;
    } catch {
      const again = await db.adsReferralCode.findUnique({ where: { workspaceId }, select: { code: true } });
      if (again) return again.code;
    }
  }
  throw new Error("could not allocate a referral code");
}

/** Absolute, click-tracked copy of a link block. */
function trackBlock(b: LinkBlock, link: (path: string) => string): NonNullable<LifecycleEmailInput["blocks"]>[number] {
  return { title: b.title, items: b.items.map((i) => ({ ...i, href: link(i.href) })) };
}

const strOf = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** `unlocked` = the workspace has paid (plan or pack): no free-pack limit. */
export async function brandContext(db: Db, runId: string | null, unlocked = false) {
  if (!runId) return { brandName: null, offer: null, audience: null, agencyLike: false, lockedLabel: null as string | null, freeCount: null as number | null, pains: [] as string[], headlines: [] as string[], thumbs: [] as Array<{ assetId: string; alt: string; expiresAt: Date | null }> };
  const run = await db.adRun.findUnique({ where: { id: runId }, select: { isTrial: true, workspaceId: true, extraction: true, brandProfile: { select: { name: true, mainOffer: true, audience: true, pains: true } } } });
  const ex = (run?.extraction && typeof run.extraction === "object" ? run.extraction : {}) as Record<string, unknown>;
  const bp = run?.brandProfile;
  const painsRaw = Array.isArray(bp?.pains) && bp.pains.length ? bp.pains : Array.isArray(ex.pains) ? ex.pains : [];
  const pains = painsRaw.map((p) => (typeof p === "string" ? p : p && typeof p === "object" ? strOf((p as Record<string, unknown>).text) : null)).filter((p): p is string => Boolean(p));
  const ads = await db.ad.findMany({
    where: { runId, status: "ready" },
    orderBy: { index: "asc" },
    select: { index: true, headline: true, kind: true, visualBrief: true, qcReport: true, qcAttempts: true, assets: { where: { mime: { startsWith: "image/" } }, orderBy: { createdAt: "asc" }, take: 1, select: { id: true, expiresAt: true } } },
  });
  // Locked bonus ads are extras: never in the free count, headlines or thumbnails; mentioned separately.
  // Free pack limit (bonus-access.ts trialLockedAdIds): an unpaid trial shows its first FREE_TRIAL_ADS main ads; the rest are locked.
  const locked = ads.filter((a) => parseBonus(a.visualBrief));
  const main = ads.filter((a) => !parseBonus(a.visualBrief) && !isReplacedAd(a.qcReport));
  const limit = run?.isTrial && !unlocked;
  const referral = limit && run ? await db.adsReferral.findUnique({ where: { referredWorkspaceId: run.workspaceId }, select: { status: true } }) : null;
  const free = limit ? main.slice(0, freeTrialAdsFor(!!referral && referral.status !== "rejected")) : main;
  const packLocked = main.length - free.length;
  const stories = locked.filter((a) => parseBonus(a.visualBrief)?.bonusKind === "story").length;
  const fresh = locked.filter((a) => parseBonus(a.visualBrief)?.bonusKind === "fresh").length;
  const bonus = locked.length ? bonusLabel({ stories, fresh, videos: locked.length - stories - fresh }) : "";
  const lockedLabel = [packLocked ? `${packLocked} more ${packLocked === 1 ? "ad" : "ads"}` : "", bonus].filter(Boolean).join(" + ") || null;
  return {
    lockedLabel,
    freeCount: limit ? free.length : null,
    brandName: strOf(bp?.name) ?? strOf(ex.brandName) ?? strOf(ex.name),
    offer: strOf(bp?.mainOffer) ?? strOf(ex.mainOffer),
    audience: strOf(bp?.audience) ?? strOf(ex.audience),
    agencyLike: looksLikeAgency([bp?.name, bp?.mainOffer, bp?.audience, ex.brandName, ex.mainOffer, ex.audience, ex.description, ex.tagline].filter((x): x is string => typeof x === "string").join(" \n ")),
    pains,
    headlines: free.map((a) => a.headline).filter(Boolean),
    // Best ready static first (QC), then the next ones: [0] is the hero of BEST_AD_KINDS emails.
    thumbs: rankAdsForEmail(free.map((a) => ({ ...a, hasImage: Boolean(a.assets[0]) }))).slice(0, 4).map((a) => ({ assetId: a.assets[0]?.id ?? "", alt: a.headline, expiresAt: a.assets[0]?.expiresAt ?? null })),
  };
}

/** The trade the visitor picked at sign-up (signed_up / trade_tagged props.trade) as email wording; null when unknown. Never throws. */
async function tradeTermOf(db: Db, workspaceId: string): Promise<string | null> {
  try {
    for (const name of ["trade_tagged", "signed_up"]) {
      const e = await db.adsEvent.findFirst({ where: { workspaceId, name }, orderBy: { createdAt: "asc" }, select: { props: true } });
      const term = tradeTermFor((e?.props as Record<string, unknown> | null)?.trade);
      if (term) return term;
    }
    return null;
  } catch {
    return null;
  }
}

/** Fresh code + link for the verify nudge (same hashes as the web app's src/lib/ads/verify.ts). */
async function issueVerification(db: Db, userId: string, now: Date): Promise<{ token: string; code: string }> {
  const { token, code } = newVerificationSecrets();
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
  await db.emailVerificationToken.deleteMany({ where: { userId, usedAt: null } });
  await db.emailVerificationToken.createMany({ data: [{ userId, tokenHash: verificationLinkHash(token), expiresAt }, { userId, tokenHash: verificationCodeHash(userId, code), expiresAt }] });
  await db.adsRateLimit.deleteMany({ where: { key: `verify-code:${userId}` } });
  return { token, code };
}

/** Build, (maybe) send and record one email. `dryRun` writes nothing and sends nothing. */
export async function sendLifecycleEmail(deps: LifecycleDeps, c: LifecycleCandidate, kind: LifecycleKind, opts: { runId?: string | null; dryRun: boolean; nurture?: NurtureState; studioLive?: boolean }): Promise<SendResult> {
  const env = deps.env ?? process.env;
  const now = deps.now?.() ?? new Date();
  const secret = env.LIFECYCLE_EMAIL_SECRET ?? "";
  const base = appUrl(env);
  const runId = opts.runId ?? c.trialRunId;
  const verify = isVerifyKind(kind);
  const brand = await brandContext(deps.db, verify ? null : runId, c.paid);
  if (isUnlockKind(kind)) return sendUnlockEmail(deps, c, kind, { runId, brandName: brand.brandName, dryRun: opts.dryRun });
  if (kind === CYBER_WEEK_KIND) return sendCyberWeekEmail(deps, c, { runId, brandName: brand.brandName, dryRun: opts.dryRun });
  if (isProofCheckinKind(kind)) return sendProofCheckinEmail(deps, c, kind, { runId, brandName: brand.brandName, dryRun: opts.dryRun });
  if (kind === "founder_note") return sendFounderNote(deps, c, { runId, brandName: brand.brandName, dryRun: opts.dryRun });
  const verification = verify && !opts.dryRun ? await issueVerification(deps.db, c.userId, now) : null;
  const fresh = isFreshKind(kind) && opts.nurture?.state === "ready" ? opts.nurture : null;
  // The trial pack's files expired (unpaid trial TTL): no "your ads are waiting", no links that only show an empty pack.
  const packExpired = runId === c.trialRunId && packFilesGone(c);
  const notDownloaded = runId === c.trialRunId && c.downloaded === false && c.readyAdCount > 0 && !packExpired;
  const referralCode = FREE_ADS_BLOCK_KINDS.has(kind)
    ? opts.dryRun
      ? ((await deps.db.adsReferralCode.findUnique({ where: { workspaceId: c.workspaceId }, select: { code: true } }))?.code ?? "your-code")
      : await ensureReferralCodeDb(deps.db, c.workspaceId, c.userId, c.name)
    : null;
  const ctx: CopyContext = {
    kind,
    firstName: c.name?.trim().split(/\s+/)[0] ?? null,
    brandName: brand.brandName,
    offer: brand.offer,
    audience: brand.audience,
    pains: brand.pains,
    headlines: brand.headlines,
    readyAdCount: kind === "refreshed_pack" ? brand.headlines.length : (brand.freeCount ?? c.readyAdCount),
    lockedLabel: kind === "ads_ready" || kind === "refreshed_pack" || kind === "how_to_run" ? brand.lockedLabel : null,
    offerExpiresAt: launchOfferExpiresAt(offerWindowStart(c), LAUNCH_QUARTER),
    // Locked bonus ads exist and stay locked (day7 only reaches unpaid users who bought no pack: `paid` covers both).
    hasLockedBonus: Boolean(brand.lockedLabel) && !c.paid,
    code: verification?.code ?? (verify ? "000000" : undefined),
    paid: c.paid,
    agencyLike: brand.agencyLike,
    freshAd: Boolean(fresh),
    tradeTerm: await tradeTermOf(deps.db, c.workspaceId),
    packExpired,
    notDownloaded,
    canRetry: !c.trialUsed,
  };
  const { copy, source, reason } = await writeCopy(verify ? null : deps.provider, ctx, now);
  const path =
    verify ? `/verify-email?token=${verification?.token ?? "DRY_RUN"}`
    : isStartKind(kind) || kind === "pack_failed" ? "/ads/app"
    // Ready but never downloaded: the day-7 slot leads with "Your ads are ready to download" and opens the pack.
    : kind === "day7_downsell" && runId && notDownloaded ? `/ads/runs/${runId}`
    // $9 Unlock this pack: the run page shows the unlock card. Without locked ads: the 10-credit pack on pricing.
    : kind === "day7_downsell" && runId && brand.lockedLabel && !c.paid ? `/ads/runs/${runId}`
    : kind === "day7_downsell" || kind === "day14_tip" || kind === "day30_checkin" ? "/ads/pricing"
    : kind === "day10_free_ads" || kind === "free_ads_ways" ? "/ads/refer"
    : kind === "day21_examples" ? "/ad-examples"
    // No ready fresh ad: the email says Ozzy can make fresh ads from the site, so the button opens the website box.
    : isFreshKind(kind) ? (fresh ? `/ads/runs/${fresh.runId}` : "/ads/app")
    // The launch offer card sits on the run page (#trial-upsell). A link only: checkout starts on the person's own tap.
    : (kind === "offer_24h" || kind === "last_chance") && runId ? `/ads/runs/${runId}#trial-upsell`
    : kind === "how_to_run" && runId ? `/ads/runs/${runId}#launch-guide`
    : runId ? `/ads/runs/${runId}` : "/ads/app";
  const link = (p: string) => (verify ? linkFor(base, p, kind) : trackedLink(base, secret, c.userId, kind, p, env));
  const blocks: NonNullable<LifecycleEmailInput["blocks"]> = [];
  if (referralCode) blocks.push(trackBlock(freeAdsBlock({ referralCode, paid: c.paid }), link));
  if (kind === "day21_examples") {
    blocks.push({ title: "More to look at", items: [
      { text: "Every week we pick one ad made with Komendly to feature.", linkLabel: "Ad of the week", href: link("/ad-of-the-week") },
      ...(runId && !packExpired ? [{ text: "Like one of your ads? Ask us to feature it from your results page.", linkLabel: "Feature my ad", href: link(`/ads/runs/${runId}`) }] : []),
    ] });
  }
  // fresh_m1: one tap on "why not" (signed link; the page records the answer, nothing is bought or changed).
  if (kind === "fresh_m1" && fresh && secret) {
    blocks.push({ title: "Not for you right now?", items: [{ text: "Tell me why in one tap. I read every answer.", linkLabel: "Tell me why", href: `${base}/api/ads/email-reason?t=${signEmailToken({ p: "reason", u: c.userId }, secret)}` }] });
  }
  if (kind === "day30_checkin" && !brand.agencyLike) blocks.push({ title: "Know businesses that need ads?", items: [{ text: "Partners earn 30% of what the businesses they refer pay, for 12 months.", linkLabel: "Partner program", href: link("/partners") }] });
  let hero: LifecycleEmailInput["hero"];
  if (fresh && secret) {
    const hasPreview = await deps.db.adAsset.findFirst({ where: { adId: fresh.adId, ratio: "preview" }, select: { id: true } });
    if (!hasPreview && deps.storage && !opts.dryRun) await addPreview(deps.db, deps.storage, fresh.adId, now, IMG_TOKEN_TTL_DAYS).catch((e: unknown) => log("warn", "nurture preview failed", { adId: fresh.adId, error: errMsg(e) }));
    const pv = await deps.db.adAsset.findFirst({ where: { adId: fresh.adId, ratio: "preview" }, orderBy: { createdAt: "desc" }, select: { id: true, expiresAt: true } });
    if (pv && (!pv.expiresAt || pv.expiresAt > now)) {
      const e = Math.floor(now.getTime() / 1000) + IMG_TOKEN_TTL_DAYS * 86_400;
      hero = { src: `${base}/api/ads/email-img/${signEmailToken({ p: "img", a: pv.id, e: pv.expiresAt ? Math.min(e, Math.floor(pv.expiresAt.getTime() / 1000)) : e }, secret)}`, alt: fresh.headline, href: link(path), caption: kind === "fresh_m1" ? "Locked: opens with the one-time unlock" : "Locked: unlocks with any plan or credit pack", ...(kind === "fresh_m1" ? { position: "top" as const } : {}) };
    }
  }
  const expSec = Math.floor(now.getTime() / 1000) + IMG_TOKEN_TTL_DAYS * 86_400;
  const imgs = secret
    ? brand.thumbs
        .filter((t) => !t.expiresAt || t.expiresAt > now)
        .map((t) => ({ src: `${base}/api/ads/email-img/${signEmailToken({ p: "img", a: t.assetId, e: t.expiresAt ? Math.min(expSec, Math.floor(t.expiresAt.getTime() / 1000)) : expSec }, secret)}`, alt: t.alt }))
    : [];
  const best = BEST_AD_KINDS.has(kind) ? imgs[0] : undefined;
  if (best) hero = { src: best.src, alt: best.alt, href: link(path), caption: "", locked: false, position: "top" };
  // ads_ready: hero + a small grid of 3 more; refreshed_pack keeps its 3 thumbnails; the rest show only the hero.
  const thumbnails = kind === "ads_ready" ? imgs.slice(best ? 1 : 0, (best ? 1 : 0) + 3) : kind === "refreshed_pack" ? imgs.slice(0, 3) : [];
  const unsubscribeUrl = `${base}/api/ads/email-unsubscribe?t=${signEmailToken({ p: "unsub", u: c.userId }, secret)}`;
  // Studio woven in lightly (day7/day10 only): a P.S. under the main CTA, never a second button.
  const madeStudioVideo = opts.studioLive ? Boolean((await deps.db.adsWorkspace.findUnique({ where: { id: c.workspaceId }, select: { studioOfferReadyAt: true } }))?.studioOfferReadyAt) : false;
  const ps = BEST_AD_KINDS.has(kind) ? null : studioPsFor(kind, { runId, studioLive: Boolean(opts.studioLive), madeStudioVideo });
  const input = {
    appUrl: base,
    subject: copy.subject,
    preheader: copy.preheader,
    paragraphs: copy.paragraphs,
    cta: { label: copy.ctaLabel, href: link(path) },
    code: verification?.code,
    thumbnails,
    hero,
    blocks,
    ps: ps ? { text: ps.text, linkLabel: ps.linkLabel, href: link(ps.path) } : undefined,
    unsubscribeUrl,
  };
  const result: SendResult = { userId: c.userId, email: c.email, kind, subject: copy.subject, source, status: "dry_run", detail: reason };
  if (opts.dryRun) {
    log("info", "lifecycle email (dry run)", { ...result, text: renderLifecycleText(input) });
    return result;
  }
  // Claim first (idempotency): a failed send removes the claim so the next tick retries inside the window.
  const claim = await deps.db.adsEvent.create({ data: { name: "email_sent", userId: c.userId, workspaceId: c.workspaceId, runId: fresh?.runId ?? runId, props: { kind, subject: copy.subject, source, ...(isFreshKind(kind) ? { freshAd: Boolean(fresh) } : {}) } } });
  try {
    await deps.send({ to: c.email, subject: copy.subject, text: renderLifecycleText(input), html: renderLifecycleHtml(input), headers: unsubscribeHeaders(unsubscribeUrl) });
    log("info", "lifecycle email sent", { userId: c.userId, kind, source, reason });
    return { ...result, status: "sent" };
  } catch (e) {
    await deps.db.adsEvent.delete({ where: { id: claim.id } }).catch(() => undefined);
    log("warn", "lifecycle email failed", { userId: c.userId, kind, error: errMsg(e) });
    return { ...result, status: "failed", detail: errMsg(e) };
  }
}

/** founder_note: plain text from Nolan (LIFECYCLE_FOUNDER_FROM), no HTML/images/tracking; same claim/unsubscribe as the rest. */
async function sendFounderNote(deps: LifecycleDeps, c: LifecycleCandidate, o: { runId: string | null; brandName: string | null; dryRun: boolean }): Promise<SendResult> {
  const env = deps.env ?? process.env;
  const base = appUrl(env);
  const unsubscribeUrl = `${base}/api/ads/email-unsubscribe?t=${signEmailToken({ p: "unsub", u: c.userId }, env.LIFECYCLE_EMAIL_SECRET ?? "")}`;
  const note = founderNote({ firstName: c.name?.trim().split(/\s+/)[0] ?? null, brandName: o.brandName, readyAdCount: c.readyAdCount, runUrl: o.runId ? `${base}/ads/runs/${o.runId}` : null, unsubscribeUrl });
  const kind = "founder_note" as const;
  const result: SendResult = { userId: c.userId, email: c.email, kind, subject: note.subject, source: "fallback", status: "dry_run", detail: "fixed founder copy" };
  if (o.dryRun) {
    log("info", "lifecycle email (dry run)", { ...result, text: note.text });
    return result;
  }
  const claim = await deps.db.adsEvent.create({ data: { name: "email_sent", userId: c.userId, workspaceId: c.workspaceId, runId: o.runId, props: { kind, subject: note.subject, source: "fixed" } } });
  try {
    await deps.send({ to: c.email, from: founderFrom(env.LIFECYCLE_FOUNDER_FROM), subject: note.subject, text: note.text, html: "", headers: unsubscribeHeaders(unsubscribeUrl) });
    log("info", "lifecycle email sent", { userId: c.userId, kind });
    return { ...result, status: "sent" };
  } catch (e) {
    await deps.db.adsEvent.delete({ where: { id: claim.id } }).catch(() => undefined);
    log("warn", "lifecycle email failed", { userId: c.userId, kind, error: errMsg(e) });
    return { ...result, status: "failed", detail: errMsg(e) };
  }
}

/**
 * unlock_thanks / unlock_day3 / unlock_day7: plain text from Nolan to $9 "Unlock this pack" buyers (fixed copy,
 * reply-to nolan@prestyj.com, same claim + unsubscribe header as the rest). The $97 Growth Autopilot first month is
 * only mentioned while its 7-day window is open and a founding spot is free, and only if LIFECYCLE_AUTOPILOT_FIRST_MONTH=1
 * (set it once STRIPE_ADS_AUTOPILOT_LAUNCH_COUPON_ID is live on the web app, so the email never promises a price checkout can't sell).
 */
async function sendUnlockEmail(deps: LifecycleDeps, c: LifecycleCandidate, kind: UnlockKind, o: { runId: string | null; brandName: string | null; dryRun: boolean }): Promise<SendResult> {
  const env = deps.env ?? process.env;
  const now = deps.now?.() ?? new Date();
  const base = appUrl(env);
  const unsubscribeUrl = `${base}/api/ads/email-unsubscribe?t=${signEmailToken({ p: "unsub", u: c.userId }, env.LIFECYCLE_EMAIL_SECRET ?? "")}`;
  // The server's windows (offers.ts mirrors getAutopilotLaunchState / getLaunchOfferState, offer_extended included).
  const taken = await deps.db.adsWorkspace.count({ where: { adsPlan: "autopilot", subscriptionStatus: { in: ["active", "trialing", "past_due"] } } });
  const ap = autopilotOfferFor(c, now);
  const autopilotOpen = env.LIFECYCLE_AUTOPILOT_FIRST_MONTH === "1" && taken < AUTOPILOT_FOUNDING_SPOTS && ap.open;
  const diy = diyOfferFor(c, now);
  // Click-tracked (email_clicked {kind}); plain URLs when LIFECYCLE_CLICK_TRACKING is off.
  const link = (p: string) => trackedLink(base, env.LIFECYCLE_EMAIL_SECRET ?? "", c.userId, kind, p, env);
  const packPath = o.runId ? `/ads/runs/${o.runId}` : "/ads/app";
  const mail = unlockEmail({
    kind,
    firstName: c.name?.trim().split(/\s+/)[0] ?? null,
    brandName: o.brandName,
    packUrl: link(packPath),
    offerUrl: link(`${packPath}?offer=autopilot`),
    pricingUrl: link("/ads/pricing"),
    unsubscribeUrl,
    autopilotOpen,
    diyFirstMonthOpen: diy.open,
    autopilotExpiresAt: autopilotOpen ? ap.expiresAt : null,
    diyExpiresAt: diy.open ? diy.expiresAt : null,
  });
  const result: SendResult = { userId: c.userId, email: c.email, kind, subject: mail.subject, source: "fallback", status: "dry_run", detail: "fixed founder copy" };
  if (o.dryRun) {
    log("info", "lifecycle email (dry run)", { ...result, text: mail.text });
    return result;
  }
  const claim = await deps.db.adsEvent.create({ data: { name: "email_sent", userId: c.userId, workspaceId: c.workspaceId, runId: o.runId, props: { kind, subject: mail.subject, source: "fixed", autopilotOffered: autopilotOpen, diyOffered: diy.open } } });
  try {
    await deps.send({ to: c.email, from: founderFrom(env.LIFECYCLE_FOUNDER_FROM), replyTo: UNLOCK_REPLY_TO, subject: mail.subject, text: mail.text, html: "", headers: unsubscribeHeaders(unsubscribeUrl) });
    log("info", "lifecycle email sent", { userId: c.userId, kind });
    return { ...result, status: "sent" };
  } catch (e) {
    await deps.db.adsEvent.delete({ where: { id: claim.id } }).catch(() => undefined);
    log("warn", "lifecycle email failed", { userId: c.userId, kind, error: errMsg(e) });
    return { ...result, status: "failed", detail: errMsg(e) };
  }
}

/**
 * cyber_week_last_day: fixed plain text from Nolan (cyber-week.ts), Reply-To nolan@prestyj.com, same claim + unsubscribe
 * header as the rest. Re-checks the window at send time (a slow tick never sends after 18:00 PT or after BFCM_ENDS_AT).
 */
async function sendCyberWeekEmail(deps: LifecycleDeps, c: LifecycleCandidate, o: { runId: string | null; brandName: string | null; dryRun: boolean }): Promise<SendResult> {
  const env = deps.env ?? process.env;
  const now = deps.now?.() ?? new Date();
  const base = appUrl(env);
  const kind = CYBER_WEEK_KIND;
  const variant = cyberWeekVariant(c);
  const unsubscribeUrl = `${base}/api/ads/email-unsubscribe?t=${signEmailToken({ p: "unsub", u: c.userId }, env.LIFECYCLE_EMAIL_SECRET ?? "")}`;
  const mail = cyberWeekEmail({
    firstName: c.name?.trim().split(/\s+/)[0] ?? null,
    brandName: o.brandName,
    variant: variant ?? "start",
    // expired: a fresh free pack (start link) only if one can be started; else the pack, where the $9 unlock re-makes the files.
    url: (variant === "ready" || (variant === "expired" && c.trialUsed !== false)) && o.runId ? `${base}/ads/runs/${o.runId}` : `${base}/ads/app`,
    canStartFree: c.trialUsed === false,
    unsubscribeUrl,
  });
  const result: SendResult = { userId: c.userId, email: c.email, kind, subject: mail.subject, source: "fallback", status: "dry_run", detail: "fixed founder copy" };
  if (!variant || !cyberWeekWindowOpen(now)) return { ...result, status: "skipped", detail: !variant ? "no ready pack and no fresh start" : "outside the Cyber Week window" };
  if (o.dryRun) {
    log("info", "lifecycle email (dry run)", { ...result, text: mail.text });
    return result;
  }
  const claim = await deps.db.adsEvent.create({ data: { name: "email_sent", userId: c.userId, workspaceId: c.workspaceId, runId: o.runId, props: { kind, subject: mail.subject, source: "fixed", variant } } });
  try {
    await deps.send({ to: c.email, from: founderFrom(env.LIFECYCLE_FOUNDER_FROM), replyTo: UNLOCK_REPLY_TO, subject: mail.subject, text: mail.text, html: "", headers: unsubscribeHeaders(unsubscribeUrl) });
    log("info", "lifecycle email sent", { userId: c.userId, kind });
    return { ...result, status: "sent" };
  } catch (e) {
    await deps.db.adsEvent.delete({ where: { id: claim.id } }).catch(() => undefined);
    log("warn", "lifecycle email failed", { userId: c.userId, kind, error: errMsg(e) });
    return { ...result, status: "failed", detail: errMsg(e) };
  }
}

/**
 * proof_checkin_d7 / _d14: fixed plain text from Nolan (proof-checkin.ts), Reply-To nolan@prestyj.com, same unsubscribe
 * header as the rest. One signed link: opening it only shows the four answers (mail scanners can't answer for people).
 */
async function sendProofCheckinEmail(deps: LifecycleDeps, c: LifecycleCandidate, kind: ProofCheckinKind, o: { runId: string | null; brandName: string | null; dryRun: boolean }): Promise<SendResult> {
  const env = deps.env ?? process.env;
  const base = appUrl(env);
  const secret = env.LIFECYCLE_EMAIL_SECRET ?? "";
  const unsubscribeUrl = `${base}/api/ads/email-unsubscribe?t=${signEmailToken({ p: "unsub", u: c.userId }, secret)}`;
  const mail = proofCheckinEmail({
    kind,
    firstName: c.name?.trim().split(/\s+/)[0] ?? null,
    brandName: o.brandName,
    answerUrl: `${base}/api/ads/proof-checkin?t=${signEmailToken({ p: "proof", u: c.userId }, secret)}`,
    unsubscribeUrl,
  });
  const result: SendResult = { userId: c.userId, email: c.email, kind, subject: mail.subject, source: "fallback", status: "dry_run", detail: "fixed founder copy" };
  if (o.dryRun) {
    log("info", "lifecycle email (dry run)", { ...result, text: mail.text.replace(/t=[A-Za-z0-9._-]+/g, "t=<token>") });
    return result;
  }
  const claim = await deps.db.adsEvent.create({ data: { name: "email_sent", userId: c.userId, workspaceId: c.workspaceId, runId: o.runId, props: { kind, subject: mail.subject, source: "fixed" } } });
  try {
    await deps.send({ to: c.email, from: founderFrom(env.LIFECYCLE_FOUNDER_FROM), replyTo: UNLOCK_REPLY_TO, subject: mail.subject, text: mail.text, html: "", headers: unsubscribeHeaders(unsubscribeUrl) });
    log("info", "lifecycle email sent", { userId: c.userId, kind });
    return { ...result, status: "sent" };
  } catch (e) {
    await deps.db.adsEvent.delete({ where: { id: claim.id } }).catch(() => undefined);
    log("warn", "lifecycle email failed", { userId: c.userId, kind, error: errMsg(e) });
    return { ...result, status: "failed", detail: errMsg(e) };
  }
}

/** Auto-brake for the check-in: true = too many unsubscribes among the people we already asked (proofBrake). Never throws. */
export async function proofCheckinBraked(db: Db, now: Date): Promise<boolean> {
  try {
    const since = new Date(now.getTime() - 30 * 86_400_000);
    const sent = await db.adsEvent.findMany({ where: { name: "email_sent", createdAt: { gte: since }, props: { path: ["kind"], string_starts_with: "proof_checkin" } }, select: { userId: true, createdAt: true } });
    const ids = [...new Set(sent.flatMap((s) => (s.userId ? [s.userId] : [])))];
    if (!ids.length) return false;
    const gone = await db.adsEvent.findMany({ where: { name: "email_unsubscribed", userId: { in: ids }, createdAt: { gte: since } }, select: { userId: true, createdAt: true } });
    return proofBrake(
      sent.flatMap((s) => (s.userId ? [{ userId: s.userId, at: s.createdAt }] : [])),
      gone.flatMap((s) => (s.userId ? [{ userId: s.userId, at: s.createdAt }] : [])),
    );
  } catch {
    return true; // can't tell = don't send
  }
}

/** One loop tick. Does nothing unless the lifecycle_email flag is on. LIFECYCLE_DRY_RUN=1 logs instead of sending. */
/** The early fresh-ad email is only worth sending with the ad in it: without one it is a plain pitch, which isn't read. */
export function skipEarlyFresh(kind: string, nurture: Pick<NurtureState, "state"> | undefined): boolean {
  return kind === "fresh_m1" && nurture?.state === "failed";
}

export async function lifecycleTick(deps: LifecycleDeps): Promise<SendResult[]> {
  const env = deps.env ?? process.env;
  const flag = await deps.db.adsFeatureFlag.findUnique({ where: { key: LIFECYCLE_FLAG } });
  if (!flag?.enabled) return [];
  if (!env.LIFECYCLE_EMAIL_SECRET) {
    log("warn", "lifecycle email: LIFECYCLE_EMAIL_SECRET unset, skipping");
    return [];
  }
  const now = deps.now?.() ?? new Date();
  const dryRun = env.LIFECYCLE_DRY_RUN === "1";
  const studioLive = Boolean((await deps.db.adsFeatureFlag.findUnique({ where: { key: STUDIO_DROP_FLAG } }))?.enabled);
  const successOwns = await successOwnsMail(deps.db, env); // Subscriber Success live: it owns paying subscribers' non-transactional mail
  const due = (await loadLifecycleCandidates(deps.db, now)).flatMap((c) => {
    const d = dueEmail(c, now);
    if (d && successOwns && c.subscribed && d.kind === "free_ads_ways") return [];
    return d ? [{ c, kind: d.kind }] : [];
  });
  // The "How did your ads do?" check-in has its own flag and an unsubscribe brake (both fail closed).
  const proofDue = due.some((d) => isProofCheckinKind(d.kind));
  const proofOn = proofDue && Boolean((await deps.db.adsFeatureFlag.findUnique({ where: { key: PROOF_CHECKIN_FLAG } }))?.enabled) && !(await proofCheckinBraked(deps.db, now));
  const out: SendResult[] = [];
  for (const { c, kind } of due) {
    if (out.length >= MAX_PER_TICK) break;
    if (isProofCheckinKind(kind) && !proofOn) continue;
    let nurture: NurtureState | undefined;
    if (isFreshKind(kind)) {
      // Monthly fresh ad: make the ad first (no email this tick), send once it's ready, failed or timed out.
      nurture = await nurtureState(deps.db, c.workspaceId, kind, now);
      if (nurture.state === "none" && !dryRun) nurture = await startNurtureRun(deps.db, c, kind);
      if (nurture.state === "pending" || (nurture.state === "none" && !dryRun)) continue;
      if (skipEarlyFresh(kind, nurture)) continue;
    }
    out.push(await sendLifecycleEmail(deps, c, kind, { dryRun, nurture, studioLive }));
  }
  return out;
}

/** Ops one-off (engine/scripts/send-lifecycle.ts): refreshed_pack for one user + run, once per run. */
export async function sendRefreshedPack(deps: LifecycleDeps, email: string, runId: string, dryRun: boolean): Promise<SendResult | { error: string }> {
  const user = await deps.db.user.findUnique({ where: { email: email.toLowerCase() }, select: { id: true } });
  if (!user) return { error: `no user ${email}` };
  const [c] = await loadLifecycleCandidates(deps.db, deps.now?.() ?? new Date(), [user.id]);
  if (!c) return { error: "user has no ads workspace" };
  const run = await deps.db.adRun.findFirst({ where: { id: runId, workspaceId: c.workspaceId }, select: { id: true } });
  if (!run) return { error: "run not found in the user's workspace" };
  if (!refreshedPackAllowed(c, runId)) return { error: "suppressed (paid / unsubscribed / test user) or already sent for this run" };
  return sendLifecycleEmail(deps, c, "refreshed_pack", { runId, dryRun });
}

/** Starts the periodic loop; returns a stop function. */
export function startLifecycleLoop(deps: LifecycleDeps, everyMs = 10 * 60_000): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    lifecycleTick(deps)
      .then((r) => r.length && log("info", "lifecycle tick", { sent: r.filter((x) => x.status === "sent").length, total: r.length }))
      // "Ozzy Studio just dropped" drip (flag studio_drop), after the regular sequence so its emails go first.
      .then(() => studioDropTick(deps))
      .then((r) => r.length && log("info", "studio drop tick", { sent: r.filter((x) => x.status === "sent").length, total: r.length }))
      .catch((e) => log("warn", "lifecycle tick failed", { error: errMsg(e) }))
      .finally(() => {
        running = false;
      });
  };
  const first = setTimeout(tick, 60_000);
  const t = setInterval(tick, everyMs);
  return () => {
    clearTimeout(first);
    clearInterval(t);
  };
}
