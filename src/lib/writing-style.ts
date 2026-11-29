// Alex Hormozi's writing guidelines (Affiliate Black Book), the house style for every word Komendly's AI writes for
// customers or the public. Pure TS, no imports: engine/ and kly/ COPY this file (see their Dockerfiles), and
// blog-engine/src/prompts.js keeps an inline copy of WRITING_RULES (keep the two in sync).
// styleProblems() is ADVICE only: log it or feed it to a rewrite step, never block a send on it.

const RULE_1 = `1. Keep everything below a 3rd-grade reading level. Bad: "We utilize leverage to gain higher returns on our equity checks." Good: "We borrow money so we can buy bigger stuff (and make more) than we could with our cash alone."`;
const RULE_2 = `2. Present voice. Bad: "When you're creating your sales page." Good: "When you create your sales page."`;
const RULE_3 = `3. Active, not passive. Bad: "The body was carried out of the room." Good: "We carried the body out of the room."`;
const RULE_4 = `4. Avoid adverbs whenever possible; adverbs usually mean lame verbs. Bad: "shut the door really hard". Good: "slammed the door". Avoid words like very, super, way, actually.`;
const RULE_5 = `5. Simple, short sentences: usually one comma. With two commas, cut the middle or make two sentences.`;
const RULE_5_AD = `5. Simple, short sentences: usually one comma. With two commas, cut the middle or make two sentences. Headlines, hooks and CTAs may be short fragments: one idea each, no commas needed.`;
const RULE_6 = `6. Positive language. "Don't stop" becomes "Keep going". "Don't leave the facility" becomes "Stay inside".`;
const RULE_7 = `7. Remove redundant words. "simultaneously left at the same time" becomes "left at the same time".`;
const RULE_8 = `8. Remove unnecessary words. "8 Guidelines For Writing I Live By" becomes "8 Writing Guidelines I Live By". "He was able to get out of his car" becomes "He exited his car".`;
const HEAD = "WRITING STYLE (Alex Hormozi's writing guidelines; follow them in every word you write):";
const FOOT = "These rules shape HOW you write. They never override the hard rules, facts, limits, format, labels or disclaimers given elsewhere in this prompt.";

/** Prompt block: append to the system prompt of every AI writer of customer-facing or public words. */
export const WRITING_RULES = [HEAD, RULE_1, RULE_2, RULE_3, RULE_4, RULE_5, RULE_6, RULE_7, RULE_8, FOOT].join("\n");

/** Same rules, with rule 5 adapted for ad copy (headlines and CTAs are fragments). */
export const AD_WRITING_RULES = [HEAD, RULE_1, RULE_2, RULE_3, RULE_4, RULE_5_AD, RULE_6, RULE_7, RULE_8, FOOT].join("\n");

/** Appends WRITING_RULES to a system prompt (once). */
export const withWritingRules = (system: string, rules: string = WRITING_RULES): string => (system.includes(HEAD) ? system : `${system.trimEnd()}\n\n${rules}`);

export type StyleRule = "filler" | "long_sentence" | "commas" | "passive";
export interface StyleProblem { rule: StyleRule; match: string; message: string }

export const MAX_SENTENCE_WORDS = 25;

const FILLER = ["very", "super", "really", "actually", "just", "totally", "extremely", "basically", "literally", "simply", "truly", "incredibly", "highly", "definitely"];
const FILLER_RE = new RegExp(`\\b(${FILLER.join("|")})\\b`, "gi");
// "way" only as an intensifier ("way better", "way too"), never the noun ("the way it works", "no way more").
const WAY_RE = /(^|[^\w'’])(\w+[\s]+)?way\s+(too|more|less|better|worse|faster|slower|easier|harder|cheaper|bigger|smaller|longer|shorter|higher|lower|ahead|behind)\b/gi;
const WAY_NOUN_BEFORE = new Set(["the", "a", "an", "this", "that", "one", "any", "every", "no", "each", "which", "what", "his", "her", "their", "our", "your", "my", "its", "some", "same", "other", "another", "by", "either", "neither", "best", "only", "easy", "easiest", "fast", "fastest", "simple", "simplest", "new", "right", "wrong"]);

// Passive: be-verb + optional -ly adverb + past participle. -ed participles, plus a few common irregular ones.
const PASSIVE_RE = /\b(was|were|is|are|been|being|be)\s+(?:\w+ly\s+)?([a-z]+ed|made|built|written|sent|given|taken|shown|paid|sold|told)\b/gi;
// -ed words that are adjectives or states after "is/are", not passive actions.
const NOT_PASSIVE = new Set([
  "interested", "excited", "tired", "bored", "worried", "scared", "pleased", "satisfied", "qualified", "licensed", "insured", "bonded",
  "experienced", "talented", "dedicated", "committed", "located", "based", "married", "supposed", "limited", "detailed", "crowded", "skilled",
  "advanced", "complicated", "sophisticated", "concerned", "confused", "amazed", "surprised", "thrilled", "delighted", "stressed", "overwhelmed",
  "frustrated", "annoyed", "disappointed", "impressed", "ashamed", "embarrassed", "relaxed", "prepared", "organized", "organised", "focused",
  "motivated", "determined", "involved", "connected", "related", "closed", "finished", "done", "ready", "naked", "wicked", "rugged", "sacred",
  "beloved", "aged", "ragged", "learned", "hundred", "kindred", "red", "bed", "shed", "wed", "fed", "led", "bred", "sled", "need", "indeed",
  "speed", "seed", "feed", "weed", "deed", "greed", "breed", "proceed", "succeed", "exceed", "booked", "packed", "stuck", "used", "allowed",
  "welcome", "unlimited", "automated", "customized", "customised", "personalized", "personalised", "certified", "registered", "accredited",
  "verified", "included", "required", "needed", "covered", "protected", "secured", "guaranteed", "rated", "priced", "named", "called",
]);

const stripNoise = (text: string) => text
  .replace(/https?:\/\/\S+|www\.\S+/gi, " ")
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, " ")
  .replace(/\b(e\.g|i\.e|etc|vs|mr|mrs|ms|dr|st)\./gi, "$1");

/** Sentences: split on . ! ? followed by whitespace, and on line breaks (list items and headings count alone). */
export function sentences(text: string): string[] {
  return stripNoise(text).split(/(?<=[.!?…])["'”’)]*\s+|\n+/).map((s) => s.trim()).filter((s) => /[a-z]/i.test(s));
}

const wordCount = (s: string) => (s.match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g) ?? []).length;
const clip = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Cheap deterministic style lint against WRITING_RULES (empty = clean). Advice only: flags filler/adverbs,
 * long sentences, sentences with 3+ commas and common passive patterns. Never block delivery on it.
 */
export function styleProblems(text: string, opts: { maxWords?: number } = {}): StyleProblem[] {
  const max = opts.maxWords ?? MAX_SENTENCE_WORDS;
  const clean = stripNoise(text);
  const out: StyleProblem[] = [];
  for (const m of clean.matchAll(FILLER_RE)) out.push({ rule: "filler", match: m[1]!, message: `cut "${m[1]!.toLowerCase()}" (filler/adverb): use a stronger verb or drop it` });
  for (const m of clean.matchAll(WAY_RE)) {
    const before = (m[2] ?? "").trim().toLowerCase();
    if (WAY_NOUN_BEFORE.has(before)) continue;
    out.push({ rule: "filler", match: `way ${m[3]}`, message: `cut "way" in "way ${m[3]}" (intensifier)` });
  }
  for (const s of sentences(text)) {
    const words = wordCount(s);
    if (words > max) out.push({ rule: "long_sentence", match: clip(s), message: `${words}-word sentence: make two (keep under ${max + 1})` });
    const commas = (s.replace(/(\d),(\d)/g, "$1$2").match(/,/g) ?? []).length;
    if (commas >= 3) out.push({ rule: "commas", match: clip(s), message: `${commas} commas: cut the middle or make two sentences` });
  }
  for (const m of clean.matchAll(PASSIVE_RE)) {
    const part = m[2]!.toLowerCase();
    if (NOT_PASSIVE.has(part) || (part.endsWith("ed") && (part.length < 5 || part.endsWith("eed")))) continue;
    out.push({ rule: "passive", match: m[0], message: `passive "${m[0]}": say who does it (active voice)` });
  }
  return out;
}

/** One-line summaries for logs and review-gate results (deduped, capped). */
export function styleNotes(text: string, cap = 8): string[] {
  return [...new Set(styleProblems(text).map((p) => p.message))].slice(0, cap);
}
