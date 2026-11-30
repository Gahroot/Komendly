// Hard copy rules for EVERY message the ops agent sends a customer (pure; enforced in code, not only in the prompt).
// lintCustomerReply() returns the rule violations; any violation blocks the send (the agent may rewrite once).
// Founder rules (30 Nov 2026): no promised leads/sales/ROI; never claim one-click Meta publishing or that DIY plans
// publish to Meta; no invented results/testimonials; never "unlimited"; no timelines or features outside the facts pack;
// never say email verification is required; no phone calls/texts; openly from Komendly (never pretend to be Nolan).

export type LintRule =
  | "promise_results" | "one_click_meta" | "diy_publishes" | "unlimited" | "invented_results" | "timeline"
  | "email_verification" | "phone" | "impersonation" | "foreign_link" | "placeholder" | "too_long" | "empty" | "price";

export interface LintIssue { rule: LintRule; match: string }

export interface LintContext {
  /** Facts pack text: timelines and prices are allowed only when they appear in it verbatim. */
  facts: string;
}

const NEGATION = /\b(can'?t|cannot|can not|don'?t|do not|doesn'?t|does not|won'?t|will not|no|never|not|isn'?t|aren'?t)\b/i;
const RESULT_WORDS = "(leads?|sales?|customers?|clients?|bookings?|calls?|roi|return on|results?|revenue|profits?|sign[- ]?ups?|conversions?|more business)";

/** Sentences (also splits on line breaks so a list item is its own sentence). */
export function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

const RULES: { rule: LintRule; re: RegExp; negatable: boolean }[] = [
  { rule: "promise_results", re: new RegExp(`\\b(guarantee[sd]?|promise[sd]?|ensure[sd]?|will (get|bring|generate|deliver|drive|double|triple|increase|boost)|you'?ll (get|see|receive|start getting)|expect)\\b[^.!?]{0,80}\\b${RESULT_WORDS}`, "i"), negatable: true },
  { rule: "promise_results", re: /\b\d+(\.\d+)?\s*(x|%|times)\s*(more|the)?\s*(leads?|sales?|roi|return|revenue|bookings?|customers?)\b/i, negatable: false },
  { rule: "one_click_meta", re: /\bone[- ]?(click|tap|button)\b[^.!?]{0,60}\b(publish|launch|post|meta|facebook|instagram|live|ads? (go|goes) live)\b|\b(publish|launch|post)\w*\b[^.!?]{0,40}\bone[- ]?(click|tap)\b/i, negatable: false },
  { rule: "diy_publishes", re: /\b(ad department|do[- ]it[- ]yourself|diy|starter|unlock(ed)? (this )?pack|\$9)\b[^.!?]{0,100}\b(publish(es|ed|ing)?|launch(es|ed|ing)?|run(s|ning)? (them|your ads|ads) for you|put(s|ting)? (them|your ads) live|post(s|ing)? (them|your ads) for you)\b|\b(we|ozzy) (will )?(publish|launch|post|run)\w* [^.!?]{0,60}\b(ad department|diy|do[- ]it[- ]yourself|starter)\b/i, negatable: true },
  { rule: "unlimited", re: /\bunlimited\b/i, negatable: true },
  { rule: "invented_results", re: /\b(other|our|many|most|lots of) (customers|clients|businesses|users|members)\b[^.!?]{0,60}\b(got|get|saw|see|have seen|are seeing|doubled|tripled|grew|love|loved|made)\b|\btestimonials?\b|\bcase stud(y|ies)\b|\b(customers|clients) (love|rave)\b/i, negatable: false },
  { rule: "email_verification", re: /\b(need|must|have|required?) to (verify|confirm) (your )?(email|address)\b|\bemail (verification|confirmation) is (required|needed|mandatory)\b|\bverify your email\b|\bconfirm your email\b/i, negatable: false },
  { rule: "phone", re: /\b(call (you|me|us)|give (me|us) a (call|ring)|hop on a (quick )?call|(schedule|book|set up|jump on) a (quick )?call|phone call|text (me|you|us)|sms|whatsapp|my (phone|cell|mobile|number)|our (phone|number))\b/i, negatable: false },
  { rule: "impersonation", re: /\b(i'?m|i am|this is|it'?s) nolan\b|^\s*nolan\s*$/im, negatable: false },
  { rule: "placeholder", re: /\[(?:[A-Z][A-Z _]{2,}|name|link|date)\]|\{\{|\bTODO\b|\bXXX\b/, negatable: false },
];

/** Timeline phrases (allowed only when the same phrase is in the facts pack). */
const TIMELINE = /\b(within|in|under|by|before) (the next )?(\d+|a|an|one|two|three|few|24|48|72)\s*(minutes?|mins?|hours?|hrs?|days?|business days?|weeks?)\b|\bby (tomorrow|tonight|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday|end of (the )?(day|week))\b|\b(asap|right away|straight away|immediately|shortly)\b/gi;
const PRICE = /\$\s?\d[\d,]*(\.\d{2})?/g;
const URL = /\bhttps?:\/\/[^\s)>\]]+|\bwww\.[^\s)>\]]+/gi;
const OWN_LINK = /^(https?:\/\/)?([a-z0-9-]+\.)*(komendly\.com|getkomendly\.com)(\/|$)/i;

export const MAX_REPLY_CHARS = 1600;

export function lintCustomerReply(text: string, ctx: LintContext): LintIssue[] {
  const out: LintIssue[] = [];
  const t = (text ?? "").trim();
  if (!t) return [{ rule: "empty", match: "" }];
  if (t.length > MAX_REPLY_CHARS) out.push({ rule: "too_long", match: `${t.length} chars` });
  const facts = ctx.facts.toLowerCase();
  for (const s of sentences(t)) {
    for (const r of RULES) {
      const m = s.match(r.re);
      if (!m) continue;
      if (r.negatable && NEGATION.test(s)) continue;
      out.push({ rule: r.rule, match: m[0].slice(0, 120) });
    }
    for (const m of s.matchAll(TIMELINE)) if (!facts.includes(m[0].toLowerCase())) out.push({ rule: "timeline", match: m[0] });
    for (const m of s.matchAll(PRICE)) if (!facts.includes(m[0].replace(/\s/g, "").toLowerCase())) out.push({ rule: "price", match: m[0] });
    for (const m of s.matchAll(URL)) if (!OWN_LINK.test(m[0])) out.push({ rule: "foreign_link", match: m[0] });
  }
  const seen = new Set<string>();
  return out.filter((i) => { const k = `${i.rule}:${i.match.toLowerCase()}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

export function lintText(issues: LintIssue[]): string[] {
  return issues.map((i) => `${i.rule}${i.match ? `: "${i.match}"` : ""}`);
}
