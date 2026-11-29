// Finds ONE real review a business published on its OWN website (schema.org Review JSON-LD or a <blockquote> testimonial
// with a named author). Never reads third-party review sites, never invents or rewords a review: the excerpt is whole
// sentences, verbatim. Pure TS (no I/O): shared by kly (review_gifts) and the web (/tools/review-video-ad).
import { domainOfUrl } from "../ads/outbound/policy";

export const REVIEW_MAX_WORDS = 32;

export interface ReviewCandidate {
  author: string;
  text: string;
  rating: number | null;
  sourceUrl: string;
}

/** Brand colour from the site's <meta name="theme-color"> (hex only), else null. */
export function themeColor(html: string): string | null {
  const m = /<meta[^>]+name=["']theme-color["'][^>]*>/i.exec(html)?.[0];
  const c = m && /content=["']\s*(#[0-9a-f]{3}(?:[0-9a-f]{3})?)\s*["']/i.exec(m)?.[1];
  if (!c) return null;
  return c.length === 4 ? `#${[...c.slice(1)].map((x) => x + x).join("")}`.toUpperCase() : c.toUpperCase();
}

const THIRD_PARTY = /google|yelp|facebook|tripadvisor|trustpilot|angi|homeadvisor|thumbtack|houzz|bbb|nextdoor|birdeye|podium|reviews\.io|elfsight|trustindex/i;

export function cleanText(s: string): string {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;|&apos;|&rsquo;|&#8217;/g, "'")
    .replace(/&ldquo;|&rdquo;|&#8220;|&#8221;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function nameOf(a: unknown): string {
  if (typeof a === "string") return a;
  if (Array.isArray(a)) return nameOf(a[0]);
  if (a && typeof a === "object") return typeof (a as { name?: unknown }).name === "string" ? (a as { name: string }).name : "";
  return "";
}

function collectReviews(node: unknown, out: unknown[]): void {
  if (Array.isArray(node)) return node.forEach((n) => collectReviews(n, out));
  if (!node || typeof node !== "object") return;
  const o = node as Record<string, unknown>;
  const t = o["@type"];
  if (t === "Review" || (Array.isArray(t) && t.includes("Review"))) out.push(o);
  for (const k of ["@graph", "review", "reviews", "itemListElement", "item"]) if (k in o) collectReviews(o[k], out);
}

/** Reviews the business published on its own page: schema.org Review JSON-LD + <blockquote> with a <cite>/<footer> name. */
export function extractReviews(html: string, pageUrl: string): ReviewCandidate[] {
  const out: ReviewCandidate[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1] ?? "");
    } catch {
      continue;
    }
    const found: unknown[] = [];
    collectReviews(data, found);
    for (const r of found as Array<Record<string, unknown>>) {
      // Reviews syndicated from a review platform belong to that platform's terms: skip them.
      if (THIRD_PARTY.test(nameOf(r.publisher)) || THIRD_PARTY.test(String(r.url ?? "")) || THIRD_PARTY.test(nameOf(r.provider))) continue;
      const text = cleanText(String(r.reviewBody ?? r.description ?? ""));
      const author = cleanText(nameOf(r.author));
      const ratingRaw = (r.reviewRating as { ratingValue?: unknown; bestRating?: unknown } | undefined)?.ratingValue;
      const best = Number((r.reviewRating as { bestRating?: unknown } | undefined)?.bestRating ?? 5) || 5;
      const rating = ratingRaw === undefined ? null : Math.round((Number(ratingRaw) / best) * 5);
      if (text && author) out.push({ author, text, rating: Number.isFinite(rating) ? rating : null, sourceUrl: pageUrl });
    }
  }
  for (const m of html.matchAll(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi)) {
    const inner = m[1] ?? "";
    const cite = inner.match(/<(cite|footer)\b[^>]*>([\s\S]*?)<\/\1>/i);
    if (!cite) continue;
    const author = cleanText(cite[2] ?? "").replace(/^[-–—\s]+/, "");
    const text = cleanText(inner.replace(cite[0], ""));
    if (THIRD_PARTY.test(inner)) continue;
    if (text && author) out.push({ author, text, rating: null, sourceUrl: pageUrl });
  }
  return out;
}

const BAD = /https?:|www\.|@|\d{3}[-. )]\d{3}|\b(fuck|shit|damn|bitch)\b/i;

/** True when review text is safe to put on screen (no links, emails, phone numbers or swearing). */
export function cleanReviewText(text: string): boolean {
  return !BAD.test(text);
}

/** A plausible person's name as published (2-40 chars, letters/spaces/.-'). */
export function validAuthor(a: string): boolean {
  const s = a.trim();
  return s.length >= 2 && s.length <= 40 && /^[\p{L}][\p{L} .'-]*$/u.test(s) && !/anonymous|customer|client|verified|admin/i.test(s);
}

/** Verbatim excerpt: leading whole sentences up to `maxWords` (null when even the first sentence is too long/short). */
export function spokenExcerpt(text: string, maxWords = REVIEW_MAX_WORDS): string | null {
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const out: string[] = [];
  let words = 0;
  for (const s of sentences) {
    const n = s.split(/\s+/).length;
    if (words + n > maxWords) break;
    out.push(s);
    words += n;
  }
  return words >= 8 ? out.join(" ") : null;
}

/** The one review to film: 4-5 stars (or unrated testimonial), named author, clean text, a full-sentence excerpt. */
export function pickReview(reviews: readonly ReviewCandidate[]): (ReviewCandidate & { excerpt: string }) | null {
  const scored = reviews
    .filter((r) => (r.rating === null || r.rating >= 4) && validAuthor(r.author) && cleanReviewText(r.text) && r.text.length >= 40 && r.text.length <= 1500)
    .map((r) => ({ r, excerpt: spokenExcerpt(r.text) }))
    .filter((x): x is { r: ReviewCandidate; excerpt: string } => Boolean(x.excerpt))
    .map((x) => {
      const w = x.excerpt.split(/\s+/).length;
      return { ...x, score: (x.r.rating === 5 ? 3 : x.r.rating === 4 ? 1 : 2) + (w >= 15 && w <= 30 ? 2 : 0) + (x.excerpt === x.r.text ? 1 : 0) };
    })
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  return best ? { ...best.r, excerpt: best.excerpt } : null;
}

/** Same-site pages likely to carry reviews (home first, then up to 3 review/testimonial links). */
export function reviewPages(homeUrl: string, homeHtml: string, max = 3): string[] {
  const own = domainOfUrl(homeUrl);
  const out: string[] = [];
  for (const m of homeHtml.matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)) {
    let u: URL;
    try {
      u = new URL(m[1] ?? "", homeUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || domainOfUrl(u.toString()) !== own || !/review|testimonial|what-?our-?(clients|customers)/i.test(u.pathname)) continue;
    const s = `${u.origin}${u.pathname}`;
    if (!out.includes(s) && out.length < max) out.push(s);
  }
  return out;
}

/** Business name as the site shows it: og:site_name, else the <title> before its first separator, else the domain. */
export function businessNameFrom(html: string, domain: string): string {
  const og = /<meta[^>]+property=["']og:site_name["'][^>]*>/i.exec(html)?.[0];
  const ogName = og && /content=["']([^"']+)["']/i.exec(og)?.[1];
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  for (const raw of [ogName, title?.split(/\s[|–—•:-]\s|\s\|\s?/)[0]]) {
    const s = raw ? cleanText(raw).slice(0, 80).trim() : "";
    if (s.length >= 2) return s;
  }
  return domain;
}
