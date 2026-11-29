// Ad score (/tools/ad-score; /tools/ad-copy-grader redirects here). Pure TS + zod (no Next/Prisma).
// Scores pasted ad text on the direct-response rules Komendly's own ad writer follows (engine/src/prompts/copy-rules.ts:
// callout + concrete value + one CTA, in plain words) and src/lib/writing-style.ts (styleProblems). Every point maps to
// one rule in AD_SCORE_RUBRIC. The rewrite is ONE AI version (AI gateway), checked so it adds no numbers or claims.
import { z } from "zod";
import { ungroundedNumbers } from "./freebies";
import { AD_WRITING_RULES, sentences, styleProblems, withWritingRules } from "../writing-style";

export const AD_SCORE_TOOL_SLUG = "ad-score" as const;

export type AdScoreId = "callout" | "outcome" | "cta" | "readability";

export const AD_SCORE_RUBRIC: ReadonlyArray<{ id: AdScoreId; label: string; max: number; rule: string }> = [
  { id: "callout", label: "Callout", max: 25, rule: "25 points if the headline or first line says who the ad is for: a place (\"in Austin\"), a type of person (\"homeowners\", \"new patients\") or a yes-question about their situation (\"Is your AC blowing warm air?\")." },
  { id: "outcome", label: "Concrete outcome", max: 25, rule: "25 points for a concrete result plus one specific detail (a number, price or time frame). 15 points for only one of the two." },
  { id: "cta", label: "One clear call to action", max: 25, rule: "25 points for exactly one action that says what the click gets (\"Book your free quote\"). 10 points for a vague one (\"Learn more\") or for two or more different actions. 0 for none." },
  { id: "readability", label: "Plain words", max: 25, rule: "Starts at 25. Minus 5 for each style problem (filler word, sentence over 25 words, 3+ commas, passive voice), minus 5 if sentences average more than 15 words, minus 5 for ALL CAPS or \"!!\". Never below 0." },
];

// ------------------------------------------------------------------------------------------------ input

export interface AdScoreInput { headline: string; text: string; cta: string }

export function parseAdScoreInput(raw: unknown): { ok: true; input: AdScoreInput } | { ok: false; error: string } {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const s = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r/g, "").trim().slice(0, max) : "");
  const input = { headline: s(o.headline, 200), text: s(o.text, 2000), cta: s(o.cta, 60) };
  if ((input.headline + " " + input.text).trim().split(/\s+/).filter(Boolean).length < 4) return { ok: false, error: "Paste your ad text (at least a few words)." };
  return { ok: true, input };
}

// ------------------------------------------------------------------------------------------------ scoring

const AUDIENCE = /\b(home ?owners?|house ?owners?|owners?|renters?|landlords?|parents?|moms?|dads?|families|residents?|locals?|neighbou?rs?|drivers?|patients?|clients?|customers?|brides?|couples?|seniors?|students?|athletes?|runners?|golfers?|riders?|businesses|teams?|realtors?|agents?|contractors?|pet owners?|dog owners?|cat owners?|car owners?|commuters?|travell?ers?|guests?|members?)\b/i;
const PLACE = /\b(in|near|around|across|serving)\s+(the\s+)?[A-Z][a-zA-Z.'-]+|\b[A-Z][a-zA-Z.'-]+\s+(home ?owners?|residents?|families|locals|drivers|parents|businesses|area)\b/;
const SITUATION = /^(is|are|do|does|did|have|has|need|want|tired|sick|ready|looking|planning|got|still|if)\b[^.!]*(\byou|\byour)\b|^(if|when)\s+your?\b/i;
const RESULT = /\b(fixed|repaired|replaced|installed|cleaned|done|finished|ready|back|dry|cool|warm|safe|clean|new|whiter|straighter|smooth|glowing|healthy|pain[- ]free|stronger|saved?|savings|lower bills?|no more|without|booked|approved|sold|delivered|same[- ]day|next[- ]day|on time|spotless|like new)\b/i;
const DETAIL = /\d|\$|€|£|%|\b(tonight|tomorrow|this week|this weekend|by (monday|tuesday|wednesday|thursday|friday|saturday|sunday|the weekend)|same[- ]day|next[- ]day|overnight|within an? (hour|day|week))\b/i;

/** Actions: the verb a CTA starts with, and vague CTA phrases (engine copy-rules VAGUE_CTAS, short list). */
const CTA_VERBS = ["book", "call", "get", "claim", "schedule", "order", "shop", "reserve", "text", "message", "visit", "sign up", "buy", "start", "join", "try", "download", "request", "apply", "grab", "save your", "contact", "dm", "register"];
export const VAGUE_CTAS = ["learn more", "see more", "find out more", "discover more", "read more", "more info", "click here", "tap here", "check it out", "see details", "get started", "explore"];
const CTA_RE = new RegExp(`(^|[.!?\\n]\\s*|\\b(and|or|then)\\s+|[-–—:]\\s*)(${CTA_VERBS.map((v) => v.replace(" ", "\\s+")).join("|")})\\b`, "gi");

/** Distinct actions asked for (by verb), plus vague CTA phrases found. */
export function ctaActions(ad: AdScoreInput): { actions: string[]; vague: string[] } {
  const all = [ad.headline, ad.text, ad.cta].filter(Boolean).join("\n");
  const low = all.toLowerCase();
  const vague = VAGUE_CTAS.filter((v) => low.includes(v));
  const actions = new Set<string>();
  for (const m of all.matchAll(CTA_RE)) actions.add(m[3]!.toLowerCase().replace(/\s+/g, " "));
  if (ad.cta && !vague.some((v) => ad.cta.toLowerCase().includes(v))) {
    const first = ad.cta.toLowerCase().split(/\s+/)[0] ?? "";
    if (first) actions.add(CTA_VERBS.find((v) => v.split(" ")[0] === first) ?? first);
  }
  for (const v of vague) actions.delete(v.split(" ")[0]!);
  return { actions: [...actions], vague };
}

export interface AdScoreCheck { id: AdScoreId; label: string; points: number; max: number; pass: boolean; fact: string; fix: string | null }
export interface AdScore { score: number; checks: AdScoreCheck[]; style: string[] }

const firstLineOf = (ad: AdScoreInput) => (ad.text.split(/\n+/).map((l) => l.trim()).find(Boolean) ?? "").split(/(?<=[.!?])\s+/)[0] ?? "";

/** Pure: score one ad. Same input = same score. */
export function scoreAd(ad: AdScoreInput): AdScore {
  const head = ad.headline.trim();
  const first = firstLineOf(ad);
  const all = [head, ad.text, ad.cta].filter(Boolean).join("\n");
  const rub = (id: AdScoreId) => AD_SCORE_RUBRIC.find((r) => r.id === id)!;
  const c = (id: AdScoreId, points: number, fact: string, fix: string | null): AdScoreCheck => ({ id, label: rub(id).label, points, max: rub(id).max, pass: points === rub(id).max, fact, fix: points === rub(id).max ? null : fix });

  const top = [head, first].filter(Boolean);
  const callout = top.some((t) => AUDIENCE.test(t) || PLACE.test(t) || SITUATION.test(t));
  const result = RESULT.test(all);
  const detail = DETAIL.test(all);
  const { actions, vague } = ctaActions(ad);
  const problems = styleProblems([head, ad.text].filter(Boolean).join("\n"));
  const ss = sentences([head, ad.text].filter(Boolean).join("\n"));
  const words = (s: string) => (s.match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g) ?? []).length;
  const avg = ss.length ? ss.reduce((n, s) => n + words(s), 0) / ss.length : 0;
  const letters = all.replace(/[^a-zA-Z]/g, "");
  const shouting = (letters.length >= 12 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.5) || /!{2,}/.test(all);
  const readability = Math.max(0, 25 - 5 * problems.length - (avg > 15 ? 5 : 0) - (shouting ? 5 : 0));

  const checks: AdScoreCheck[] = [
    c("callout", callout ? 25 : 0, callout ? "The top line says who the ad is for." : "The headline and first line don't say who the ad is for.",
      "Open with who it's for: your town plus a type of person (\"Plano homeowners\"), or a yes-question about their problem."),
    c("outcome", result && detail ? 25 : result || detail ? 15 : 0,
      result && detail ? "It names a result and a specific detail." : detail ? "It has a specific detail but no clear result for the customer." : result ? "It names a result but no number, price or time frame." : "No concrete result and no specific detail.",
      detail ? "Say what the customer gets after buying (\"a dry basement by the weekend\")." : "Add one real detail you can prove: a price, a time frame or a count."),
    c("cta", actions.length === 1 && !vague.length ? 25 : actions.length || vague.length ? 10 : 0,
      actions.length === 1 && !vague.length ? `One action: "${actions[0]}".` : actions.length > 1 ? `${actions.length} different actions: ${actions.map((a) => `"${a}"`).join(", ")}.` : vague.length ? `Vague call to action: "${vague[0]}".` : "No call to action.",
      actions.length > 1 ? "Pick one action and cut the rest." : "End with one action that says what the click gets, like \"Book your free quote\"."),
    c("readability", readability,
      `${problems.length ? `${problems.length} style problem${problems.length === 1 ? "" : "s"}` : "No style problems"}; sentences average ${Math.round(avg)} words${shouting ? "; ALL CAPS or !! found" : ""}.`,
      problems[0] ? `Fix this first: ${problems[0].message}.` : avg > 15 ? "Break long sentences in two." : "Drop the ALL CAPS and extra exclamation marks."),
  ];
  return { score: checks.reduce((n, x) => n + x.points, 0), checks, style: [...new Set(problems.map((p) => p.message))].slice(0, 6) };
}

// ------------------------------------------------------------------------------------------------ rewrite (AI)

export const AD_REWRITE_OUTPUT = z.object({
  headline: z.string().trim().min(3).max(60),
  text: z.string().trim().min(10).max(400),
  cta: z.string().trim().min(2).max(30),
});
export type AdRewrite = z.infer<typeof AD_REWRITE_OUTPUT>;
export const AD_REWRITE_SCHEMA = {
  type: "object", additionalProperties: false, required: ["headline", "text", "cta"],
  properties: { headline: { type: "string" }, text: { type: "string" }, cta: { type: "string" } },
} as const;

export function rewritePrompt(ad: AdScoreInput, s: AdScore): { system: string; prompt: string; jsonSchema: Record<string, unknown> } {
  const system = withWritingRules([
    "You rewrite one Facebook or Instagram ad for a small local business. Return ONE better version.",
    "Every ad = callout + concrete value + one call to action.",
    "Callout: the first words say who it is for (place + type of person, or a yes-question about their situation). Never call out a personal attribute (health, weight, money trouble, age, religion).",
    "Value: the result the customer enjoys after buying, plus less waiting or effort.",
    "CTA: one action, verb first, naming what the click gets. No invented deadlines, discounts, spots left or bonuses.",
    "Truth: use ONLY facts in the original ad. Never add numbers, prices, reviews, years, guarantees or claims that are not in it. Never promise leads, sales or results.",
    "headline: max 40 characters. text: max 300 characters, 2-4 short lines. cta: 2-4 words.",
    "Reply as JSON {headline, text, cta}.",
  ].join("\n"), AD_WRITING_RULES);
  const weak = s.checks.filter((c) => !c.pass).map((c) => `${c.label}: ${c.fact}`).join("\n") || "none";
  return { system, prompt: `ORIGINAL AD\nHeadline: ${ad.headline || "(none)"}\nText: ${ad.text || "(none)"}\nButton: ${ad.cta || "(none)"}\n\nWEAK SPOTS\n${weak}`, jsonSchema: AD_REWRITE_SCHEMA as unknown as Record<string, unknown> };
}

/** Validate the AI rewrite: shape, length, no numbers that aren't in the original. Null = show the score only. */
export function checkRewrite(raw: unknown, ad: AdScoreInput): AdRewrite | null {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
  const p = AD_REWRITE_OUTPUT.safeParse(v);
  if (!p.success) return null;
  const out = [p.data.headline, p.data.text, p.data.cta].join("\n");
  if (ungroundedNumbers(out, [ad.headline, ad.text, ad.cta].join("\n")).length) return null;
  if (/one-click/i.test(out) || (/guarantee/i.test(out) && !/guarantee/i.test(`${ad.headline} ${ad.text}`))) return null;
  return p.data;
}
