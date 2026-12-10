// Owner growth "Business DNA": what the website read (BrandProfile) says about the business, turned into the calm
// Pomelli-style card on /ads/growth and Ozzy's first moves. Pure TS (no Next/Prisma). Nothing here asks the owner a
// question: business type and what counts as a win are inferred, and "Looks good" confirms a brief that always validates.
import { briefSchema, type Brief, type BusinessType, type SUCCESS_DEFINITIONS } from "./contracts";
import type { BriefProposal } from "./onboarding";

export type SuccessDefinition = (typeof SUCCESS_DEFINITIONS)[number];
export type { BusinessType } from "./contracts";

export const BUSINESS_TYPE_LABELS: Record<BusinessType, string> = {
  local_service: "Local service", professional_service: "Professional service", online_store: "Online store",
};
/** The default win per business type (owner can change it with one tap). Online stores reuse paid_job, shown as "a paid order". */
export const DEFAULT_WIN: Record<BusinessType, SuccessDefinition> = {
  local_service: "booked_estimate", professional_service: "booked_consult", online_store: "paid_job",
};
/** Where customers come from, as the brief's reach field. Professional services aren't tied to a place. */
export const REACH_FOR: Record<BusinessType, Brief["reach"]> = { local_service: "local", professional_service: undefined, online_store: "online" };

const WIN_TEXT: Record<SuccessDefinition, string> = {
  booked_estimate: "a booked estimate", booked_consult: "a booked consultation", accepted_quote: "an accepted quote",
  paid_job: "a paid job", qualified_inquiry: "a qualified inquiry",
};
/** "a booked consultation"; paid_job reads "a paid order" for an online store. */
export function winText(success: SuccessDefinition, type: BusinessType): string {
  return success === "paid_job" && type === "online_store" ? "a paid order" : WIN_TEXT[success];
}
/** The wins offered on the chip menu, in the order that fits the business type. */
export function winChoices(type: BusinessType): SuccessDefinition[] {
  const first = DEFAULT_WIN[type];
  const rest: SuccessDefinition[] = type === "online_store" ? ["qualified_inquiry"] : ["booked_estimate", "booked_consult", "accepted_quote", "paid_job", "qualified_inquiry"];
  return [first, ...rest.filter((s) => s !== first)];
}

// ---------- inference ----------
export interface DnaProfile { name?: string | null; url?: string | null; mainOffer?: string | null; audience?: string | null; facts?: unknown; proof?: unknown }
const objs = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const count = (re: RegExp, s: string) => (s.match(new RegExp(re.source, "gi")) ?? []).length;

const LOCAL_RE = /\b(serving|service area|areas? we serve|near you|in your area|free estimates?|licensed and insured|same[- ]day|emergency service|on[- ]site|house calls?)\b/;
const TRADES_RE = /\b(plumb\w*|hvac|heating|air conditioning|roof\w*|electrician\w*|landscap\w*|lawn\w*|cleaning|cleaners|pest|remodel\w*|handyman|concrete|painting|painters|garage doors?|pool|movers|moving|dentist\w*|dental|salon|barber\w*|clinic|auto repair|mechanic|towing|drain\w*|water heaters?|gutters?|fenc\w*|flooring|tile|pressure washing)\b/;
const ONLINE_RE = /\b(shop now|add to cart|free shipping|ships? (free|worldwide|in)|order online|online store|e-?commerce|buy now|checkout|our products|subscribe (and|&) save|in stock|bundles?)\b/;
const STORE_RE = /\b(shop|store|boutique|products?)\b/;
const PRO_RE = /\b(consult\w*|agency|firm|advis\w*|strategy|attorneys?|lawyers?|legal|accounting|accountants?|cpa|bookkeeping|coach\w*|software|automation|development|marketing|branding|design studio|fund|financial|wealth|insurance|real estate|b2b|business owners|enterprises?|ai systems?|it services|recruit\w*|architects?|engineering)\b/;

export interface TypeGuess { type: BusinessType; scores: Record<BusinessType, number>; why: string }

/** Local service / professional service / online store from the read website. ZIPs + trades -> local; store words -> online; firms -> professional. */
export function inferBusinessType(p: DnaProfile, zips: string[] = []): TypeGuess {
  const head = `${str(p.name)} ${str(p.mainOffer)}`; // what they sell weighs 3x
  const rest = [str(p.audience), ...objs(p.facts).map((f) => str(f.claim)), ...objs(p.proof).map((f) => str(f.text))].join(" ");
  const zipCount = new Set([...zips, ...`${head} ${rest}`.match(/\b\d{5}\b/g) ?? []]).size;
  const scores: Record<BusinessType, number> = {
    local_service: (zipCount >= 3 ? 4 : zipCount) + 3 * count(TRADES_RE, head) + count(TRADES_RE, rest) + 2 * count(LOCAL_RE, `${head} ${rest}`),
    online_store: 3 * count(ONLINE_RE, head) + 2 * count(ONLINE_RE, rest) + 2 * count(STORE_RE, head) + (/shopify|woocommerce|etsy/i.test(head) ? 2 : 0),
    professional_service: 3 * count(PRO_RE, head) + count(PRO_RE, rest),
  };
  const order: BusinessType[] = ["professional_service", "local_service", "online_store"]; // ties lean professional (asks nothing about place)
  const type = order.reduce((best, t) => (scores[t] > scores[best] ? t : best), order[0]!);
  const why = type === "local_service" ? (zipCount ? `${zipCount} ZIP code${zipCount === 1 ? "" : "s"} and local service words on your site` : "local service words on your site")
    : type === "online_store" ? "shopping words on your site (cart, shipping, products)"
    : "consulting and firm words on your site";
  return { type, scores, why };
}

// ---------- display helpers ----------
/** Long website copy -> a calm line: whole words, ends with an ellipsis when cut. */
export function clipWords(s: string | null | undefined, n: number): string {
  const t = str(s);
  if (t.length <= n) return t;
  const cut = t.slice(0, n - 1).replace(/[\s,;:–-]+\S*$/, "");
  return `${(cut || t.slice(0, n - 1)).replace(/[\s,;:.]+$/, "")}…`;
}
/** "Tech consulting, private AI systems, …" -> "Tech consulting". */
export function firstOffer(offer: string | null | undefined): string {
  const t = str(offer).split(/\s*(?:,|;|\band\b|\s[–-]\s|\.)\s*/i).find((x) => x.length >= 3) ?? str(offer);
  return clipWords(t, 60);
}
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** "Practical, direct, problem-first, and focused on business outcomes." -> ["Practical", "Direct", "Problem-first", "Focused on business outcomes"]. */
export function voiceChips(voice: string | null | undefined): string[] {
  return str(voice).replace(/\.$/, "").split(/\s*(?:,|;|\/|\band\b)\s*/i).map((x) => x.trim()).filter((x) => x.length >= 3 && x.length <= 40)
    .map((x) => x.charAt(0).toUpperCase() + x.slice(1)).slice(0, 6);
}

export interface Quote { quote: string; attribution: string | null; sourceUrl: string | null }
/** Scraped testimonial text often starts with the previous card's name ("Nata Lauti Owner of X \"In my time…"): keep the quoted words. */
export function cleanQuote(raw: string): string {
  let t = str(raw);
  const open = t.search(/["“]/);
  if (open > 0 && open < 120) t = t.slice(open + 1);
  t = t.replace(/^["“]+|["”]+$/g, "").trim();
  return clipWords(t, 220);
}
/** Top quotes: real testimonials first (with who said it), then stats. Never invented: empty when the site had none. */
export function pickQuotes(proof: unknown, n = 3): Quote[] {
  const rows = objs(proof);
  const testimonials = rows.filter((r) => r.kind === "testimonial" && (str(r.quote) || str(r.text)));
  const stats = rows.filter((r) => r.kind === "stat" && str(r.text));
  const out: Quote[] = [
    ...testimonials.map((r) => ({ quote: cleanQuote(str(r.quote) || str(r.text)), attribution: str(r.attribution) || null, sourceUrl: str(r.sourceUrl) || null })),
    ...stats.map((r) => ({ quote: clipWords(str(r.text), 160), attribution: null, sourceUrl: str(r.sourceUrl) || null })),
  ].filter((q) => q.quote.length >= 12);
  return out.filter((q, i) => out.findIndex((x) => x.quote === q.quote) === i).slice(0, n);
}

/** Google Fonts family names only (letters, digits, spaces, hyphens): anything else is ignored and the fallback is used. */
export function safeFontFamily(f: unknown): string | null {
  const t = str(f);
  return /^[A-Za-z0-9][A-Za-z0-9 -]{0,60}$/.test(t) ? t : null;
}
export function googleFontHref(family: string): string {
  return `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, "+")}&display=swap`;
}

// ---------- brand colours ----------
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
function rgb(hex: string): [number, number, number] {
  let h = hex.slice(1);
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}
/** Text colour for a brand fill: white or near-black, whichever reads better. */
export const inkOn = (hex: string) => (contrast(hex, "#ffffff") >= contrast(hex, "#111111") ? "#ffffff" : "#111111");

export interface BrandTheme { primary: string; primaryInk: string; accent: string; accentInk: string }
/** The business's own colours for artifacts (email header, tagline card). Falls back to Studio night tones. */
export function brandTheme(colors: { hex: string; role?: string }[]): BrandTheme {
  const ok = colors.filter((c) => HEX.test(c.hex));
  const solid = ok.filter((c) => { const l = luminance(c.hex); return l > 0.02 && l < 0.85; });
  const primary = (ok.find((c) => c.role === "primary" && solid.includes(c)) ?? solid[0])?.hex ?? "#2a1b52";
  const accent = (solid.find((c) => c.hex.toLowerCase() !== primary.toLowerCase() && c.role === "accent") ?? solid.find((c) => c.hex.toLowerCase() !== primary.toLowerCase()))?.hex ?? primary;
  return { primary, primaryInk: inkOn(primary), accent, accentInk: inkOn(accent) };
}

// ---------- confirm with defaults ----------
export interface DnaEdits { name?: string; offer?: string; buyer?: string; type?: BusinessType; success?: SuccessDefinition }

/**
 * "Looks good": the brief from the read website + any inline edits + inferred defaults. Always passes briefSchema and
 * briefGaps (offer + success are filled by inference), so confirming can't fail on long website copy or a thin site.
 */
export function briefFromDna(o: { brief: Brief; proposal: BriefProposal | null; edits: DnaEdits; inferred: BusinessType; siteUrl?: string | null; businessName?: string | null }): Brief {
  const { brief: b, proposal: p, edits } = o;
  const type = edits.type ?? b.businessType ?? o.inferred;
  const name = str(edits.name) || b.businessName || p?.businessName?.text || str(o.businessName) || undefined;
  const offer = str(edits.offer) || b.offer || p?.offers[0]?.text || b.services[0] || (name ? `Services from ${name}` : "Our services");
  const buyer = str(edits.buyer) || b.buyer || p?.buyer?.text || undefined;
  const sourced = [...(p?.facts ?? []), ...(p?.proof ?? [])];
  const facts = [...new Set([...b.facts, ...sourced.map((f) => clipWords(f.text, 300))])].filter(Boolean).slice(0, 30);
  const sources = sourced.filter((f) => f.sourceUrl && f.sourceUrl.length <= 500).map((f) => ({ text: clipWords(f.text, 300), url: f.sourceUrl! })).slice(0, 60);
  const zips = [...new Set((b.serviceZips.length ? b.serviceZips : type === "local_service" ? p?.zips ?? [] : []).filter((z) => /^\d{5}$/.test(z)))].slice(0, 200);
  const success = edits.success ?? (edits.type && edits.type !== (b.businessType ?? o.inferred) ? undefined : b.successDefinition) ?? DEFAULT_WIN[type];
  const parsed = briefSchema.safeParse({
    ...b, businessName: name, offer, buyer, businessType: type, reach: b.reach ?? REACH_FOR[type], successDefinition: success,
    services: b.services.length ? b.services : [offer], facts, sources, serviceZips: zips,
    serviceArea: type === "local_service" ? b.serviceArea ?? p?.serviceArea?.text : b.serviceArea,
  });
  // Belt and braces: never block "Looks good". Fall back to the bare inferred brief if anything above didn't fit.
  return parsed.success ? parsed.data : briefSchema.parse({ businessName: name, offer, businessType: type, successDefinition: success, services: [offer] });
}

// ---------- first moves ----------
export type MoveId = "reply" | "ads" | "proposals" | "rebook" | "checkout";
export interface Move { id: MoveId; title: string; line: string; does: string[]; live: boolean }

export function movesFor(type: BusinessType): Move[] {
  const reply: Move = {
    id: "reply", title: "Answer every inquiry in minutes", line: "A warm first reply to each new inquiry, written from your Business DNA.", live: true,
    does: ["Reads each new inquiry from your website form the moment it lands.", "Drafts a reply in your voice using only facts you kept.", "Waits for your OK before anything is sent. You can let it send on its own later."],
  };
  const ads: Move = {
    id: "ads", title: "Ads from your website", line: "Ready-to-post ads made from your photos, colours and words.", live: true,
    does: ["Turns what your website says into 10 ads in your colours.", "Every claim comes from your site, with its source.", "You pick which ones to use."],
  };
  const third: Move = type === "local_service"
    ? { id: "rebook", title: "Rebook past customers", line: "A friendly check-in when a past customer is due again.", live: false, does: ["Finds customers whose last job was a while ago.", "Drafts a short check-in in your voice.", "Waits for your OK before anything is sent."] }
    : type === "online_store"
      ? { id: "checkout", title: "Recover abandoned checkouts", line: "A short, helpful nudge when someone leaves their cart.", live: false, does: ["Spots checkouts that didn't finish.", "Drafts a helpful note, never a fake discount.", "Waits for your OK before anything is sent."] }
      : { id: "proposals", title: "Follow up open proposals", line: "A short nudge on proposals that went quiet.", live: false, does: ["Notices proposals and quotes with no reply after a few days.", "Drafts a short follow-up in your voice.", "Waits for your OK before anything is sent."] };
  return [reply, ads, third];
}

const MOVE_WORDS: [MoveId, RegExp][] = [
  ["reply", /\b(inquir\w*|leads?|repl\w*|respond\w*|answer\w*|contact form|emails?|faster|speed)\b/i],
  ["ads", /\b(ads?|advert\w*|facebook|instagram|meta|social|new customers|reach|awareness|traffic)\b/i],
  ["proposals", /\b(proposals?|quotes?|follow[- ]?ups?|close|deals?|pipeline|consultations?)\b/i],
  ["rebook", /\b(rebook\w*|repeat|past customers?|return\w*|come back|referrals?|again)\b/i],
  ["checkout", /\b(carts?|checkouts?|abandon\w*|orders?|sales|purchases?)\b/i],
];
/** "Tell Ozzy what you want more of" -> the move that does it (only moves offered for this business), or null. */
export function matchMove(text: string, moves: Move[]): MoveId | null {
  const ids = new Set(moves.map((m) => m.id));
  return MOVE_WORDS.find(([id, re]) => ids.has(id) && re.test(text))?.[0] ?? null;
}

export interface SampleEmail { from: string; to: string; subject: string; text: string }
/** A labelled sample of a move that doesn't send yet: a deterministic template filled from the brief (no AI, no invented facts). */
export function sampleEmail(id: Exclude<MoveId, "reply" | "ads">, b: { businessName: string; offer?: string | null; signature?: string | null }): SampleEmail {
  const name = b.businessName || "our team";
  const what = lowerFirst(firstOffer(b.offer) || "your project");
  const sign = b.signature?.trim() || name;
  if (id === "proposals") return {
    from: name, to: "Jordan (sample client)", subject: `Checking in on your ${what} proposal`,
    text: `Hi Jordan,\n\nFollowing up on the proposal we sent for ${what}. Is there anything you'd like us to walk through, or anyone else on your side who should see it?\n\nIf it helps, we can go through it together on a short call this week.\n\n${sign}`,
  };
  if (id === "rebook") return {
    from: name, to: "Jordan (sample customer)", subject: `Time for your next ${what}?`,
    text: `Hi Jordan,\n\nIt's been a while since we helped you with ${what}. If it's due again, just reply to this email with a couple of days that suit you and we'll line it up.\n\n${sign}`,
  };
  return {
    from: name, to: "Jordan (sample shopper)", subject: "Still deciding?",
    text: `Hi Jordan,\n\nYou were looking at ${what} and didn't finish checking out. If a question held you up, just reply here and we'll help.\n\n${sign}`,
  };
}
