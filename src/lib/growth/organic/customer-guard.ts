// Claims / fabrication guard for customer organic posts. Pure (no I/O). Deterministic and strict: a caption passes only when every
// number, offer word, credential, review marker and link it contains is backed by the customer's own sourced facts (the confirmed brief
// + website facts). The AI review gate (src/lib/growth/review-gate.ts, run by the engine) is a SECOND layer on top of this, never a replacement.
import type { Channel, Policy } from "./customer-contracts";

export interface GuardContext {
  /** The only allowed source of claims: owner-confirmed brief facts, services, offer, hours, plus the website's extracted facts. */
  facts: readonly string[];
  /** URLs the post may carry (origin + path compared; the UTM query is free). Facebook only. */
  allowedUrls: readonly string[];
  prohibitedTopics: readonly string[];
}

const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, " ").trim();
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Words that make a claim the business may only make when its facts say so. Each match must appear in the facts. */
const CLAIM_TERMS = /\b(licensed|insured|bonded|certified|accredited|award[- ]winning|awarded|years?|since \d{4}|family[- ](?:owned|run)|locally[- ]owned|24\/7|same[- ]day|next[- ]day|emergency|warranty|warrantied|guarantee[ds]?|top[- ]rated|rated|affordable|cheapest|lowest|fastest|free|discount(?:s|ed)?|sale|coupon|promo(?:tion)?|bogo|special offer|limited[- ]time|no[- ]obligation|satisfaction)\b/gi;
/** Review / testimonial markers: an invented review is the worst fabrication. */
const REVIEW_MARKERS = /\b(\d(?:\.\d)?[- ]?stars?|five[- ]stars?|testimonials?|reviews?|rated|customers? (?:say|said|love|rave)|clients? (?:say|said|love|rave)|(?:they|she|he) (?:said|told us)|5\s?\/\s?5)\b/gi;
/** Hype or promised outcomes: blocked outright, facts or not. */
const HYPE = /\b(guaranteed? (?:results?|leads?|sales?|customers?|revenue|roi)|skyrocket|explode|10x|viral|act now|last chance|urgent|hurry|don'?t miss|best in|#1|number one|free forever|millions?|instant(?:ly)? (?:results|sales))\b|!{3,}/i;
const PLACEHOLDER = /\{\{[^}]*\}\}|%[A-Z][A-Z_]{2,}%|\$\{[^}]*\}|\bundefined\b|\bnull\b|\bNaN\b|\[object Object\]|lorem ipsum|\bTODO\b/i;

const hashtagCount = (t: string) => (t.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;
const urlsIn = (t: string) => t.match(/https?:\/\/[^\s)]+/gi) ?? [];
const numbersIn = (t: string) => (t.replace(/https?:\/\/\S+/gi, " ").match(/\$?\d[\d,.]*\s?%?/g) ?? []).map((n) => n.replace(/[,\s]/g, "").replace(/[.]$/, ""));

export function maxCaptionLength(channel: Channel): number {
  return channel === "facebook" ? 900 : 1000;
}

/** Reasons the caption must not be published ([] = passes the deterministic guard). */
export function guardCaption(caption: string, channel: Channel, ctx: GuardContext): string[] {
  const out: string[] = [];
  const text = caption.trim();
  if (text.length < 20) out.push("caption too short");
  if (text.length > maxCaptionLength(channel)) out.push("caption too long");
  if (PLACEHOLDER.test(text)) out.push("unfilled placeholder or broken value");
  if (/[<>]/.test(text)) out.push("markup in caption");
  if (HYPE.test(text)) out.push("hype or promised results");
  if (hashtagCount(text) > 5) out.push("too many hashtags");
  if (/(^|\s)@[\w.]+/.test(text) && !ctx.facts.some((f) => /@[\w.]+/.test(f))) out.push("invented @mention");

  const factsText = norm(ctx.facts.join(" \n "));
  const stripped = text.replace(/https?:\/\/\S+/gi, " ");
  // Links: Facebook may carry the booking link only; Instagram captions cannot hold clickable links.
  const urls = urlsIn(text);
  if (channel === "instagram" && (urls.length > 0 || /\bwww\./i.test(text))) out.push("Instagram captions can't hold links");
  if (channel === "facebook") {
    const ok = new Set(ctx.allowedUrls.flatMap((u) => { try { const x = new URL(u); return [x.origin + x.pathname.replace(/\/$/, "")]; } catch { return []; } }));
    for (const u of urls) {
      try { const x = new URL(u.replace(/[.,;!?]+$/, "")); if (!ok.has(x.origin + x.pathname.replace(/\/$/, ""))) out.push(`link not from your business: ${x.hostname}`); } catch { out.push("malformed link"); }
    }
    if (urls.length > 1) out.push("more than one link");
  }

  // Numbers (prices, percentages, counts, years): only if the facts contain the same number.
  const factNums = new Set(numbersIn(ctx.facts.join(" ")));
  for (const n of new Set(numbersIn(stripped))) if (!factNums.has(n)) out.push(`number not in your facts: ${n}`);

  // Review markers + claim terms: only if the same word appears in the facts.
  for (const m of new Set((stripped.match(REVIEW_MARKERS) ?? []).map(norm))) {
    if (!factsText.includes(m)) out.push(`possible invented review or rating: "${m}"`);
  }
  for (const m of new Set((stripped.match(CLAIM_TERMS) ?? []).map(norm))) {
    if (!factsText.includes(m)) out.push(`claim not in your facts: "${m}"`);
  }

  for (const topic of ctx.prohibitedTopics) {
    const t = topic.trim();
    if (t.length >= 2 && new RegExp(`(^|[^\\p{L}\\p{N}])${escRe(t)}($|[^\\p{L}\\p{N}])`, "iu").test(text)) out.push(`prohibited topic: ${t}`);
  }
  return [...new Set(out)];
}

/** Does the idea itself (before any caption) touch a prohibited topic? */
export function touchesProhibited(text: string, topics: readonly string[]): string | null {
  for (const t of topics) {
    const w = t.trim();
    if (w.length >= 2 && new RegExp(`(^|[^\\p{L}\\p{N}])${escRe(w)}($|[^\\p{L}\\p{N}])`, "iu").test(text)) return w;
  }
  return null;
}

/** Rules appended to the shared review gate (src/lib/growth/review-gate.ts) for a customer's post. The gate's built-in rules describe Komendly's OWN messages, so say so. */
export function reviewExtraRules(p: Pick<Policy, "brandRules" | "prohibitedTopics">, businessName: string): string[] {
  return [
    `EXCEPTION for this item: it is a social post published by the customer's business "${businessName}" in its own voice, NOT by Komendly. Rules 1, 5, 6, 8 and 9 about Komendly's identity, offer and affiliation do not apply; never mention Komendly's own prices, free pack or plans. Do not require an opt-out.`,
    "Every claim, number, price, offer, credential, review or award in the post must be stated in ITEM FACTS. Anything else is invented: reject it.",
    "No invented customer names, reviews, ratings, before/after results, guarantees or time-limited offers.",
    ...p.prohibitedTopics.map((t) => `The post must not mention or touch the topic: ${t}`),
    ...p.brandRules.map((r) => `Owner brand rule (the post must follow it): ${r}`),
  ];
}
