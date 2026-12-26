// Lifecycle email schedule: which email (if any) a user is due right now. Pure; shared by the
// engine loop (sends) and /admin/ads/emails (dry-run view). No package imports (engine imports it).
import { LAUNCH_QUARTER } from "../billing-config";
import { CYBER_WEEK_LAST_DAY, cyberWeekAudience, cyberWeekWindowOpen } from "./cyber-week";
import { PROOF_CHECKIN, proofCheckinWindows } from "./proof-checkin";

export const FRESH_KINDS = ["fresh_m1", "fresh_m2", "fresh_m3", "fresh_m4", "fresh_m5", "fresh_m6"] as const;
export type FreshKind = (typeof FRESH_KINDS)[number];
export const LIFECYCLE_KINDS = [
  "verify_nudge", "ads_ready",
  // Personal plain-text note from Nolan, FOUNDER_NOTE.delayMs after ads_ready actually went out (once per user).
  "founder_note",
  // Signed up but stuck before the free ads: second code reminder; verified but never pasted a website.
  "verify_nudge_2",
  // Free pack failed with 0 ready ads: "we couldn't read your site" ~1h later (then the start nudges again).
  "pack_failed",
  "start_nudge_1h", "start_nudge_1d", "start_nudge_3d", "how_to_run", "offer_24h", "last_chance", "day7_downsell",
  // Long tail for unpaid trial users.
  "day10_free_ads", "day14_tip", "day21_examples", "day30_checkin", ...FRESH_KINDS,
  // One-off announcement to users who signed up before FREE_ADS_WAYS_START (paid users included).
  "free_ads_ways",
  "refreshed_pack",
  // $9 "Unlock this pack" buyers (unlock-emails.ts): thanks ~10 min after paying, then day 3 and day 7 if no subscription.
  "unlock_thanks", "unlock_day3", "unlock_day7",
  // One-off: Fri 4 Dec 2026 12:00-18:00 PT, "Cyber Week ends tonight" (cyber-week.ts) to unpaid users signed up since 1 Oct.
  "cyber_week_last_day",
  // "How did your ads do?" one-tap check-in 7 days after real use (proof-checkin.ts), then one reminder if unanswered.
  "proof_checkin_d7", "proof_checkin_d14",
] as const;
export type LifecycleKind = (typeof LIFECYCLE_KINDS)[number];
/** Kinds the scheduler sends by itself (refreshed_pack is triggered by ops only). */
export type ScheduledKind = Exclude<LifecycleKind, "refreshed_pack">;

export interface LifecycleCandidate {
  userId: string;
  email: string;
  name: string | null;
  workspaceId: string;
  /** Created via the /ads sign-up (a `signed_up` AdsEvent exists). */
  adsSignup: boolean;
  signedUpAt: Date;
  emailVerifiedAt: Date | null;
  paid: boolean;
  unsubscribed: boolean;
  /** Belongs to an installed Shopify store: billed by Shopify only, so no email may sell a Stripe purchase (App Store rule 1.2.1). */
  shopifyBilled?: boolean;
  /** Replied to one of our emails (email_replied event): talking to a human now, marketing drips stop. */
  replied?: boolean;
  trialRunId: string | null;
  /** When the $9 "Unlock this pack" was paid (purchased event, key unlock_pack); null/missing = never. */
  unlockBoughtAt?: Date | null;
  /** Has a plan or non-unlock purchase. `paid` is also true for $9-only buyers; the unlock emails use this instead (missing = paid). */
  subscribed?: boolean;
  /** Any non-gift run was ever started in the workspace (even one that failed or is still running). */
  startedRun?: boolean;
  /** Run start refused the free trial (trial_blocked event: used domain / network / device...). */
  trialBlocked?: boolean;
  /** When the trial run finished (completed/partial). Starts the 72h Launch Quarter window. */
  trialCompletedAt: Date | null;
  /** Launch Quarter window start (3rd ready main ad of the first trial run, or its completion if earlier): same rule as
   *  getLaunchOfferReadyAt in ../launch-offer.ts. Missing = falls back to trialCompletedAt. */
  offerReadyAt?: Date | null;
  /** Ready FREE ads of the trial run (locked bonus ads excluded). */
  readyAdCount: number;
  /** At least one ready free ad of the trial run still has its files (unpaid trial files expire). Missing = assume yes. */
  packHasFiles?: boolean;
  /** Downloaded any ad or the ZIP (export_downloaded event). Missing = assume yes. */
  downloaded?: boolean;
  /** AdsWorkspace.trialUsedAt is set: a new free pack can't be started (only a failed pack with 0 ads gives it back). */
  trialUsed?: boolean;
  /** Latest free pack that failed with 0 ready free ads. */
  failedTrialRunId?: string | null;
  failedTrialAt?: Date | null;
  /** Founder extension of the first-month offers (latest AdsEvent offer_extended props.until). */
  offerExtendedUntil?: Date | null;
  /** The workspace already bought the Growth Autopilot first month. */
  autopilotLaunchUsed?: boolean;
  /** Ads downloaded (export_downloaded events), the different days they downloaded on, and the first time. */
  downloadCount?: number;
  downloadDays?: number;
  firstDownloadAt?: Date | null;
  /** Any sign of a rough time (delivery problem, support ticket, "the ads aren't right" answer): never asked for praise. */
  roughSignal?: boolean;
  /** Answered the "How did your ads do?" check-in (proof_checkin_answer event). */
  proofAnswered?: boolean;
  sent: Array<{ kind: string; runId: string | null; at: Date }>;
}

export interface ScheduledEmail {
  kind: ScheduledKind;
  /** Send only inside [from, until): late ticks never send stale emails (e.g. "ends in 24h" after it ended). */
  from: Date;
  until: Date;
}

const H = 3_600_000;
const D = 24 * H;

export const VERIFY_KINDS = ["verify_nudge", "verify_nudge_2"] as const;
/** Emails that carry a fresh verification code (fixed copy, verify link). */
export function isVerifyKind(kind: string): boolean {
  return (VERIFY_KINDS as readonly string[]).includes(kind);
}
export const START_KINDS = ["start_nudge_1h", "start_nudge_1d", "start_nudge_3d"] as const;
export function isStartKind(kind: string): boolean {
  return (START_KINDS as readonly string[]).includes(kind);
}

export function isFreshKind(kind: string): kind is FreshKind {
  return (FRESH_KINDS as readonly string[]).includes(kind);
}

/** Long-tail windows, in days after the trial finished: [fromDay, fromDay + days). */
export const LONG_TAIL: ReadonlyArray<{ kind: ScheduledKind; day: number; days: number }> = [
  { kind: "day10_free_ads", day: 10, days: 2 },
  // day14_tip and day21_examples left the schedule 1 Dec 2026 (0 clicks from 32 sends: pitches and tips don't get read;
  // a new ad made for them does). The kinds stay valid for the emails already sent.
  { kind: "day30_checkin", day: 30, days: 2 },
  // Monthly "Ozzy made you a new ad" (6 of them, then it stops). 3-day windows: the engine first makes the ad.
  ...FRESH_KINDS.map((kind, i) => ({ kind, day: 60 + 30 * i, days: 3 })),
];

/**
 * The first "Ozzy made you a new ad" (fresh_m1) goes out early, at day 12, to users who opened their free ads (owner OK
 * 1 Dec 2026; it used to be day 60, so nobody had ever got one). People whose day 12 already passed get it once, spread
 * over `spreadHours` after `start` (the same way free_ads_ways was rolled out). Only trials finished on/after `since`.
 */
export const FRESH_EARLY = { day: 12, days: 3, start: new Date("2026-12-02T14:00:00.000Z"), spreadHours: 9, since: new Date("2026-10-01T07:00:00.000Z") };

/** The early window for fresh_m1, or null when this user keeps the regular day-60 slot (never downloaded, or an old trial). */
export function freshEarlyWindow(c: Pick<LifecycleCandidate, "userId" | "trialCompletedAt" | "downloaded">): { from: Date; until: Date } | null {
  const t = c.trialCompletedAt;
  if (!t || t < FRESH_EARLY.since || c.downloaded === false) return null;
  const from = new Date(Math.max(t.getTime() + FRESH_EARLY.day * D, FRESH_EARLY.start.getTime() + spreadSlot(c.userId, FRESH_EARLY.spreadHours) * H));
  return { from, until: new Date(from.getTime() + FRESH_EARLY.days * D) };
}

/**
 * free_ads_ways (one-off): users who signed up before this instant get it once; later sign-ups get day10_free_ads.
 * Each user's send time is spread over SPREAD_H after the start (hash of the user id), so it trickles out over ~2 days.
 * Override with LIFECYCLE_FREE_ADS_WAYS_START (ISO) if the deploy lands much later.
 */
export const FREE_ADS_WAYS = { start: new Date("2026-11-10T00:00:00Z"), spreadHours: 48, openDays: 14 };
export function freeAdsWaysStart(env: string | undefined = typeof process !== "undefined" ? process.env.LIFECYCLE_FREE_ADS_WAYS_START : undefined): Date {
  const d = env ? new Date(env) : null;
  return d && Number.isFinite(d.getTime()) ? d : FREE_ADS_WAYS.start;
}
/** Deterministic 0..n-1 from a string (FNV-1a). */
export function spreadSlot(id: string, n: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return h % n;
}
/**
 * Frequency cap shared by BOTH sequences (trial lifecycle + Studio drip): at most 1 lifecycle email per 24h per user.
 * Exempt: transactional emails (below) and the trial's real-deadline last_chance / ads-ready notice.
 */
export const MIN_GAP_MS = 24 * H;
/** Sends that never count toward (nor wait for) the 24h cap: verify codes, "your video is ready", invite reward. */
export const TRANSACTIONAL_KINDS: ReadonlySet<string> = new Set(["verify_nudge", "verify_nudge_2", "studio_ready", "studio_invite_reward", "unlock_thanks"]);
/** Unlock-buyer emails: a $9-only buyer (paid by `paid`) still gets them until they subscribe. */
const UNLOCK_EMAILS: ReadonlySet<string> = new Set(["unlock_thanks", "unlock_day3", "unlock_day7"]);
export const UNLOCK_THANKS_OPEN_MS = 12 * H;
/** founder_note: sent this long after ads_ready went out; not later than openMs after it (missed = never). */
export const FOUNDER_NOTE = { delayMs: 10 * 60_000, openMs: 20 * H, quietMs: 2 * H };
/** Kinds founder_note doesn't wait for (it follows ads_ready by design). */
const FOUNDER_IGNORES: ReadonlySet<string> = new Set(["ads_ready", "founder_note"]);

/** Last non-transactional lifecycle email (any sequence), ms epoch; 0 = none. */
export function lastCappedSendAt(sent: ReadonlyArray<{ kind: string; at: Date }>): number {
  return sent.reduce((m, s) => (TRANSACTIONAL_KINDS.has(s.kind) ? m : Math.max(m, s.at.getTime())), 0);
}

// Test / internal addresses never get lifecycle email: our own domain, Resend test sinks, e2e accounts, and
// LIFECYCLE_EXCLUDE (comma-separated emails, e.g. the owner's personal accounts).
const TEST_RE = /(^e2e[-+].*@|^ngrout70|^sold@nolangrout\.com$|^meta-reviewer|@(?:[a-z0-9-]+\.)*(?:get)?komendly\.com$|@prestyj\.com$|^integration-testing@zapier\.com$|@resend\.dev$|\.test$)/i; // @getkomendly.com = our own sending domain (platform-review and funnel-test accounts live there); subdomains too (Shopify review account @shopify.users.komendly.com); @prestyj.com = the owner's company (Shopify test store)
export function isTestEmail(email: string, exclude: string | undefined = typeof process !== "undefined" ? process.env.LIFECYCLE_EXCLUDE : undefined): boolean {
  const e = email.trim().toLowerCase();
  if (TEST_RE.test(e)) return true;
  return (exclude ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).includes(e);
}

/** Why a user gets no lifecycle email at all (null = eligible). */
export function suppressedReason(c: LifecycleCandidate): "test_user" | "shopify_billed" | "paid" | "unsubscribed" | null {
  if (isTestEmail(c.email)) return "test_user";
  if (c.shopifyBilled) return "shopify_billed";
  if (c.paid) return "paid";
  if (c.unsubscribed) return "unsubscribed";
  return null;
}

/** Kinds a paid user may still get (everything else stops once they pay). */
const PAID_OK: ReadonlySet<string> = new Set(["free_ads_ways"]);

/** No free pack made or running, and a new free pack can be started (a failed/canceled run doesn't count as started). */
export function notStarted(c: Pick<LifecycleCandidate, "startedRun" | "trialBlocked" | "trialRunId" | "trialUsed">): boolean {
  return !c.startedRun && !c.trialBlocked && !c.trialRunId && !c.trialUsed;
}

/** The trial pack's files are gone (expired unpaid trial assets): emails must not say the ads are waiting. */
export function packFilesGone(c: Pick<LifecycleCandidate, "trialRunId" | "readyAdCount" | "packHasFiles">): boolean {
  return Boolean(c.trialRunId) && c.readyAdCount > 0 && c.packHasFiles === false;
}

/** An ads user (not only a testimonials account that happens to own a workspace). */
function isAdsUser(c: LifecycleCandidate): boolean {
  return c.adsSignup || Boolean(c.trialRunId) || c.paid;
}

export function scheduleFor(c: LifecycleCandidate, start: Date = freeAdsWaysStart()): ScheduledEmail[] {
  const out: ScheduledEmail[] = [];
  const at = (base: Date, h: number) => new Date(base.getTime() + h * H);
  if (!c.emailVerifiedAt && c.adsSignup) {
    out.push({ kind: "verify_nudge", from: at(c.signedUpAt, 1), until: at(c.signedUpAt, 24) });
    out.push({ kind: "verify_nudge_2", from: at(c.signedUpAt, 24), until: at(c.signedUpAt, 72) });
  }
  // Real deadline, one 6h window: ahead of the regular drips so they don't take its slot under the 24h cap.
  if (cyberWeekAudience(c)) out.push({ kind: "cyber_week_last_day", from: CYBER_WEEK_LAST_DAY.from, until: CYBER_WEEK_LAST_DAY.until });
  // Free pack failed with 0 ready ads and nothing else is running: plain "we couldn't read your site" ~1h later
  // (the "try again" line only when the free pack was given back, i.e. trialUsed is false).
  const f = c.failedTrialAt;
  if (f && !c.paid && !c.startedRun && !c.trialBlocked && !c.trialRunId) out.push({ kind: "pack_failed", from: at(f, 1), until: at(f, 24) });
  // Verified but never started their free ads (and the trial wasn't refused): nudge from the verification time,
  // or from the failure when their only free pack failed (pack_failed takes the 1h slot).
  const v = c.emailVerifiedAt && f && f > c.emailVerifiedAt ? f : c.emailVerifiedAt;
  if (v && c.adsSignup && !c.paid && notStarted(c)) {
    out.push({ kind: "start_nudge_1h", from: at(v, 1), until: at(v, 24) });
    out.push({ kind: "start_nudge_1d", from: at(v, 24), until: at(v, 48) });
    out.push({ kind: "start_nudge_3d", from: at(v, 72), until: at(v, 96) });
  }
  const t = c.trialCompletedAt;
  if (t && c.trialRunId) {
    const close = LAUNCH_QUARTER.windowHours;
    // Offer emails follow the Launch Quarter window (opens at the 3rd ready ad), not run completion.
    const w = offerWindowStart(c) ?? t;
    if (c.readyAdCount > 0) out.push({ kind: "ads_ready", from: t, until: at(t, 12) });
    // Only after ads_ready really went out (its send time, not the schedule).
    const readySent = c.sent.find((s) => s.kind === "ads_ready");
    if (c.readyAdCount > 0 && readySent) {
      const r = readySent.at.getTime();
      out.push({ kind: "founder_note", from: new Date(r + FOUNDER_NOTE.delayMs), until: new Date(r + FOUNDER_NOTE.openMs) });
    }
    out.push({ kind: "how_to_run", from: at(w, 24), until: at(w, close - 30) });
    // A founder extension moves the real deadline: the "time left" emails follow it, and day 7 ("the offer has ended") waits for it.
    // 26 Dec 2026: a customer whose price was extended to 5 Jan was told "about 2 hours left".
    const ends = new Date(Math.max(at(w, close).getTime(), c.offerExtendedUntil?.getTime() ?? 0));
    out.push({ kind: "offer_24h", from: at(ends, -24), until: at(ends, -4) });
    out.push({ kind: "last_chance", from: at(ends, -2), until: ends });
    const d7 = new Date(Math.max(at(t, 7 * 24).getTime(), c.offerExtendedUntil?.getTime() ?? 0));
    out.push({ kind: "day7_downsell", from: d7, until: at(d7, 24) });
    for (const l of LONG_TAIL) {
      const early = l.kind === "fresh_m1" ? freshEarlyWindow(c) : null;
      out.push(early ? { kind: l.kind, ...early } : { kind: l.kind, from: at(t, l.day * 24), until: at(t, (l.day + l.days) * 24) });
    }
  }
  // $9 buyers who have not subscribed: thanks within ~10 min (next engine tick), then a day-3 and a day-7 follow-up.
  if (c.unlockBoughtAt) {
    const b = c.unlockBoughtAt;
    out.push({ kind: "unlock_thanks", from: b, until: new Date(b.getTime() + UNLOCK_THANKS_OPEN_MS) });
    out.push({ kind: "unlock_day3", from: at(b, 72), until: at(b, 96) });
    out.push({ kind: "unlock_day7", from: at(b, 168), until: at(b, 192) });
  }
  if (c.signedUpAt < start && isAdsUser(c) && (c.emailVerifiedAt || c.paid)) {
    out.push({ kind: "free_ads_ways", from: new Date(start.getTime() + spreadSlot(c.userId, FREE_ADS_WAYS.spreadHours) * H), until: new Date(start.getTime() + FREE_ADS_WAYS.openDays * D) });
  }
  // Last on purpose: every other email goes first. The check-in only ever fills a free slot (and a 48h one, see pickDue).
  out.push(...proofCheckinWindows(c));
  return out;
}

/** day10_free_ads and free_ads_ways carry the same news: whichever goes first replaces the other. */
const SAME_NEWS: Record<string, string> = { day10_free_ads: "free_ads_ways", free_ads_ways: "day10_free_ads", start_nudge_1h: "pack_failed" };

function alreadySent(c: LifecycleCandidate, kind: string): boolean {
  const twin = SAME_NEWS[kind];
  return c.sent.some((s) => s.kind === kind || (twin !== undefined && s.kind === twin));
}

/** Don't announce free_ads_ways while the 72h launch offer sequence is running (it waits until after). */
function inOfferSequence(c: LifecycleCandidate, now: Date): boolean {
  const t = offerWindowStart(c);
  return Boolean(t && c.trialRunId && now.getTime() >= t.getTime() && now.getTime() < t.getTime() + LAUNCH_QUARTER.windowHours * H);
}

/** When the Launch Quarter window opened for this candidate (null = no finished trial yet). */
export function offerWindowStart(c: Pick<LifecycleCandidate, "offerReadyAt" | "trialCompletedAt">): Date | null {
  return c.offerReadyAt ?? c.trialCompletedAt;
}

/** Why this user gets no email of `kind` (null = eligible). */
export function suppressedFor(c: LifecycleCandidate, kind: string): "test_user" | "shopify_billed" | "paid" | "unsubscribed" | "replied" | null {
  const why = suppressedReason(c);
  if (UNLOCK_EMAILS.has(kind)) {
    // Subscribers (the upsell taken) get no more; a $9-only buyer is "paid" for the other kinds but not for these.
    const w = isTestEmail(c.email) ? "test_user" : c.shopifyBilled ? "shopify_billed" : c.unsubscribed ? "unsubscribed" : (c.subscribed ?? c.paid) ? "paid" : null;
    return w ?? (c.replied && !TRANSACTIONAL_KINDS.has(kind) ? "replied" : null);
  }
  const base = why === "paid" && PAID_OK.has(kind) ? (c.unsubscribed ? "unsubscribed" : null) : why;
  // Replied: only transactional emails (verify codes...) keep going.
  return base ?? (c.replied && !TRANSACTIONAL_KINDS.has(kind) ? "replied" : null);
}

/**
 * Grace for emails whose whole window was lost to the shared 24h gap (other emails took every slot): they may still go
 * at the next free slot up to GRACE_MS after the window closed. Only kinds whose copy stays true when late (no
 * countdowns, no "an hour ago"); a window missed for any other reason (downtime, suppression) stays missed.
 */
export const GRACE_MS = 48 * H;
export const GRACE_KINDS: ReadonlySet<string> = new Set(["day7_downsell", "day10_free_ads", "day14_tip", "day21_examples", "day30_checkin", "unlock_day3", "unlock_day7", "proof_checkin_d7"]);

/** Every moment of [from, until) was within MIN_GAP_MS after some capped send. */
export function windowLostToGap(sent: ReadonlyArray<{ kind: string; at: Date }>, from: Date, until: Date): boolean {
  const times = sent.filter((s) => !TRANSACTIONAL_KINDS.has(s.kind)).map((s) => s.at.getTime()).sort((a, b) => a - b);
  let covered = from.getTime();
  for (const t of times) {
    if (t > covered) break;
    covered = Math.max(covered, t + MIN_GAP_MS);
    if (covered >= until.getTime()) return true;
  }
  return false;
}

/** Kinds that never wait for the 24h gap (they still count toward it). */
const GAP_EXEMPT: ReadonlySet<string> = new Set(["last_chance", "ads_ready", "pack_failed"]);

/** The one email to send now, or null. */
export function dueEmail(c: LifecycleCandidate, now: Date, start: Date = freeAdsWaysStart()): ScheduledEmail | null {
  const schedule = scheduleFor(c, start);
  return pickDue(c, now, schedule, false) ?? pickDue(c, now, schedule, true);
}

/** `late` = second pass: only GRACE_KINDS whose window closed less than GRACE_MS ago and was lost to the gap. */
function pickDue(c: LifecycleCandidate, now: Date, schedule: ScheduledEmail[], late: boolean): ScheduledEmail | null {
  const lastSent = lastCappedSendAt(c.sent);
  for (const s of schedule) {
    if (suppressedFor(c, s.kind) || alreadySent(c, s.kind) || now < s.from) continue;
    if (late ? !GRACE_KINDS.has(s.kind) || now < s.until || now.getTime() >= s.until.getTime() + GRACE_MS || !windowLostToGap(c.sent, s.from, s.until) : now >= s.until) continue;
    if (s.kind === "free_ads_ways" && inOfferSequence(c, now)) continue;
    if (s.kind === "cyber_week_last_day" && !cyberWeekWindowOpen(now)) continue;
    if (s.kind === "founder_note") {
      // Exempt from the 24h cap (it follows ads_ready), but never within quietMs of any other lifecycle email.
      const other = c.sent.reduce((m, x) => (TRANSACTIONAL_KINDS.has(x.kind) || FOUNDER_IGNORES.has(x.kind) ? m : Math.max(m, x.at.getTime())), 0);
      if (now.getTime() - other < FOUNDER_NOTE.quietMs) continue;
      return s;
    }
    if (s.kind.startsWith("proof_checkin") && now.getTime() - lastSent < PROOF_CHECKIN.minGapMs) continue;
    if (!GAP_EXEMPT.has(s.kind) && now.getTime() - lastSent < MIN_GAP_MS) continue;
    return s;
  }
  return null;
}

/** The next not-yet-sent email in the future (admin preview). */
export function nextEmail(c: LifecycleCandidate, now: Date, start: Date = freeAdsWaysStart()): ScheduledEmail | null {
  return scheduleFor(c, start).find((s) => !suppressedFor(c, s.kind) && !alreadySent(c, s.kind) && s.from > now) ?? null;
}

export type ScheduleStatus = "sent" | "due" | "upcoming" | "missed" | "suppressed";
/** Full per-user schedule with a status per kind (admin view). */
export function scheduleStatus(c: LifecycleCandidate, now: Date, start: Date = freeAdsWaysStart()): Array<ScheduledEmail & { status: ScheduleStatus; sentAt: Date | null }> {
  const due = dueEmail(c, now, start);
  return scheduleFor(c, start).map((s) => {
    const sent = c.sent.find((x) => x.kind === s.kind);
    const status: ScheduleStatus = sent ? "sent" : suppressedFor(c, s.kind) || alreadySent(c, s.kind) ? "suppressed" : due?.kind === s.kind ? "due" : s.from > now ? "upcoming" : now >= s.until ? "missed" : "upcoming";
    return { ...s, status, sentAt: sent?.at ?? null };
  });
}

/** refreshed_pack: one per run. */
export function refreshedPackAllowed(c: LifecycleCandidate, runId: string): boolean {
  return !suppressedReason(c) && !c.replied && !c.sent.some((s) => s.kind === "refreshed_pack" && s.runId === runId);
}

/** Kinds built around the user's own best ready ad (hero image at the top). */
export const BEST_AD_KINDS: ReadonlySet<LifecycleKind> = new Set(["ads_ready", "how_to_run", "offer_24h", "last_chance", "day7_downsell"]);

export interface RankableAd {
  index: number;
  kind: string;
  qcReport: unknown;
  qcAttempts: number;
  hasImage: boolean;
}

/** Ready static ads with an image, best first: QC passed, fewest failed checks, fewest QC attempts, then run order. Replaced ads are dropped. */
export function rankAdsForEmail<T extends RankableAd>(ads: readonly T[]): T[] {
  const qc = (a: T) => (a.qcReport && typeof a.qcReport === "object" ? (a.qcReport as Record<string, unknown>) : {});
  const failed = (a: T) => {
    const checks = qc(a).checks;
    return Array.isArray(checks) ? checks.filter((c) => c && typeof c === "object" && (c as Record<string, unknown>).pass === false).length : 0;
  };
  return ads
    .filter((a) => a.kind === "static" && a.hasImage && !qc(a).replacedBy)
    .map((a) => ({ a, pass: qc(a).pass === false ? 1 : 0, f: failed(a) }))
    .sort((x, y) => x.pass - y.pass || x.f - y.f || x.a.qcAttempts - y.a.qcAttempts || x.a.index - y.a.index)
    .map((x) => x.a);
}
