// Server side of /tools/review-video-ad: SSRF-safe site read, review find, limits, one $0 review_quote_video AdJob,
// status, and linking the video to a workspace after sign-up. Never creates testimonial/FAL jobs or calls a paid provider.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/ads/abuse";
import { trackAdsEvent } from "@/lib/ads/events";
import { systemEnabled } from "@/lib/growth/systems";
import { hashIp } from "@/lib/growth/free-tools-server";
import { domainOfUrl } from "@/lib/ads/outbound/policy";
import { assertPublicHttpsUrl, BlockedUrlError } from "@/lib/ops/security/url-guard";
import { businessNameFrom, extractReviews, pickReview, reviewPages, themeColor } from "@/lib/kly/review-finder";
import { REVIEW_QUOTE_JOB_TYPE, buildReviewToolPayload, parseReviewToolPayload, ReviewToolResultSchema, type ReviewQuotePayload } from "@/lib/kly/review-video";
import {
  REVIEW_TOOL_FINDS_PER_IP_PER_HOUR, REVIEW_TOOL_PER_IP_PER_DAY, REVIEW_TOOL_SLUG, checkPastedReview, isToolJobId, isToolToken, normalizeSite,
  parseToolCookie, reviewToolDailyCap, reviewToolStatus, startOfUtcDay, type ReviewToolErrorCode, type ReviewToolRequest, type ReviewToolStatus,
} from "@/lib/growth/review-video-tool";

/** Kill switch sys_review_video_tool (missing row = OFF). */
export const reviewToolEnabled = () => systemEnabled(prisma, "review_video_tool");

/** Below trial packs (0), above Kly gifts (-5): a visitor is waiting on the page. */
const TOOL_PRIORITY = -1;
const PAGE_MAX_BYTES = 2 * 1024 * 1024;
const PAGE_TIMEOUT_MS = 8_000;

const resolve = async (h: string) => (await lookup(h, { all: true })).map((a) => a.address);

/** SSRF-safe GET of an HTML page: every redirect hop checked (public https only), size and time capped. */
export async function fetchPublicHtml(url: string): Promise<{ url: string; html: string } | null> {
  let current = url;
  for (let hop = 0; hop <= 4; hop++) {
    const u = await assertPublicHttpsUrl(current, resolve).catch(() => null);
    if (!u) return null;
    const res = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(PAGE_TIMEOUT_MS), headers: { "User-Agent": "Mozilla/5.0 (compatible; KomendlyBot/1.0; +https://www.komendly.com)", Accept: "text/html,application/xhtml+xml" } }).catch(() => null);
    if (!res) return null;
    const cancelBody = () => { void res.body?.cancel().catch(() => undefined); };
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      cancelBody();
      // http redirects are upgraded: the guard only allows https.
      current = new URL(loc, current).toString().replace(/^http:/i, "https:");
      continue;
    }
    if (res.status >= 400 || !/html|text/i.test(res.headers.get("content-type") ?? "") || Number(res.headers.get("content-length") ?? 0) > PAGE_MAX_BYTES) {
      cancelBody();
      return null;
    }
    try {
      const chunks: Uint8Array[] = [];
      let total = 0;
      if (res.body) for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
        total += c.byteLength;
        if (total > PAGE_MAX_BYTES) throw new BlockedUrlError("too large");
        chunks.push(c);
      }
      return { url: current, html: Buffer.concat(chunks).toString("utf8") };
    } catch {
      cancelBody();
      return null;
    }
  }
  return null;
}

export type SiteRead =
  | { kind: "unreadable" }
  | { kind: "none" | "found"; businessName: string; brandColor: string | null; pick: ReturnType<typeof pickReview> };

/** One real review the business published on its own site (home + up to 3 same-site review pages). */
export async function readSite(site: { url: string; domain: string }): Promise<SiteRead> {
  const home = await fetchPublicHtml(site.url);
  if (!home || domainOfUrl(home.url) !== site.domain) return { kind: "unreadable" };
  const all = extractReviews(home.html, home.url);
  for (const p of reviewPages(home.url, home.html)) {
    const page = await fetchPublicHtml(p);
    if (page && domainOfUrl(page.url) === site.domain) all.push(...extractReviews(page.html, page.url));
  }
  const pick = pickReview(all);
  return { kind: pick ? "found" : "none", businessName: businessNameFrom(home.html, site.domain), brandColor: themeColor(home.html), pick };
}

export type StartResult =
  | { ok: true; jobId: string; token: string; website: string; found: boolean }
  | { ok: false; code: ReviewToolErrorCode; status: number; error?: string };

const ipKey = (ipHash: string) => `review_tool:ip:${ipHash}`;
const domainKey = (domain: string) => `review_tool:domain:${domain}`;
const DAY_KEY = "review_tool:day";
const DAY_MS = 86_400_000;

async function limitsBlock(ipHash: string, domain: string, now: Date): Promise<ReviewToolErrorCode | null> {
  const [domainUsed, ipToday, dayCount] = await Promise.all([
    prisma.adsRateLimit.count({ where: { key: domainKey(domain) } }),
    prisma.adsRateLimit.count({ where: { key: ipKey(ipHash), createdAt: { gte: new Date(now.getTime() - DAY_MS) } } }),
    prisma.adsRateLimit.count({ where: { key: DAY_KEY, createdAt: { gte: startOfUtcDay(now) } } }),
  ]);
  if (domainUsed > 0) return "domain_used";
  if (ipToday >= REVIEW_TOOL_PER_IP_PER_DAY) return "ip_limit";
  if (dayCount >= reviewToolDailyCap()) return "cap";
  return null;
}

/** The whole POST: flag, limits (2/IP/day, 1/domain ever, global daily cap), review, then ONE $0 AdJob. */
export async function startReviewVideo(input: ReviewToolRequest, ip: string, now = new Date()): Promise<StartResult> {
  if (!(await reviewToolEnabled())) return { ok: false, code: "off", status: 503 };
  const site = normalizeSite(input.url);
  if (!site) return { ok: false, code: "bad_url", status: 400 };
  const ipHash = hashIp(ip);
  if (!(await rateLimit(`review_tool:find:${ipHash}`, REVIEW_TOOL_FINDS_PER_IP_PER_HOUR, 3600))) return { ok: false, code: "ip_limit", status: 429 };
  const blocked = await limitsBlock(ipHash, site.domain, now);
  if (blocked) return { ok: false, code: blocked, status: 429 };

  const pasting = Boolean(input.review?.trim());
  let review: { quote: string; reviewerName: string; rating: number | null; pasted: boolean };
  let businessName = site.domain;
  let brandColor: string | null = null;
  if (pasting) {
    const c = checkPastedReview(input.review ?? "", input.firstName ?? "", input.confirmReal === true);
    if (!c.ok) return { ok: false, code: "bad_paste", status: 400, error: c.error };
    review = { quote: c.quote, reviewerName: c.reviewerName, rating: null, pasted: true };
    // Brand only (best effort): their site may be unreadable, the pasted review still works.
    const read = await readSite(site).catch(() => ({ kind: "unreadable" }) as const);
    if (read.kind !== "unreadable") ({ businessName, brandColor } = read);
  } else {
    const read = await readSite(site).catch(() => ({ kind: "unreadable" }) as const);
    if (read.kind === "unreadable") return { ok: false, code: "unreadable", status: 422 };
    if (!read.pick) return { ok: false, code: "none", status: 404 };
    ({ businessName, brandColor } = read);
    review = { quote: read.pick.excerpt, reviewerName: read.pick.author, rating: read.pick.rating, pasted: false };
  }

  const id = `rvt${randomBytes(9).toString("hex")}`;
  const token = randomBytes(18).toString("base64url");
  const payload: ReviewQuotePayload = buildReviewToolPayload({ id, token, businessName, brandColor, domain: site.domain, ...review });
  const job = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"review_tool:start"}))`;
    const [domainUsed, ipToday, dayCount] = await Promise.all([
      tx.adsRateLimit.count({ where: { key: domainKey(site.domain) } }),
      tx.adsRateLimit.count({ where: { key: ipKey(ipHash), createdAt: { gte: new Date(now.getTime() - DAY_MS) } } }),
      tx.adsRateLimit.count({ where: { key: DAY_KEY, createdAt: { gte: startOfUtcDay(now) } } }),
    ]);
    if (domainUsed > 0) return "domain_used" as const;
    if (ipToday >= REVIEW_TOOL_PER_IP_PER_DAY) return "ip_limit" as const;
    if (dayCount >= reviewToolDailyCap()) return "cap" as const;
    await tx.adsRateLimit.createMany({ data: [{ key: domainKey(site.domain) }, { key: ipKey(ipHash) }, { key: DAY_KEY }] });
    return tx.adJob.create({ data: { type: REVIEW_QUOTE_JOB_TYPE, payload, priority: TOOL_PRIORITY, maxAttempts: 2 }, select: { id: true } });
  });
  if (typeof job === "string") return { ok: false, code: job, status: 429 };
  await trackAdsEvent("free_tool_used", { props: { system: "free_tools", tool: REVIEW_TOOL_SLUG, pasted: review.pasted, domain: site.domain } });
  return { ok: true, jobId: job.id, token, website: site.url, found: !review.pasted };
}

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface ToolJob {
  id: string;
  status: ReviewToolStatus;
  workspaceId: string | null;
  payload: ReviewQuotePayload & { toolToken: string };
  result: { key: string; previewKey: string } | null;
}

/** The tool job behind (id, token), or null (unknown id, wrong token, not a tool job). */
export async function loadToolJob(id: string, token: string | null | undefined, now = new Date()): Promise<ToolJob | null> {
  if (!isToolJobId(id) || !isToolToken(token)) return null;
  const job = await prisma.adJob.findUnique({ where: { id }, select: { id: true, type: true, status: true, createdAt: true, result: true, payload: true, workspaceId: true } }).catch(() => null);
  if (!job || job.type !== REVIEW_QUOTE_JOB_TYPE) return null;
  const payload = parseReviewToolPayload(job.payload);
  if (!payload || !sameToken(payload.toolToken, token)) return null;
  const result = ReviewToolResultSchema.safeParse(job.result);
  return { id: job.id, status: reviewToolStatus({ ...job, result: result.success ? result.data : null }, now), workspaceId: job.workspaceId, payload, result: result.success ? result.data : null };
}

/** Link an unclaimed tool video to a workspace (sign-up cookie or a signed-in download). Never throws. */
export async function claimToolVideo(jobId: string, token: string, workspaceId: string): Promise<boolean> {
  try {
    const job = await loadToolJob(jobId, token);
    if (!job) return false;
    if (job.workspaceId) return job.workspaceId === workspaceId;
    const c = await prisma.adJob.updateMany({ where: { id: jobId, workspaceId: null }, data: { workspaceId } });
    return c.count === 1;
  } catch (e) {
    console.error("[review-tool] claim failed", e);
    return false;
  }
}

/** Sign-up hook: the kmd_rv cookie's video joins the new workspace. Never throws. */
export async function claimToolVideoAtSignup(cookie: string | undefined, workspaceId: string): Promise<void> {
  const c = parseToolCookie(cookie);
  if (c) await claimToolVideo(c.jobId, c.token, workspaceId);
}
