// Growth system #5 "review_gifts": a short testimonial-style video made from ONE real customer review that the business
// published on its OWN website (schema.org Review JSON-LD or an on-page testimonial quote with a named author). No
// third-party review sites are read or scraped (no Google Maps/Yelp), reviews are never invented or reworded: the video
// speaks a verbatim excerpt (whole sentences) and the gift page names the reviewer as published and says it's an AI
// source. DEFAULT gift ($0): an animated review-quote video the engine renders itself (AdJob review_quote_video: sharp +
// ffmpeg, no paid provider), capped by REVIEW_GIFT_DAILY_CAP (default 3, max 10: engine time only). OPTIONAL paid gift:
// an AI presenter through the testimonial pipeline (~$2.10 FAL), only when REVIEW_GIFT_PRESENTER_DAILY_CAP > 0
// (default 0 = never creates FAL jobs, hard max 5). Both caps are env-only: nothing (AI included) raises them at runtime.
import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { TESTIMONIAL_JOB_TYPE, type TestimonialJobPayload } from "../../src/lib/testimonial/contracts";
import { REVIEW_QUOTE_JOB_TYPE, type ReviewQuotePayload } from "../../src/lib/kly/review-video";
import { domainOfUrl } from "../../src/lib/ads/outbound/policy";
import { extractReviews, pickReview, reviewPages, themeColor } from "../../src/lib/kly/review-finder";
// Pure finder/excerpt logic lives in src/lib/kly/review-finder.ts (shared with the web /tools/review-video-ad).
export { extractReviews, pickReview, REVIEW_MAX_WORDS, reviewPages, spokenExcerpt, themeColor, validAuthor, type ReviewCandidate } from "../../src/lib/kly/review-finder";
import { recordSystemRun, systemEnabled } from "../../src/lib/growth/systems";
import type { Db } from "./db";
import type { PageFetcher } from "./finder";
import { GIFT_PRIORITY, senderWorkspace } from "./hook";
import { errMsg, log } from "./log";
import { addCost, dayStart } from "./settings";
import { SYSTEM_EVENTS, systemEvent } from "./growth";
import { safeFetch } from "../../engine/src/net/ssrf";

export const REVIEW_SYSTEM = "review_gifts" as const;
/** Lead status while its review video renders (not sendable, not in the classic gift queue). */
export const REVIEW_VIDEO_STATUS = "review_video";
/** $0 quote videos (engine CPU only). */
export const HARD_MAX_REVIEW_GIFTS_PER_DAY = 10;
export const DEFAULT_REVIEW_GIFTS_PER_DAY = 3;
/** Paid AI-presenter videos (~$2.10 each): off unless the founder sets the env cap. */
export const HARD_MAX_PRESENTER_PER_DAY = 5;
export const DEFAULT_PRESENTER_PER_DAY = 0;
export const SCAN_PER_CYCLE = 8;
export const REVIEW_TARGET_SECONDS = 15;
export const REVIEW_STUCK_MS = 3 * 3_600_000;
/** Estimated vendor cost of one PRESENTER video: one ~15 s Happy Horse 720p take at $0.14/s (engine testimonial/models.ts). */
export const EST_REVIEW_VIDEO_MICROS = REVIEW_TARGET_SECONDS * 140_000;

// ---------------------------------------------------------------------------
// Pure parsing / selection (unit-tested)

function envCap(raw: string | undefined, def: number, max: number): number {
  const n = raw?.trim() ? Number(raw) : def;
  if (!Number.isFinite(n)) return def;
  return Math.max(0, Math.min(max, Math.floor(n)));
}
/** Daily $0 quote-video cap (env only), clamped to [0, 10]. */
export function reviewGiftCap(env: NodeJS.ProcessEnv = process.env): number {
  return envCap(env.REVIEW_GIFT_DAILY_CAP, DEFAULT_REVIEW_GIFTS_PER_DAY, HARD_MAX_REVIEW_GIFTS_PER_DAY);
}
/** Daily PAID presenter-video cap (env only), default 0 = off, clamped to [0, 5]. */
export function presenterCap(env: NodeJS.ProcessEnv = process.env): number {
  return envCap(env.REVIEW_GIFT_PRESENTER_DAILY_CAP, DEFAULT_PRESENTER_PER_DAY, HARD_MAX_PRESENTER_PER_DAY);
}

/** Deterministic actor for a lead (same lead -> same presenter across retries). */
export function pickActorIndex(leadId: string, n: number): number {
  return n <= 0 ? -1 : createHash("sha256").update(leadId).digest().readUInt32BE(0) % n;
}

export function videosLeft(cap: number, startedToday: number): number {
  return Math.max(0, cap - startedToday);
}

// ---------------------------------------------------------------------------
// Cycle

const defaultPage: PageFetcher = async (url, signal) => {
  try {
    const r = await safeFetch(url, { maxBytes: 3 * 1024 * 1024, timeoutMs: 15_000, signal });
    return r.status < 400 && /html|text/i.test(r.contentType) ? { url: r.url, html: r.body.toString("utf8") } : null;
  } catch {
    return null;
  }
};

export interface ReviewDeps {
  db: Db;
  env?: NodeJS.ProcessEnv;
  now: Date;
  /** Sending is live (mailboxes + OUTBOUND_ENABLED + KlySettings.enabled + flag `outbound`): videos only start then. */
  sendingLive: boolean;
  /** Kly spend stop (budget / Codex weekly) or kill switch: no new videos. */
  stop: string | null;
  minScore: number;
  fetchPage?: PageFetcher;
}

export interface ReviewCycle {
  scanned: number;
  found: number;
  started: number;
  ready: number;
  failed: number;
}

/** Find a review on qualified leads' own sites; claim the lead for this system. */
async function scan(d: ReviewDeps, r: ReviewCycle): Promise<void> {
  const { db } = d;
  const leads = await db.outboundLead.findMany({
    where: { status: "found", giftId: null, giftToken: null, system: null, systemData: { equals: Prisma.DbNull }, purgedAt: null, email: { not: "" }, OR: [{ score: null }, { score: { gte: d.minScore } }], NOT: { emailCheck: "invalid" } },
    orderBy: [{ score: "desc" }, { createdAt: "desc" }],
    take: SCAN_PER_CYCLE,
  });
  const fetchPage = d.fetchPage ?? defaultPage;
  const noReviewIds: string[] = [];
  for (const lead of leads) {
    r.scanned++;
    let pick: ReturnType<typeof pickReview> = null;
    let brandColor: string | null = null;
    try {
      const home = await fetchPage(lead.website);
      if (home) {
        brandColor = themeColor(home.html);
        const all = extractReviews(home.html, home.url);
        const pages = reviewPages(home.url, home.html);
        const extra = await Promise.all(pages.map((p) => fetchPage(p)));
        for (const page of extra) {
          if (page && domainOfUrl(page.url) === lead.domain) all.push(...extractReviews(page.html, page.url));
        }
        pick = pickReview(all);
      }
    } catch (e) {
      log("warn", "kly review scan failed", { leadId: lead.id, error: errMsg(e) });
    }
    if (!pick) {
      noReviewIds.push(lead.id);
      continue;
    }
    const token = randomBytes(12).toString("base64url");
    const claimed = await db.$transaction(async (tx) => {
      const c = await tx.outboundLead.updateMany({ where: { id: lead.id, status: "found", giftId: null, giftToken: null, system: null }, data: { system: REVIEW_SYSTEM, status: REVIEW_VIDEO_STATUS, giftToken: token, systemData: { reviewScan: "found", reviewerName: pick.author, at: d.now.toISOString() } } });
      if (c.count !== 1) return false;
      await tx.klyReviewGift.create({ data: { leadId: lead.id, token, businessName: lead.businessName, reviewerName: pick.author, reviewText: pick.excerpt, fullReview: pick.text.slice(0, 4000), rating: pick.rating, sourceUrl: pick.sourceUrl, brandColor } });
      return true;
    });
    if (claimed) {
      r.found++;
      await systemEvent(db, SYSTEM_EVENTS.lead, REVIEW_SYSTEM, { leadId: lead.id, domain: lead.domain });
    }
  }
  if (noReviewIds.length === 1) {
    await db.outboundLead.update({ where: { id: noReviewIds[0]! }, data: { systemData: { reviewScan: "none", at: d.now.toISOString() } } });
  } else if (noReviewIds.length > 1) {
    await db.outboundLead.updateMany({ where: { id: { in: noReviewIds } }, data: { systemData: { reviewScan: "none", at: d.now.toISOString() } } });
  }
}

/** Which kind the next video is (pure): the paid presenter only while its own cap (default 0) has room. */
export function nextKind(presenterLeft: number): "quote" | "presenter" {
  return presenterLeft > 0 ? "presenter" : "quote";
}

/** Start capped videos: $0 engine quote videos by default; paid presenter videos only under REVIEW_GIFT_PRESENTER_DAILY_CAP. */
async function start(d: ReviewDeps, r: ReviewCycle): Promise<void> {
  const { db } = d;
  const today = { startedAt: { gte: dayStart(d.now) } };
  const [startedToday, presentersToday] = await Promise.all([db.klyReviewGift.count({ where: today }), db.klyReviewGift.count({ where: { ...today, kind: "presenter" } })]);
  const left = videosLeft(reviewGiftCap(d.env), startedToday);
  if (left === 0) return;
  let presenterLeft = videosLeft(presenterCap(d.env), presentersToday);
  const gifts = await db.klyReviewGift.findMany({ where: { status: "pending" }, orderBy: { createdAt: "asc" }, take: left });
  if (!gifts.length) return;
  const leadIds = [...new Set(gifts.map((g) => g.leadId))];
  const leads = await db.outboundLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, domain: true } });
  const domainByLead = new Map(leads.map((l) => [l.id, l.domain]));
  let presenterCache: Promise<{ sender: Awaited<ReturnType<typeof senderWorkspace>>; actors: Array<{ id: string; voiceId: string | null }> }> | null = null;
  const loadPresenter = () => (presenterCache ??= Promise.all([
    senderWorkspace(db, d.env),
    db.falActor.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { id: true, voiceId: true } }),
  ]).then(([sender, actors]) => ({ sender, actors })));
  for (const g of gifts) {
    const kind = nextKind(presenterLeft);
    const ok = kind === "presenter" ? await startPresenter(d, g, loadPresenter, domainByLead) : await startQuote(d, g, domainByLead);
    if (ok) {
      r.started++;
      if (kind === "presenter") presenterLeft--;
    }
  }
}

type GiftRow = NonNullable<Awaited<ReturnType<Db["klyReviewGift"]["findFirst"]>>>;

/** $0: the engine draws the quote video itself (AdJob review_quote_video). */
async function startQuote(d: ReviewDeps, g: GiftRow, domainByLead?: Map<string, string>): Promise<boolean> {
  const domain = domainByLead ? domainByLead.get(g.leadId) : (await d.db.outboundLead.findUnique({ where: { id: g.leadId }, select: { domain: true } }))?.domain;
  return d.db.$transaction(async (tx) => {
    const c = await tx.klyReviewGift.updateMany({ where: { id: g.id, status: "pending" }, data: { status: "generating", kind: "quote", startedAt: d.now } });
    if (c.count !== 1) return false;
    const payload: ReviewQuotePayload = { giftId: g.id, businessName: g.businessName.slice(0, 120), domain: domain ?? new URL(g.sourceUrl).hostname, reviewerName: g.reviewerName.slice(0, 60), quote: g.reviewText.slice(0, 600), rating: g.rating && g.rating >= 1 && g.rating <= 5 ? g.rating : null, brandColor: g.brandColor };
    const job = await tx.adJob.create({ data: { type: REVIEW_QUOTE_JOB_TYPE, payload, priority: GIFT_PRIORITY, maxAttempts: 2 }, select: { id: true } });
    await tx.klyReviewGift.update({ where: { id: g.id }, data: { jobId: job.id } });
    return true;
  });
}

/** PAID (~$2.10, FAL): AI presenter through the testimonial pipeline (sender admin's account, no minutes reserved). */
async function startPresenter(
  d: ReviewDeps,
  g: GiftRow,
  loadPresenter: () => Promise<{ sender: Awaited<ReturnType<typeof senderWorkspace>>; actors: Array<{ id: string; voiceId: string | null }> }>,
  domainByLead?: Map<string, string>,
): Promise<boolean> {
  const { db } = d;
  const { sender, actors } = await loadPresenter();
  if (!sender) throw new Error("kly: no sender workspace (set OUTBOUND_GIFT_WORKSPACE_ID or OUTBOUND_ADMIN_EMAIL)");
  if (!actors.length) return startQuote(d, g, domainByLead);
  const actor = actors[pickActorIndex(g.leadId, actors.length)] ?? actors[0]!;
  return db.$transaction(async (tx) => {
    const c = await tx.klyReviewGift.updateMany({ where: { id: g.id, status: "pending" }, data: { status: "generating", kind: "presenter", startedAt: d.now } });
    if (c.count !== 1) return false;
    const review = await tx.review.create({ data: { userId: sender.userId, businessName: g.businessName.slice(0, 120), reviewerName: g.reviewerName, reviewText: g.fullReview, rating: g.rating ?? 5, source: "review_gift" } });
    const video = await tx.falCompositeVideo.create({
      data: { userId: sender.userId, reviewId: review.id, actorId: actor.id, fullScript: g.reviewText, hookScript: "", testimonialScript: g.reviewText, ctaScript: "", aspectRatio: "9:16", targetDuration: REVIEW_TARGET_SECONDS, voiceId: actor.voiceId ?? "nova", status: "pending", totalClips: 1, minutesReserved: 0, minutesState: "none", scriptSource: "custom" },
    });
    await tx.falClip.create({ data: { compositeVideoId: video.id, clipType: "testimonial", clipIndex: 0, scriptContent: g.reviewText, status: "pending" } });
    // Verbatim review excerpt as the script: the engine never rewrites a customScript.
    const payload: TestimonialJobPayload = { compositeVideoId: video.id, useAIScript: false, customScript: g.reviewText };
    const job = await tx.adJob.create({ data: { type: TESTIMONIAL_JOB_TYPE, payload, priority: GIFT_PRIORITY, maxAttempts: 2 }, select: { id: true } });
    await tx.falCompositeVideo.update({ where: { id: video.id }, data: { jobId: job.id } });
    await tx.klyReviewGift.update({ where: { id: g.id }, data: { reviewId: review.id, videoId: video.id, jobId: job.id } });
    return true;
  });
}

async function failGift(db: Db, g: { id: string; leadId: string }, error: string): Promise<void> {
  await db.klyReviewGift.update({ where: { id: g.id }, data: { status: "failed", error: error.slice(0, 300) } });
  // Back to the classic Kly flow (keeps reviewScan so it isn't scanned again).
  await db.outboundLead.updateMany({ where: { id: g.leadId, status: REVIEW_VIDEO_STATUS }, data: { status: "found", system: null, giftToken: null, systemData: { reviewScan: "failed" } } });
}

/** Rendered videos -> lead ready to send (status ad_made); failed or stuck ones fall back to the classic flow. */
async function sync(d: ReviewDeps, r: ReviewCycle): Promise<void> {
  const { db } = d;
  const gifts = await db.klyReviewGift.findMany({ where: { status: "generating" }, take: 50 });
  if (!gifts.length) return;
  const quoteJobIds = gifts.filter((g) => g.kind === "quote" && g.jobId).map((g) => g.jobId!);
  const presenterVideoIds = gifts.filter((g) => g.kind !== "quote" && g.videoId).map((g) => g.videoId!);
  const [jobs, videos] = await Promise.all([
    quoteJobIds.length ? db.adJob.findMany({ where: { id: { in: quoteJobIds } }, select: { id: true, status: true, lastError: true } }) : Promise.resolve([]),
    presenterVideoIds.length ? db.falCompositeVideo.findMany({ where: { id: { in: presenterVideoIds } }, select: { id: true, status: true, finalVideoUrl: true, costMicros: true, errorMessage: true } }) : Promise.resolve([]),
  ]);
  const jobById = new Map(jobs.map((j) => [j.id, j]));
  const videoById = new Map(videos.map((v) => [v.id, v]));
  const readyQuoteGiftIds: string[] = [];
  const readyQuoteLeadIds: string[] = [];
  const readyQuoteEvents: Array<{ leadId: string; kind: "quote"; costMicros: number }> = [];
  for (const g of gifts) {
    if (g.kind === "quote") {
      const job = g.jobId ? jobById.get(g.jobId) ?? null : null;
      if (g.videoKey) {
        readyQuoteGiftIds.push(g.id);
        readyQuoteLeadIds.push(g.leadId);
        readyQuoteEvents.push({ leadId: g.leadId, kind: "quote", costMicros: 0 });
        r.ready++;
      } else if (!job || job.status === "dead" || job.status === "canceled" || (g.startedAt && d.now.getTime() - g.startedAt.getTime() > REVIEW_STUCK_MS)) {
        await failGift(db, g, job?.lastError ?? (job ? `quote video ${job.status}` : "job missing"));
        r.failed++;
      }
      continue;
    }
    const v = g.videoId ? videoById.get(g.videoId) ?? null : null;
    if (v?.status === "completed" && v.finalVideoUrl) {
      await db.klyReviewGift.update({ where: { id: g.id }, data: { status: "ready", videoUrl: v.finalVideoUrl, costMicros: v.costMicros, readyAt: d.now } });
      await db.outboundLead.updateMany({ where: { id: g.leadId, status: REVIEW_VIDEO_STATUS }, data: { status: "ad_made", qualityNotes: "review video gift", error: null } });
      await addCost(db, g.leadId, v.costMicros, d.now);
      await systemEvent(db, SYSTEM_EVENTS.gift, REVIEW_SYSTEM, { leadId: g.leadId, kind: "presenter", costMicros: Number(v.costMicros) });
      r.ready++;
    } else if (!v || v.status === "failed" || (g.startedAt && d.now.getTime() - g.startedAt.getTime() > REVIEW_STUCK_MS)) {
      if (v?.costMicros) await addCost(db, g.leadId, v.costMicros, d.now);
      await failGift(db, g, v?.errorMessage ?? (v ? "video stuck" : "video missing"));
      r.failed++;
    }
  }
  if (readyQuoteGiftIds.length === 1) {
    await db.klyReviewGift.update({ where: { id: readyQuoteGiftIds[0]! }, data: { status: "ready", readyAt: d.now, costMicros: 0 } });
    await db.outboundLead.updateMany({ where: { id: readyQuoteLeadIds[0]!, status: REVIEW_VIDEO_STATUS }, data: { status: "ad_made", qualityNotes: "review quote video gift", error: null } });
    await systemEvent(db, SYSTEM_EVENTS.gift, REVIEW_SYSTEM, readyQuoteEvents[0]!);
  } else if (readyQuoteGiftIds.length > 1) {
    await Promise.all([
      db.klyReviewGift.updateMany({ where: { id: { in: readyQuoteGiftIds } }, data: { status: "ready", readyAt: d.now, costMicros: 0 } }),
      db.outboundLead.updateMany({ where: { id: { in: readyQuoteLeadIds }, status: REVIEW_VIDEO_STATUS }, data: { status: "ad_made", qualityNotes: "review quote video gift", error: null } }),
      ...readyQuoteEvents.map((ev) => systemEvent(db, SYSTEM_EVENTS.gift, REVIEW_SYSTEM, ev)),
    ]);
  }
}

/** One review_gifts cycle. Kill switch first; heartbeat always (outputs = leads found + videos ready + emails sent). */
export async function reviewGiftsCycle(d: ReviewDeps, sentSinceLast: number): Promise<ReviewCycle | null> {
  if (!(await systemEnabled(d.db, REVIEW_SYSTEM))) return null;
  const r: ReviewCycle = { scanned: 0, found: 0, started: 0, ready: 0, failed: 0 };
  try {
    await sync(d, r);
    if (!d.stop) {
      // Only look for more while the pipeline is short (a couple of days of the cap).
      const pending = await d.db.klyReviewGift.count({ where: { status: "pending" } });
      if (pending < Math.max(2, reviewGiftCap(d.env) * 2)) await scan(d, r);
      if (d.sendingLive) await start(d, r);
    }
    await recordSystemRun(d.db, REVIEW_SYSTEM, { ok: true, outputs: r.found + r.ready + sentSinceLast }, d.now);
    return r;
  } catch (e) {
    await recordSystemRun(d.db, REVIEW_SYSTEM, { ok: false, outputs: r.found + r.ready + sentSinceLast, error: errMsg(e) }, d.now);
    throw e;
  }
}
