import { describe, expect, it } from "vitest";
import { checkPastedReview, normalizeSite, parseToolCookie, reviewToolDailyCap, reviewToolSignupHref, reviewToolStatus, REVIEW_TOOL_MESSAGES } from "../review-video-tool";
import { buildReviewToolPayload, parseReviewToolPayload, REVIEW_QUOTE_JOB_TYPE, ReviewQuotePayloadSchema } from "@/lib/kly/review-video";
import { businessNameFrom, pickReview, extractReviews } from "@/lib/kly/review-finder";
import { TESTIMONIAL_JOB_TYPE } from "@/lib/testimonial/contracts";
import { readFileSync } from "node:fs";

describe("review video tool (pure)", () => {
  it("reads the daily cap from env at call time, default 50", () => {
    expect(reviewToolDailyCap({})).toBe(50);
    expect(reviewToolDailyCap({ REVIEW_TOOL_DAILY_CAP: "7" })).toBe(7);
    expect(reviewToolDailyCap({ REVIEW_TOOL_DAILY_CAP: "-3" })).toBe(0);
    expect(reviewToolDailyCap({ REVIEW_TOOL_DAILY_CAP: "abc" })).toBe(50);
  });
  it("normalizes a website to https + registrable domain", () => {
    expect(normalizeSite("www.JoesPlumbing.com/about")).toEqual({ url: "https://www.joesplumbing.com/", domain: "joesplumbing.com" });
    expect(normalizeSite("not a site")).toBeNull();
    expect(normalizeSite("localhost")).toBeNull();
  });
  it("paste path needs the checkbox and a first name; keeps whole sentences verbatim", () => {
    const text = "They came the same day and fixed our heater fast. Fair price too. We will call them again next winter.";
    expect(checkPastedReview(text, "Sam", false).ok).toBe(false);
    expect(checkPastedReview(text, "", true).ok).toBe(false);
    expect(checkPastedReview("Great job!", "Sam", true).ok).toBe(false);
    expect(checkPastedReview("Call me at 555-123-4567 any time you need a plumber, they were great.", "Sam", true).ok).toBe(false);
    const ok = checkPastedReview(text, "Sam", true);
    expect(ok).toEqual({ ok: true, quote: text, reviewerName: "Sam" });
  });
  it("builds and parses the tool payload with one shared function; kly payloads are not tool jobs", () => {
    const p = buildReviewToolPayload({ id: "rvt1", token: "a".repeat(24), businessName: "Acme", domain: "acme.com", reviewerName: "Sam", quote: "They fixed it fast.", rating: 9, brandColor: "#abc", pasted: true });
    expect(p.rating).toBeNull();
    expect(p.brandColor).toBeNull();
    expect(parseReviewToolPayload(p)?.toolToken).toBe("a".repeat(24));
    expect(parseReviewToolPayload({ ...p, toolToken: undefined })).toBeNull();
    expect(ReviewQuotePayloadSchema.safeParse({ giftId: "g", businessName: "A", domain: "a.com", reviewerName: "B", quote: "q", rating: null, brandColor: null }).success).toBe(true);
  });
  it("maps AdJob status to the page status", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    const fresh = new Date(now.getTime() - 60_000);
    expect(reviewToolStatus({ status: "queued", createdAt: fresh, result: null }, now)).toBe("rendering");
    expect(reviewToolStatus({ status: "failed", createdAt: fresh, result: null }, now)).toBe("rendering");
    expect(reviewToolStatus({ status: "succeeded", createdAt: fresh, result: { key: "k", previewKey: "p" } }, now)).toBe("ready");
    expect(reviewToolStatus({ status: "dead", createdAt: fresh, result: null }, now)).toBe("failed");
    expect(reviewToolStatus({ status: "queued", createdAt: new Date(now.getTime() - 3_600_000), result: null }, now)).toBe("failed");
  });
  it("sign-up link lands on the free pack start with the website filled in", () => {
    const href = reviewToolSignupHref("https://acme.com/");
    expect(href.startsWith("/ads/signup?next=")).toBe(true);
    expect(decodeURIComponent(decodeURIComponent(href))).toContain("/ads/start?url=https://acme.com/");
    expect(href).toContain("utm_campaign=review-video-ad");
  });
  it("parses the claim cookie", () => {
    expect(parseToolCookie(`cmabc123def456ghi789jkl0.${"t".repeat(24)}`)).toEqual({ jobId: "cmabc123def456ghi789jkl0", token: "t".repeat(24) });
    expect(parseToolCookie("x.y")).toBeNull();
  });
  it("copy follows the house rules", () => {
    const all = Object.values(REVIEW_TOOL_MESSAGES).join(" ") + readFileSync("src/app/tools/review-video-ad/page.tsx", "utf8") + readFileSync("src/components/growth/review-video-tool.tsx", "utf8");
    expect(all).not.toMatch(/one-click|email verification required|\| Komendly/i);
  });
  it("finds a business name and a real review from the site's own markup", () => {
    expect(businessNameFrom("<title>Ridgeback Roofing | Roof repair in Tulsa</title>", "r.com")).toBe("Ridgeback Roofing");
    expect(businessNameFrom('<meta property="og:site_name" content="Acme &amp; Sons">', "a.com")).toBe("Acme & Sons");
    expect(businessNameFrom("", "a.com")).toBe("a.com");
    const html = `<blockquote><p>They fixed our leak in an hour. Friendly, fair price, and they cleaned up after.</p><cite>Jane D.</cite></blockquote>`;
    expect(pickReview(extractReviews(html, "https://a.com/"))?.author).toBe("Jane D.");
  });
  it("the tool never queues a paid job type", () => {
    const src = readFileSync("src/lib/growth/review-video-tool-server.ts", "utf8");
    expect(src).toContain("REVIEW_QUOTE_JOB_TYPE");
    expect(src).not.toMatch(/TESTIMONIAL_JOB_TYPE|falCompositeVideo|fal\.ai|openai|elevenlabs|gatewayText|webText/i);
    expect(REVIEW_QUOTE_JOB_TYPE).not.toBe(TESTIMONIAL_JOB_TYPE);
  });
});
