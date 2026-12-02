// Direct-response copy rules distilled from Alex Hormozi ($100M Leads, $100M Offers, Money Models launch kit),
// cut down to what a small local business's Meta ads can use. Truth and Meta policy override every technique.
// COPY_DOCTRINE goes to the planner; copyProblems() is the deterministic gate run at plan time and in QC.
// Rule J carries the house writing style (src/lib/writing-style.ts, ad variant). Style is advice: copyProblems() never rejects on it.
import { AD_WRITING_RULES } from "../../../src/lib/writing-style";

export const COPY_DOCTRINE = `DIRECT-RESPONSE COPY (every ad = callout + value + one CTA)
A. CALLOUT FIRST: the first words make the right buyer think "this is for me". Best for local: AREA + TYPE OF PERSON ("Towson homeowners", "Leeds dog owners"), the more local the better; or a trade/role/occasion label ("Salon owners", "Planning a wedding?"); or a yes-question / if-then about their situation ("If your gutters overflow every storm..."). Take the place and audience only from AUDIENCE, MAIN OFFER and FACTS. Every hook format must still make clear who it is for within the headline.
B. CALLOUT POLICY (overrides A): call out by place, trade, role, property, occasion or situation, never by a personal attribute (health, weight, money trouble, age, religion, relationship status): "Birmingham homeowners", not "Are you in debt?".
C. VALUE: make the dream outcome concrete (the result they enjoy after buying: "a dry basement by the weekend", "a table for two on Friday"), and shrink the cost side: less waiting and less effort ("we handle the permits", "book in a minute"). Prefer cutting time and effort over bigger promises. Speed, ease and proof only when FACTS or PROOF say so.
D. LIKELIHOOD: raise belief only with REAL proof from PROOF/FACTS (reviews, years, credentials, a guarantee the site states). No proof listed = no proof claimed.
E. ANGLES (What-Who-When): spread the set across pain (the cost of carrying on as now), dream outcome, proof, curiosity/unusual, the offer, another person's view (guests, partner, neighbours notice), and before/now/after. No two ads share an angle.
F. SPECIFIC BEATS VAGUE: name the actual thing, place and detail ("Same-day boiler repair in Leeds", not "Fast, reliable service"). Numbers, prices, counts, ratings and timeframes only when copied from FACTS.
G. HEADLINE: aim for two of relevance (their situation), proximity (their area), timeliness (a real season or offer date), unusual, conflict.
H. CTA: one action, verb first, naming what the click gets ("Book your free quote", "Reserve a table"). Add a reason to act now ONLY when the brief states real scarcity or urgency (limited slots, a dated or seasonal offer, a stated capacity). Otherwise give no deadline. Never invent deadlines, spots left, countdowns, discounts, bonuses or offer names.
I. NO OUTCOME GUARANTEES: never promise or guarantee leads, sales, bookings, revenue or ROI.
J. PLAIN: words a 9-year-old reads (below a 3rd-grade reading level), present tense, active voice, no adverbs or filler (very, super, really, actually, way), positive wording, no redundant or unnecessary words. Headlines and CTAs may be fragments; any full sentence keeps to one comma. Full rules below.

${AD_WRITING_RULES}`;

/** Generic CTAs that don't say what the click gets ($100M Leads: "Don't be clever, be clear"). */
export const VAGUE_CTAS = [
  "learn more", "see how it works", "follow along", "get started", "discover more", "find out more", "click here", "tap here",
  "read more", "see more", "more info", "check it out", "dont delay", "dont miss out", "act now", "click below", "explore", "see details",
];

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

const URGENCY_RE =
  /\b(today only|tonight only|this week only|limited[- ]time|limited (spots|places|slots|availability|offer|stock|spaces)|last chance|hurry|offer ends|ends (today|tonight|soon|this week|on \w+|\w+day)|while (stocks?|supplies) last|only \d+ (\w+ )?(left|remaining)|\d+ (spots?|places?|slots?|seats?|spaces?|tables?|appointments?|tickets?|rooms?) (left|remaining)|(spots?|slots?|places?) (are )?(filling|going) fast|filling up fast|selling out|almost (gone|sold out|full)|before it[’']?s gone|don[’']?t miss out|act now|deadline|expires?)\b/i;
// The business's own data counts as real urgency when it says any of this.
const SOURCE_URGENCY_RE = /\b(limited|deadline|ends|expires?|valid (until|through|till)|book by|spots? left|places? left|only \d+|seasonal|while (stocks?|supplies) last)\b/i;

const OUTCOME_WORDS = "leads|sales|results|customers|clients|bookings|revenue|roi|profits?|growth|traffic|calls|returns?|income";
const GUARANTEE_RE = new RegExp(
  `\\bguarantee[sd]?\\s+(you\\s+)?(more\\s+|new\\s+)?(${OUTCOME_WORDS})\\b|\\bguaranteed\\s+(more\\s+|new\\s+)?(${OUTCOME_WORDS})\\b|\\b(${OUTCOME_WORDS})\\s+guaranteed\\b|\\b(double|triple|2x|3x|10x)\\s+your\\s+(${OUTCOME_WORDS})\\b`,
  "i",
);

const ATTR = "overweight|obese|fat|in debt|broke|depressed|anxious|lonely|single|divorced|diabetic|balding|bald|infertile|unemployed|addicted";
const CONDITION = "debt|bad credit|anxiety|depression|acne|back pain|diabetes|hair loss|a disability|disability|arthritis|insomnia|addiction|bankruptcy|a criminal record|weight problems?";
const PERSONAL_RE = new RegExp(
  `\\b(are you|you[’']?re|feeling)\\s+(${ATTR})\\b|\\b(do you|you)\\s+(have|suffer from|struggle with|live with)\\s+(${CONDITION})\\b|\\byour\\s+(${CONDITION})\\b|\\bare you struggling\\b`,
  "i",
);

// Numbers that read as results, prices, counts or ratings: each must appear in the business's own data.
const NUMBER_CLAIM_RE =
  /[$£€]\s?\d[\d,.]*|\d[\d,.]*\s?%|\b\d[\d,.]*\+?\s+(happy |satisfied |local )?(customers|clients|reviews|families|homes|patients|members|students|projects)\b|\b\d(\.\d)?\s*(stars?|★)|\b\d+\+?\s+years? (of experience|experience|in business)\b/gi;

export interface CopyLike {
  headline: string;
  body?: string;
  cta?: string;
}

export function ctaProblem(cta: string | undefined, requireCta: boolean): string | null {
  const c = norm(cta ?? "");
  if (!c) return requireCta ? "no CTA: add one 2-4 word action naming what the click gets" : null;
  if (VAGUE_CTAS.includes(c)) return `vague CTA "${cta}": name what the click gets (e.g. "Book your free quote")`;
  if (c.split(" ").length > 5) return `CTA "${cta}" is too long: one action in 2-4 words`;
  return null;
}

/**
 * Deterministic copy problems (empty = clean). `source` is the business's own data (brief, facts, offer):
 * urgency and numbers are allowed only when it contains them.
 */
/**
 * Setting contradictions a planner invents when the brand data is thin (maxteriors, an EXTERIOR lighting company, got
 * "Which lighting fits this room?" from an empty profile). A business that positions itself as exterior/outdoor (and
 * never says interior/indoor) must not get indoor settings, and the reverse; a word its own data uses is always fine
 * (a roofer's "ceiling stain" or a lamp shop's "room" are not flagged).
 */
const INDOOR_WORDS = ["room", "rooms", "kitchen", "kitchens", "bedroom", "bedrooms", "bathroom", "bathrooms", "living room", "indoor", "indoors", "interior", "interiors", "lamp", "lamps", "chandelier", "chandeliers"];
const OUTDOOR_WORDS = ["yard", "backyard", "lawn", "patio", "patios", "deck", "garden", "gardens", "roofline", "rooflines", "outdoor", "outdoors", "exterior", "exteriors", "driveway", "porch", "landscape"];

export function categoryProblems(text: string, source: string): string[] {
  const t = ` ${norm(text)} `;
  const src = ` ${norm(source)} `;
  const has = (hay: string, words: readonly string[]) => words.filter((w) => hay.includes(` ${w} `));
  const outdoorBiz = /\b(exterior|outdoor|outdoors|landscape)\b/.test(src) && !/\b(interior|interiors|indoor|indoors)\b/.test(src);
  const indoorBiz = /\b(interior|interiors|indoor|indoors)\b/.test(src) && !/\b(exterior|outdoor|outdoors)\b/.test(src);
  const wrong = [...(outdoorBiz ? has(t, INDOOR_WORDS) : []), ...(indoorBiz ? has(t, OUTDOOR_WORDS) : [])].filter((w) => !src.includes(` ${w} `));
  return wrong.slice(0, 2).map((w) => `"${w}" contradicts what this business does (${outdoorBiz ? "exterior/outdoor" : "interior/indoor"} work): write about what its site actually sells and where`);
}

export function copyProblems(ad: CopyLike, source: string, opts: { requireCta?: boolean } = {}): string[] {
  const text = [ad.headline, ad.body ?? "", ad.cta ?? ""].join(" \n ");
  const out: string[] = [...categoryProblems(text, source)];
  const cta = ctaProblem(ad.cta, opts.requireCta ?? false);
  if (cta) out.push(cta);
  const urgency = text.match(URGENCY_RE);
  if (urgency && !SOURCE_URGENCY_RE.test(source) && !URGENCY_RE.test(source)) out.push(`invented urgency "${urgency[0]}": the business states no deadline or limit, remove it`);
  const guarantee = text.match(GUARANTEE_RE);
  if (guarantee) out.push(`promises an outcome ("${guarantee[0]}"): never guarantee leads, sales, bookings or ROI`);
  const personal = text.match(PERSONAL_RE);
  if (personal) out.push(`personal-attribute callout ("${personal[0]}"): call out by place, trade or situation instead (Meta policy)`);
  const src = source.replace(/,/g, "");
  for (const m of text.match(NUMBER_CLAIM_RE) ?? []) {
    const num = m.match(/\d[\d,]*(\.\d+)?/)?.[0]?.replace(/,/g, "");
    if (num && !new RegExp(`(^|[^\\d.])${num.replace(".", "\\.")}(?![\\d])`).test(src)) out.push(`"${m.trim()}" is not in the business's facts: remove it or copy a real figure`);
  }
  return out;
}

/** Flatten the business's own data (extraction, corrections, facts) into text for copyProblems. */
export function sourceText(...parts: unknown[]): string {
  return parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p ?? ""))).join("\n");
}
