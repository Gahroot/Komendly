// Free tool /tools/review-video-ad: "Turn your best customer review into an animated video ad". Pure TS + zod.
// $0 only: one review_quote_video AdJob (engine sharp + ffmpeg). Never a testimonial/FAL job, never a paid provider.
// The review comes from the visitor's OWN site (src/lib/kly/review-finder.ts) or is pasted by them with a "real review"
// checkbox. Words are never invented or reworded: the video shows whole sentences, verbatim.
import { z } from "zod";
import { REVIEW_MAX_WORDS, cleanReviewText, spokenExcerpt, validAuthor } from "../kly/review-finder";
import { registrableDomain } from "../ads/outbound/policy";
import { urlBoxNextHref } from "../ads/url-box-href";

export const REVIEW_TOOL_SLUG = "review-video-ad";
export const REVIEW_TOOL_PATH = `/tools/${REVIEW_TOOL_SLUG}`;
/** Growth system (kill switch sys_review_video_tool). */
export const REVIEW_TOOL_SYSTEM = "review_video_tool" as const;
export const REVIEW_TOOL_PER_IP_PER_DAY = 2;
export const REVIEW_TOOL_FINDS_PER_IP_PER_HOUR = 20;
export const DEFAULT_REVIEW_TOOL_DAILY_CAP = 50;
/** Signup claim cookie: "<jobId>.<token>" (the video joins the new workspace). */
export const REVIEW_TOOL_COOKIE = "kmd_rv";
export const REVIEW_TOOL_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;
/** Rendering longer than this counts as failed on the page. */
export const REVIEW_TOOL_STUCK_MS = 20 * 60_000;

/** Global daily cap (engine time only). Read at call time; default 50, never negative. */
export function reviewToolDailyCap(env: Record<string, string | undefined> = process.env): number {
  const raw = env.REVIEW_TOOL_DAILY_CAP?.trim();
  const n = raw ? Number(raw) : DEFAULT_REVIEW_TOOL_DAILY_CAP;
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : DEFAULT_REVIEW_TOOL_DAILY_CAP;
}

export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** "joesplumbing.com/x" -> { url: "https://joesplumbing.com/", domain: "joesplumbing.com" }; null when not a site. */
export function normalizeSite(raw: string): { url: string; domain: string } | null {
  const s = raw.trim();
  if (!s || s.length > 300 || /\s/.test(s)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (!u.hostname.includes(".") || u.username || u.password) return null;
    const domain = registrableDomain(u.hostname);
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return null;
    return { url: `https://${u.hostname.toLowerCase()}/`, domain };
  } catch {
    return null;
  }
}

export const ReviewToolRequestSchema = z.object({
  url: z.string().trim().min(3).max(300),
  /** Only on the paste path. */
  review: z.string().trim().max(2000).optional(),
  firstName: z.string().trim().max(40).optional(),
  confirmReal: z.boolean().optional(),
});
export type ReviewToolRequest = z.infer<typeof ReviewToolRequestSchema>;

export type PastedCheck = { ok: true; quote: string; reviewerName: string } | { ok: false; error: string };

/** Paste path: a real review, the reviewer's first name, and the required checkbox. Verbatim whole sentences only. */
export function checkPastedReview(review: string, firstName: string, confirmReal: boolean): PastedCheck {
  if (!confirmReal) return { ok: false, error: "Tick the box to confirm this is a real review from a real customer." };
  const name = firstName.trim();
  if (!validAuthor(name) || name.split(/\s+/).length > 2) return { ok: false, error: "Add the reviewer's first name. Use letters only." };
  const text = review.replace(/\s+/g, " ").trim();
  if (text.split(/\s+/).length < 8) return { ok: false, error: "Paste a longer review. Use at least 8 words." };
  if (!cleanReviewText(text)) return { ok: false, error: "Take out links, emails, phone numbers and swear words, then try again." };
  const quote = spokenExcerpt(text, REVIEW_MAX_WORDS + 8);
  if (!quote) return { ok: false, error: "The first sentence is too long for a video. Paste a shorter review." };
  return { ok: true, quote, reviewerName: name };
}

export type ReviewToolErrorCode = "off" | "bad_url" | "unreadable" | "none" | "bad_paste" | "ip_limit" | "domain_used" | "cap" | "busy" | "error";

/** Plain message + next step for each failure (3rd-grade copy). */
export const REVIEW_TOOL_MESSAGES: Record<ReviewToolErrorCode, string> = {
  off: "This tool is taking a short break. Back soon! You can still get 10 free ads from your website.",
  bad_url: "That doesn't look like a website. Try something like joesplumbing.com.",
  unreadable: "We couldn't open your website. Check the address and try again. Or paste one review below.",
  none: "We didn't find a review on your website. Paste one review you got below, and we'll make the video.",
  bad_paste: "Check the review box and try again.",
  ip_limit: "You made 2 videos today. That's the daily limit. Come back tomorrow, or get 10 free ads now.",
  domain_used: "We already made a free review video for this website. Make a free account to get more.",
  cap: "We made all of today's free videos. Come back tomorrow, or get 10 free ads now.",
  busy: "Lots of people are here right now. Wait a minute and try again.",
  error: "Something went wrong on our side. Please try again.",
};

/** Sign-up link for the clean download: lands on the free 10-ad pack start with their website filled in. */
export function reviewToolSignupHref(website: string, content: "download" | "end" = "download"): string {
  return urlBoxNextHref(website, { utm_source: "free_tool", utm_medium: "acquire", utm_campaign: REVIEW_TOOL_SLUG, utm_content: content });
}

export type ReviewToolStatus = "rendering" | "ready" | "failed";

/** Page status of a tool job from its AdJob row (pure). */
export function reviewToolStatus(job: { status: string; createdAt: Date; result: unknown }, now: Date): ReviewToolStatus {
  // AdJobStatus: queued | running | succeeded | failed (retries) | dead | canceled.
  if (job.status === "succeeded") return job.result ? "ready" : "failed";
  if (job.status === "dead" || job.status === "canceled") return "failed";
  return now.getTime() - job.createdAt.getTime() > REVIEW_TOOL_STUCK_MS ? "failed" : "rendering";
}

export const isToolJobId = (v: string) => /^[a-z0-9]{20,32}$/i.test(v);
export const isToolToken = (v: string | null | undefined): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(v);

/** Cookie value "<jobId>.<token>" -> parts, or null. */
export function parseToolCookie(v: string | null | undefined): { jobId: string; token: string } | null {
  const [jobId, token] = (v ?? "").split(".");
  return jobId && isToolJobId(jobId) && isToolToken(token) ? { jobId, token } : null;
}
