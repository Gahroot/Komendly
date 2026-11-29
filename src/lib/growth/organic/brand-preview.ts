// Brand preview for the /tools generator pages (pure TS + zod). A visitor pastes a website; the server reads one page,
// this file pulls the brand (name, logo, colors, offer) out of the HTML and shapes 3 ad drafts. No signup needed for
// the preview; the 10 finished, designed ads come with a free account. Drafts come from the AI gateway when it answers,
// else from quickDrafts() (built only from words on the site). Nothing here invents prices, reviews or results.
import { z } from "zod";
import { AD_WRITING_RULES, withWritingRules } from "../../writing-style";

export const GENERATOR_SLUGS = [
  "ad-maker", "facebook-ad-generator", "instagram-ad-maker", "website-to-ads", "real-estate-ad-generator", "30-days-of-ads", "ad-templates",
] as const;
export type GeneratorSlug = (typeof GENERATOR_SLUGS)[number];
export const isGeneratorSlug = (v: unknown): v is GeneratorSlug => typeof v === "string" && (GENERATOR_SLUGS as readonly string[]).includes(v);

/** Meta feed text limits we hold drafts to (what shows before "See more" / gets cut on mobile). */
export const DRAFT_LIMITS = { headline: 40, primaryText: 125, overlay: 40 } as const;
export const DRAFT_CTAS = ["Learn More", "Book Now", "Get Quote", "Call Now", "Contact Us", "Get Offer", "Shop Now", "Sign Up"] as const;
export type DraftCta = (typeof DRAFT_CTAS)[number];

export interface SiteBrand {
  name: string;
  domain: string;
  description: string;
  logoUrl: string | null;
  imageUrl: string | null;
  /** Up to 4 hex colors, most "brand-like" first. */
  colors: string[];
  phone: string | null;
  /** First line on the site that reads like an offer (free, $, % off), word for word. */
  offer: string | null;
  headings: string[];
  /** Visible text (trimmed) for the AI prompt and the number check. */
  text: string;
}

export interface AdDraft { angle: string; headline: string; primaryText: string; cta: DraftCta; overlay: string }

export interface ListingInput { area: string; price: string; beds: string; baths: string; sqft: string; highlights: string }

// ------------------------------------------------------------------ HTML parsing

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
const squash = (s: string) => decodeEntities(s).replace(/\s+/g, " ").trim();

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? "").trim() : null;
}
function metaContent(html: string, key: string): string | null {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const k = (attr(tag, "property") ?? attr(tag, "name") ?? "").toLowerCase();
    if (k === key) { const c = attr(tag, "content"); if (c) return c; }
  }
  return null;
}
function absolute(href: string | null, base: URL): string | null {
  if (!href || href.startsWith("data:")) return null;
  try {
    const u = new URL(href, base);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch { return null; }
}

/** "#abc" / "#AABBCC" -> "#aabbcc"; anything else null. */
export function normalizeHex(raw: string): string | null {
  const h = raw.trim().toLowerCase().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/.test(h)) return `#${h.split("").map((c) => c + c).join("")}`;
  if (/^[0-9a-f]{6}$/.test(h)) return `#${h}`;
  return null;
}
const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
export function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function saturation(hex: string): number {
  const [r, g, b] = rgbOf(hex);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}
const distance = (a: string, b: string) => { const x = rgbOf(a), y = rgbOf(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
/** Black or white text, whichever reads better on this background. */
export const textOn = (bg: string): "#ffffff" | "#111111" => (luminance(bg) > 0.4 ? "#111111" : "#ffffff");

/** Brand palette from CSS colors: colorful ones by use first, then the darkest and lightest neutral. Max 4, no near-duplicates. */
export function pickPalette(counts: Map<string, number>, themeColor: string | null): string[] {
  const all = [...counts.entries()];
  const colorful = all.filter(([h]) => saturation(h) >= 0.35 && luminance(h) > 0.02 && luminance(h) < 0.85).sort((a, b) => b[1] - a[1]).map(([h]) => h);
  const neutral = all.filter(([h]) => !colorful.includes(h)).map(([h]) => h);
  const dark = neutral.filter((h) => luminance(h) < 0.08).sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))[0];
  const light = neutral.filter((h) => luminance(h) > 0.75 && h !== "#ffffff").sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))[0];
  const ordered = [...(themeColor ? [themeColor] : []), ...colorful, ...(dark ? [dark] : []), ...(light ? [light] : [])];
  const out: string[] = [];
  for (const h of ordered) if (!out.some((o) => distance(o, h) < 40)) out.push(h);
  return out.slice(0, 4);
}

function cssColors(html: string): Map<string, number> {
  const css = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n") + [...html.matchAll(/\sstyle\s*=\s*"([^"]*)"/gi)].map((m) => m[1]).join("\n");
  const counts = new Map<string, number>();
  const add = (h: string | null, w = 1) => { if (h) counts.set(h, (counts.get(h) ?? 0) + w); };
  for (const m of css.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) add(normalizeHex(m[1]!));
  for (const m of css.matchAll(/rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+([\d.]+%?))?\s*\)/gi)) {
    if (m[4] && parseFloat(m[4]) < (m[4].endsWith("%") ? 50 : 0.5)) continue;
    const hex = `#${[m[1], m[2], m[3]].map((v) => Math.min(255, Number(v)).toString(16).padStart(2, "0")).join("")}`;
    add(hex);
  }
  return counts;
}

const visibleText = (html: string): string => squash(html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|section|header|footer|a|button)>/gi, ". ").replace(/<[^>]+>/g, " ")).replace(/(\.\s*){2,}/g, ". ").replace(/\s+\./g, ".");

/** Offer-like sentence from the site, word for word (null when none). */
export function findOffer(text: string): string | null {
  const parts = text.split(/(?<=[.!?])\s+/).map((s) => s.replace(/^(this month:|\d{1,2}\s+)\s*/i, "").replace(/\.{2,}$/, ".").trim()).filter((s) => s.length >= 8 && s.length <= 140);
  return parts.find((s) => (/\b(free|save|discount|special|complimentary)\b|\d+%\s*off|\$\s?\d/i.test(s)) && !/cookie|privacy|shipping policy|\b(call|contact|faq)\b.*\?$/i.test(s)) ?? null;
}

/** "Acme Roofing: roof repair in Tulsa." -> "Roof repair in Tulsa." (the ad already shows the name). */
export function stripName(desc: string, name: string): string {
  if (!name || !desc.toLowerCase().startsWith(name.toLowerCase())) return desc;
  const rest = desc.slice(name.length).replace(/^\s*[:|–—-]\s*/, "").trim();
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : desc;
}

export function siteNameFrom(title: string, ogSite: string | null, domain: string): string {
  if (ogSite) return squash(ogSite).slice(0, 60);
  const first = squash(title).split(/\s[|–—·:-]\s|\s\|\s?/)[0]?.trim() ?? "";
  if (first && first.length <= 60) return first;
  const base = domain.replace(/^www\./, "").split(".")[0] ?? domain;
  return base.split(/[-_]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

/** Section titles every site has; they say nothing about the business. */
const GENERIC_HEADING = /^(what we do|services|our services|faq|faqs|about|about us|how it works|contact|contact us|reviews|testimonials|why us|why choose us|menu|home|gallery|our work|get in touch|questions)\.?$/i;

/** "+17045550191" / "704.555.0191" -> "(704) 555-0191" for US numbers; others as typed. */
export function formatPhone(raw: string): string {
  const d = raw.replace(/\D/g, "");
  const us = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  return us.length === 10 ? `(${us.slice(0, 3)}) ${us.slice(3, 6)}-${us.slice(6)}` : raw.trim();
}

/** Everything the preview shows, from one page of HTML. Pure (no network). */
export function parseBrandFromHtml(html: string, pageUrl: string): SiteBrand {
  const base = new URL(pageUrl);
  const domain = base.hostname.replace(/^www\./, "");
  const title = squash(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  const name = siteNameFrom(title, metaContent(html, "og:site_name"), domain);
  const description = stripName(squash(metaContent(html, "description") ?? metaContent(html, "og:description") ?? ""), name).slice(0, 300);
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const logoImg = imgs.find((t) => /logo/i.test(`${attr(t, "src") ?? ""} ${attr(t, "alt") ?? ""} ${attr(t, "class") ?? ""} ${attr(t, "id") ?? ""}`));
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
  const icon = (re: RegExp) => links.find((t) => re.test(attr(t, "rel") ?? ""));
  const iconTag = icon(/apple-touch-icon/i) ?? links.find((t) => /icon/i.test(attr(t, "rel") ?? "") && /\.svg(\?|$)/i.test(attr(t, "href") ?? "")) ?? icon(/\bicon\b/i);
  const logoUrl = absolute(logoImg ? attr(logoImg, "src") : null, base) ?? absolute(iconTag ? attr(iconTag, "href") : null, base);
  const imageUrl = absolute(metaContent(html, "og:image"), base) ?? absolute(imgs.map((t) => attr(t, "src")).find((s) => s && !/logo|icon|sprite|pixel/i.test(s) && /\.(jpe?g|png|webp)(\?|$)/i.test(s)) ?? null, base);
  const theme = normalizeHex(metaContent(html, "theme-color") ?? "");
  const colors = pickPalette(cssColors(html), theme);
  const telRaw = html.match(/href\s*=\s*["']tel:([+\d().\s-]{7,20})["']/i)?.[1]?.trim();
  const tel = telRaw ? formatPhone(telRaw) : null;
  const headings = [...html.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => squash(m[2]!.replace(/<[^>]+>/g, " "))).filter((h) => h.length >= 3 && h.length <= 90 && !GENERIC_HEADING.test(h)).slice(0, 8);
  const text = visibleText(html).slice(0, 4000);
  return { name, domain, description, logoUrl, imageUrl, colors, phone: tel, offer: findOffer(`${description}. ${text}`), headings, text };
}

// ------------------------------------------------------------------ drafts

/** Cut at a word boundary to fit `max` chars (no ellipsis: these are drafts the owner edits). */
export function fit(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  let out = (at > max * 0.5 ? cut.slice(0, at) : t.slice(0, max)).replace(/[\s,;:–—-]+$/, "");
  // Don't end on a dangling small word ("...with photos and a").
  for (let i = 0; i < 3 && / (a|an|and|or|the|this|that|with|for|to|of|in|on|at|your|our)$/i.test(out); i++) out = out.replace(/\s+\S+$/, "").replace(/[\s,;:–—-]+$/, "");
  return out;
}
const sentence = (s: string) => { const t = s.trim().replace(/\.{2,}$/, "."); return /[.!?]$/.test(t) ? t : `${t}.`; };

/** Money and percent figures in a draft that the source text doesn't contain (an invented offer). */
export function unsupportedNumbers(draft: Pick<AdDraft, "headline" | "primaryText" | "overlay">, source: string): string[] {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
  const src = norm(source);
  const found = `${draft.headline} ${draft.primaryText} ${draft.overlay}`.match(/\$\s?\d[\d,.]*|\d+(?:\.\d+)?\s?%/g) ?? [];
  return found.filter((f) => !src.includes(norm(f)));
}

/** Banned in our copy (house rules). */
export const BANNED_PHRASES = [/one[- ]click/i, /email verification required/i, /guarantee(d)? (results|leads|sales)/i];
export const hasBannedPhrase = (s: string) => BANNED_PHRASES.some((re) => re.test(s));

const ctaFor = (b: Pick<SiteBrand, "phone" | "offer" | "text">): DraftCta => (b.offer ? "Get Offer" : /\b(book|schedule|appointment)\b/i.test(b.text) ? "Book Now" : /\b(quote|estimate)\b/i.test(b.text) ? "Get Quote" : b.phone ? "Call Now" : "Learn More");

/** Short headline from a long line: whole sentences while they fit, else the first clause, else a word cut. */
export function shortLine(s: string, max: number = DRAFT_LIMITS.headline): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  let out = "";
  for (const part of t.split(/(?<=[.!?])\s+/)) { const next = out ? `${out} ${part}` : part; if (next.length > max) break; out = next; }
  if (out) return out;
  const clause = t.split(/[,;:–—]\s/)[0] ?? "";
  return clause.length >= 12 && clause.length <= max ? clause : fit(t, max);
}

/** 3 drafts from words already on the site (used when the AI is off, busy or wrong). Deterministic. */
export function quickDrafts(b: SiteBrand): AdDraft[] {
  const firstSentence = b.description.split(/(?<=[.!?])\s/)[0] ?? "";
  const lead = b.headings[0] ?? (firstSentence || b.name);
  const service = b.headings.find((h, i) => i > 0 && h.length >= 4 && h.length <= 30);
  const cta = ctaFor(b);
  const desc = b.description || lead;
  const svcHead = service ? (`${service} by ${b.name}`.length <= DRAFT_LIMITS.headline ? `${service} by ${b.name}` : service) : shortLine(desc);
  return [
    { angle: b.offer ? "Your offer" : "Your promise", headline: shortLine(b.offer ?? lead), primaryText: fit(b.offer ? `${sentence(b.offer)} ${sentence(lead)}` : sentence(lead), DRAFT_LIMITS.primaryText), cta, overlay: shortLine(b.offer ?? lead, DRAFT_LIMITS.overlay) },
    { angle: "What you do", headline: svcHead, primaryText: fit(sentence(service && !desc.toLowerCase().includes(service.toLowerCase()) ? `${service}. ${desc}` : desc), DRAFT_LIMITS.primaryText), cta: cta === "Get Offer" ? "Learn More" : cta, overlay: shortLine(service ?? b.name, DRAFT_LIMITS.overlay) },
    { angle: "Who you are", headline: fit(b.name, DRAFT_LIMITS.headline), primaryText: fit(`${sentence(shortLine(lead, 90))}${b.phone ? ` Call ${b.phone}.` : ` See ${b.domain}.`}`, DRAFT_LIMITS.primaryText), cta: b.phone ? "Call Now" : "Learn More", overlay: fit(b.name, DRAFT_LIMITS.overlay) },
  ];
}

/** Listing facts as one line: "3 bed · 2 bath · 1,850 sq ft · Maple Heights · $425,000". Blank parts skipped. */
export function listingFacts(l: ListingInput): string {
  return [l.beds && `${l.beds} bed`, l.baths && `${l.baths} bath`, l.sqft && `${l.sqft} sq ft`, l.area, l.price].map((x) => (x || "").trim()).filter(Boolean).join(" · ");
}
export const listingSource = (l: ListingInput, page?: SiteBrand | null) => [listingFacts(l), l.highlights, page?.text ?? ""].join(" ");

/** 3 listing drafts from the facts the agent typed (no AI). Describes the home, never the buyer (fair housing). */
export function quickListingDrafts(l: ListingInput, agent?: string | null): AdDraft[] {
  const facts = listingFacts(l);
  const where = l.area.trim() || "your area";
  const feature = l.highlights.split(/[.,;\n]/).map((s) => s.trim()).find((s) => s.length > 3) ?? "";
  const by = agent ? ` Listed by ${agent}.` : "";
  return [
    { angle: "Just listed", headline: fit(`Just listed in ${where}`, DRAFT_LIMITS.headline), primaryText: fit(`${facts}.${by} Tap to see every photo.`, DRAFT_LIMITS.primaryText), cta: "Learn More", overlay: fit("Just listed", DRAFT_LIMITS.overlay) },
    { angle: "Best feature", headline: fit(feature || `${l.beds ? `${l.beds}-bed ` : ""}home in ${where}`, DRAFT_LIMITS.headline), primaryText: fit(`${feature ? sentence(feature) : ""} ${facts}. Ask for a showing.`, DRAFT_LIMITS.primaryText), cta: "Contact Us", overlay: fit(feature || facts, DRAFT_LIMITS.overlay) },
    { angle: "Book a tour", headline: fit(l.price.trim() ? `${l.price.trim()} in ${where}` : `Tour this ${where} home`, DRAFT_LIMITS.headline), primaryText: fit(`See it before the weekend. ${facts}. Pick a time that works for you.`, DRAFT_LIMITS.primaryText), cta: "Book Now", overlay: fit("Book a tour", DRAFT_LIMITS.overlay) },
  ];
}

// ------------------------------------------------------------------ AI request + parsing

const TOOL_ASK: Record<GeneratorSlug, string> = {
  "ad-maker": "Write 3 ad drafts with 3 different angles: the offer, the main service, and trust (who they are).",
  "facebook-ad-generator": "Write 3 Facebook feed ad drafts. The first line of the primary text must stop the scroll. Angles: offer, problem the customer has, trust.",
  "instagram-ad-maker": "Write 3 Instagram ad drafts. The overlay is the big text on a Story (9:16), 6 words or fewer. Angles: offer, a look behind the scenes, trust.",
  "website-to-ads": "Write 3 ad drafts, each from a different part of the website: the offer, a service, and a line that shows proof or trust. Name the part in the angle.",
  "real-estate-ad-generator": "Write 3 real estate listing ad drafts: just listed, the best feature, book a tour. Describe the home and the area only.",
  "30-days-of-ads": "Write the 3 ads for week 1 of a 30-day ad plan: day 1 offer, day 2 proof or trust, day 3 service spotlight.",
  "ad-templates": "Write copy to fill 3 ad templates: a big offer, a photo with a headline, and an event or seasonal announcement.",
};

export const DRAFT_SCHEMA = {
  type: "object", additionalProperties: false, required: ["drafts"],
  properties: {
    drafts: {
      type: "array", minItems: 3, maxItems: 3,
      items: {
        type: "object", additionalProperties: false, required: ["angle", "headline", "primaryText", "cta", "overlay"],
        properties: {
          angle: { type: "string" }, headline: { type: "string" }, primaryText: { type: "string" },
          cta: { type: "string", enum: [...DRAFT_CTAS] }, overlay: { type: "string" },
        },
      },
    },
  },
} as const;

const SYSTEM = `You write Facebook and Instagram ad drafts for a small local business. Use only facts from the input. Never invent prices, discounts, percentages, reviews, ratings, awards, years in business or results. If the input has no offer, write without one. Headline: ${DRAFT_LIMITS.headline} characters or fewer. Primary text: ${DRAFT_LIMITS.primaryText} characters or fewer. Overlay: ${DRAFT_LIMITS.overlay} characters or fewer. Never use the words "one-click" or "guaranteed". Reply as JSON {"drafts":[{"angle","headline","primaryText","cta","overlay"}]} with exactly 3 drafts.`;
const REAL_ESTATE_RULES = "Fair housing: describe the property and the area, never the kind of person who should live there (no family status, age, religion, race, disability or gender words such as 'perfect for families' or 'ideal for retirees'). Don't call a school 'the best'.";

export function buildDraftRequest(tool: GeneratorSlug, input: { brand?: SiteBrand | null; listing?: ListingInput | null; trade?: string | null }): { system: string; prompt: string; jsonSchema: Record<string, unknown> } {
  const b = input.brand;
  const lines = [
    TOOL_ASK[tool],
    input.trade ? `Trade: ${input.trade}` : "",
    b ? `Business: ${b.name} (${b.domain})` : "",
    b?.description ? `Site description: ${b.description}` : "",
    b?.offer ? `Offer on the site (use these words): ${b.offer}` : "",
    b?.phone ? `Phone: ${b.phone}` : "",
    b?.headings.length ? `Headings: ${b.headings.join(" | ")}` : "",
    input.listing ? `Listing facts: ${listingFacts(input.listing)}\nAgent's notes: ${input.listing.highlights.slice(0, 600)}` : "",
    b?.text ? `Page text:\n${b.text.slice(0, 2500)}` : "",
  ].filter(Boolean);
  const system = withWritingRules(tool === "real-estate-ad-generator" ? `${SYSTEM}\n${REAL_ESTATE_RULES}` : SYSTEM, AD_WRITING_RULES);
  return { system, prompt: lines.join("\n"), jsonSchema: DRAFT_SCHEMA as unknown as Record<string, unknown> };
}

const DraftZ = z.object({ angle: z.string(), headline: z.string().min(2), primaryText: z.string().min(5), cta: z.string(), overlay: z.string() });
const DraftsZ = z.object({ drafts: z.array(DraftZ).min(1) });

/**
 * Checked AI drafts: lengths fitted, CTA from the list, no banned words, no money or % figures the source lacks.
 * Bad slots are filled from `fallback` (same index). Null when nothing usable came back.
 */
export function parseDrafts(raw: unknown, source: string, fallback: AdDraft[]): AdDraft[] | null {
  let val = raw;
  if (typeof val === "string") { try { val = JSON.parse(val); } catch { return null; } }
  const p = DraftsZ.safeParse(val);
  if (!p.success) return null;
  let good = 0;
  const out = fallback.slice(0, 3).map((fb, i) => {
    const d = p.data.drafts[i];
    if (!d) return fb;
    const cta = (DRAFT_CTAS as readonly string[]).includes(d.cta) ? (d.cta as DraftCta) : fb.cta;
    const draft: AdDraft = { angle: fit(d.angle, 40) || fb.angle, headline: fit(d.headline, DRAFT_LIMITS.headline), primaryText: fit(d.primaryText, DRAFT_LIMITS.primaryText), cta, overlay: fit(d.overlay || d.headline, DRAFT_LIMITS.overlay) };
    const all = `${draft.headline} ${draft.primaryText} ${draft.overlay}`;
    if (hasBannedPhrase(all) || unsupportedNumbers(draft, source).length) return fb;
    good++;
    return draft;
  });
  return good ? out : null;
}

// ------------------------------------------------------------------ request body

export const PreviewBodyZ = z.object({
  tool: z.enum(GENERATOR_SLUGS),
  url: z.string().trim().max(2048).optional(),
  trade: z.string().trim().max(60).optional(),
  listing: z.object({
    area: z.string().trim().max(80).default(""), price: z.string().trim().max(30).default(""), beds: z.string().trim().max(6).default(""),
    baths: z.string().trim().max(6).default(""), sqft: z.string().trim().max(12).default(""), highlights: z.string().trim().max(800).default(""),
  }).optional(),
  /** Usage beacon only (deterministic parts like the 30-day plan): fires free_tool_used, no fetch, no AI. */
  beacon: z.boolean().optional(),
});
export type PreviewBody = z.infer<typeof PreviewBodyZ>;

export type PreviewErrorCode = "bad_input" | "blocked" | "unreadable" | "slow" | "rate_limited" | "off";
export interface PreviewOk { ok: true; brand: SiteBrand | null; drafts: AdDraft[]; source: "ai" | "quick" }
export interface PreviewErr { ok: false; code: PreviewErrorCode; error: string }
export type PreviewResult = PreviewOk | PreviewErr;

export const PREVIEW_ERRORS: Record<PreviewErrorCode, string> = {
  bad_input: "Enter your website, like yourbusiness.com.",
  blocked: "That address isn't a public website we can read.",
  unreadable: "We couldn't read that page. Some sites block robots. Try your homepage. The full ad maker uses a real browser, so it can often still read it.",
  slow: "That site took too long to answer. Try again, or try your homepage.",
  rate_limited: "You made a lot of previews this hour. Try again later, or get your 10 free ads now.",
  off: "This tool is taking a short break. You can still get your 10 free ads from your website.",
};

/** True when a listing has enough facts to write from. */
export const listingUsable = (l: ListingInput | undefined | null): l is ListingInput => Boolean(l && (l.area || l.price || l.beds) && listingFacts(l).length >= 6);
