// Competitor ad teardown (/tools/competitor-ad-teardown). Pure TS + zod (no Next/Prisma): input parsing, the AdJob
// payload/result contract, the rule-based teardown and the AI prompt + output check.
// Flow: web POST /api/ad-teardown -> AdJob `adlib_scan` (payload TeardownPayload, purpose "teardown") -> the engine's
// shared Ad Library scanner (engine/src/growth/ad-check.ts, "any other purpose" branch) writes { ok, scan, total } ->
// web GET /api/ad-teardown/<token> builds the teardown and asks the AI gateway for the plain-words write-up (cached on
// the same AdJob row). The result is only ever shown to the visitor who holds the token: never a public page.
import { z } from "zod";
import { SIGNALS } from "./adlib-report";
import { AD_CHECK_JOB_TYPE } from "./ad-check";
import { adLibraryPageUrl, parseAdlibTarget, type AdlibAd, type AdlibPageScan } from "./adlib-scan";
import { ungroundedNumbers } from "./freebies";
import { WRITING_RULES, withWritingRules } from "../writing-style";

export const TEARDOWN_TOOL_SLUG = "competitor-ad-teardown" as const;
export const TEARDOWN_JOB_TYPE = AD_CHECK_JOB_TYPE;
export const TEARDOWN_PURPOSE = "teardown" as const;
/** A live ad older than this is called stale (same line as the Meta ads audit). */
export const TEARDOWN_STALE_DAYS = 60;
/** Ads shown in the teardown (Meta embeds about 30 in the first result page). */
export const TEARDOWN_MAX_ADS = 12;

// ------------------------------------------------------------------------------------------------ input

export type TeardownTarget = { kind: "scan"; input: string } | { kind: "name"; name: string; city: string };

/** A Facebook Page link, page id or website goes straight to the scanner; anything else is a business name + city. */
export function parseTeardownInput(raw: unknown): { ok: true; target: TeardownTarget } | { ok: false; error: string } {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
  const competitor = clean(o.competitor, 300);
  const city = clean(o.city, 80);
  if (!competitor) return { ok: false, error: "Paste your competitor's Facebook Page link, or type their business name and city." };
  if (parseAdlibTarget(competitor)) return { ok: true, target: { kind: "scan", input: competitor } };
  if (/[/@]/.test(competitor) || competitor.length < 2 || competitor.length > 80) return { ok: false, error: "That doesn't look like a Facebook Page link. Use facebook.com/theirpage, their website, or their name and city." };
  if (city.length < 2) return { ok: false, error: "Add their city so we can find the right business, or paste their Facebook Page link." };
  return { ok: true, target: { kind: "name", name: competitor, city } };
}

/** Scanner input for a business found by name + city (KlyPlace row): its Ad Library page id when known, else its site. */
export function placeToScanInput(place: { id: string; domain?: string | null; website?: string | null }): string | null {
  const pageId = /^adlib:(\d{5,20})$/.exec(place.id)?.[1];
  if (pageId) return pageId;
  for (const v of [place.domain, place.website]) if (v && parseAdlibTarget(v)?.kind === "website") return v;
  return null;
}

// ------------------------------------------------------------------------------------------------ job contract

export interface TeardownPayload { token: string; input: string; purpose: typeof TEARDOWN_PURPOSE }
export const buildTeardownPayload = (token: string, input: string): TeardownPayload => ({ token, input, purpose: TEARDOWN_PURPOSE });
export const isTeardownToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{32}$/.test(t);

export type TeardownJobResult =
  | { kind: "ok"; scan: AdlibPageScan; total: number; ai: TeardownAi | null }
  | { kind: "not_found" }
  | { kind: "unavailable" };

/** Parse AdJob.result of a teardown scan (engine writes { ok, scan, total }; dead jobs { ok:false, reason }). */
export function parseTeardownResult(raw: unknown): TeardownJobResult {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const scan = r.scan as AdlibPageScan | null | undefined;
  if (r.ok === true && scan && typeof scan === "object" && Array.isArray(scan.liveAds) && typeof scan.pageId === "string") {
    const ai = TEARDOWN_AI_OUTPUT.safeParse(r.teardownAi);
    return { kind: "ok", scan, total: typeof r.total === "number" ? r.total : scan.liveAds.length, ai: ai.success ? ai.data : null };
  }
  if (r.reason === "unavailable") return { kind: "unavailable" };
  return { kind: "not_found" };
}

// ------------------------------------------------------------------------------------------------ teardown

const OFFER_IDS = ["free", "price", "percent", "deal"] as const;
const OFFER_SIGNALS = SIGNALS.filter((s) => (OFFER_IDS as readonly string[]).includes(s.id));
const OFFER_WORD: Record<string, string> = { free: "something free", price: "a price", percent: "a % off", deal: "a deal" };
/** Meta button labels that don't say what the click gets. */
export const VAGUE_BUTTONS = ["learn more", "see more", "more info", "find out more", "click here", "read more", "see details", "explore"];

export interface TeardownAd {
  adArchiveId: string;
  snapshotUrl: string;
  startedAt: string;
  runDays: number;
  format: AdlibAd["format"];
  headline: string | null;
  /** First line of the ad (what people read before "See more"). */
  hook: string;
  /** The sentence that carries the offer, or null when no offer words appear. */
  offer: string | null;
  offerKinds: string[];
  cta: string | null;
  stale: boolean;
  imageUrl?: string;
}

export interface Teardown {
  pageName: string;
  pageId: string;
  adLibraryUrl: string;
  scannedAt: string;
  /** Active ads Meta reports (can exceed `ads.length`). */
  liveCount: number;
  ads: TeardownAd[];
  longestRunDays: number | null;
  newestRunDays: number | null;
  formatMix: Record<AdlibAd["format"], number>;
  withOffer: number;
  stale: number;
  ctaMix: Array<{ cta: string; n: number }>;
  /** Rule-based lines (always present; the AI write-up replaces them on screen when it passed the checks). */
  well: string[];
  missing: string[];
}

const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** First line / sentence of the ad text (or the headline when the text is empty). */
export function hookOf(ad: Pick<AdlibAd, "body" | "headline">): string {
  const body = (ad.body ?? "").trim();
  const first = body.split(/\n+/).map((l) => l.trim()).find((l) => /[a-z0-9]/i.test(l)) ?? "";
  const sentence = first.split(/(?<=[.!?])\s+/)[0] ?? first;
  return clip(sentence || ad.headline || "", 140);
}

/** Offer words in the ad (same rule as the Ad Library report's "offer" share): which kinds, and the sentence. */
export function offerOf(ad: Pick<AdlibAd, "body" | "headline">): { kinds: string[]; text: string | null } {
  const all = `${ad.headline ?? ""}\n${ad.body ?? ""}`;
  const kinds = OFFER_SIGNALS.filter((s) => s.re.test(all)).map((s) => s.id);
  if (!kinds.length) return { kinds, text: null };
  const parts = all.split(/\n+|(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
  const hit = parts.find((p) => OFFER_SIGNALS.some((s) => s.re.test(p)));
  return { kinds, text: hit ? clip(hit, 160) : null };
}

const speaksToReader = (hook: string) => /\?|\byou(r|'re|’re)?\b/i.test(hook);

export function teardownAd(ad: AdlibAd): TeardownAd {
  const offer = offerOf(ad);
  const out: TeardownAd = {
    adArchiveId: ad.adArchiveId, snapshotUrl: ad.snapshotUrl, startedAt: ad.startedAt, runDays: ad.runDays, format: ad.format,
    headline: ad.headline ? clip(ad.headline, 120) : null, hook: hookOf(ad), offer: offer.text, offerKinds: offer.kinds, cta: ad.cta?.trim() || null,
    stale: ad.runDays > TEARDOWN_STALE_DAYS,
  };
  if (ad.imageUrl) out.imageUrl = ad.imageUrl;
  return out;
}

/** Pure: rule-based teardown of one competitor scan. Every line maps to a fact from the scan. */
export function buildTeardown(scan: AdlibPageScan, total = scan.liveAds.length): Teardown {
  const ads = scan.liveAds.slice(0, TEARDOWN_MAX_ADS).map(teardownAd);
  const all = scan.liveAds.map(teardownAd);
  const liveCount = Math.max(total, all.length);
  const formatMix: Record<AdlibAd["format"], number> = { image: 0, video: 0, carousel: 0, unknown: 0 };
  for (const a of all) formatMix[a.format]++;
  const formats = (["image", "video", "carousel"] as const).filter((f) => formatMix[f] > 0);
  const longest = all.length ? Math.max(...all.map((a) => a.runDays)) : null;
  const newest = all.length ? Math.min(...all.map((a) => a.runDays)) : null;
  const withOffer = all.filter((a) => a.offerKinds.length).length;
  const stale = all.filter((a) => a.stale).length;
  const ctas = new Map<string, number>();
  for (const a of all) if (a.cta) ctas.set(a.cta, (ctas.get(a.cta) ?? 0) + 1);
  const ctaMix = [...ctas.entries()].map(([cta, n]) => ({ cta, n })).sort((a, b) => b.n - a.n || a.cta.localeCompare(b.cta));
  const noCta = all.filter((a) => !a.cta).length;
  const vague = all.filter((a) => a.cta && VAGUE_BUTTONS.includes(a.cta.toLowerCase())).length;
  const flatHooks = all.filter((a) => a.hook && !speaksToReader(a.hook)).length;
  const longestAd = all.find((a) => a.runDays === longest);
  const kinds = [...new Set(all.flatMap((a) => a.offerKinds))].map((k) => OFFER_WORD[k] ?? k);

  const well: string[] = [];
  const missing: string[] = [];
  const n = all.length;
  if (!n) {
    missing.push("They run no ads in the US Ad Library right now. The feed in your area is open: you can be the business people see.");
  } else {
    if (longest !== null && longest >= 90 && longestAd) well.push(`Their longest ad has run ${longest} days (since ${longestAd.startedAt}). Advertisers rarely keep paying for an ad that brings nothing, so study that one first.`);
    if (liveCount >= 3) well.push(`They run ${plural(liveCount, "ad")} at once, so they can see which hook works.`);
    if (formats.length >= 2) well.push(`They mix formats: ${formats.map((f) => `${formatMix[f]} ${f}`).join(", ")}.`);
    if (withOffer) well.push(`${withOffer} of ${plural(n, "ad")} name an offer (${kinds.join(", ")}).`);
    if (newest !== null && newest <= 14) well.push(`Their newest ad started ${plural(newest, "day")} ago, so they keep testing.`);
    if (!noCta && !vague) well.push(`Every ad has a clear button${ctaMix.length ? ` (${ctaMix.slice(0, 3).map((c) => c.cta).join(", ")})` : ""}.`);

    if (!withOffer) missing.push("No ad names an offer: nothing free, no price, no % off, no deal. A clear offer is the easiest way to beat them.");
    if (formats.length === 1) missing.push(`Every ad is a${formats[0] === "image" ? "n" : ""} ${formats[0]} ad. They have no ${(["image", "video", "carousel"] as const).filter((f) => f !== formats[0]).join(" or ")} ads.`);
    if (stale && stale === n) missing.push(`All their ads are over ${TEARDOWN_STALE_DAYS} days old. People who follow them have likely seen them many times.`);
    else if (stale) missing.push(`${stale} of ${plural(n, "ad")} are over ${TEARDOWN_STALE_DAYS} days old.`);
    if (newest !== null && newest > 30) missing.push(`Their newest ad is ${newest} days old. Nothing new in a month.`);
    if (vague) missing.push(`${plural(vague, "ad uses", "ads use")} a vague button like "Learn more". One clear action ("Get a free quote") asks for more.`);
    if (noCta) missing.push(`${plural(noCta, "ad has", "ads have")} no button at all.`);
    if (flatHooks && flatHooks >= Math.ceil(n / 2)) missing.push(`${flatHooks} of ${plural(n, "first line")} don't speak to the reader: no "you" and no question.`);
    if (liveCount === 1) missing.push("They run a single ad. One ad can't tell them which hook works.");
  }
  if (!well.length && n) well.push("They are on Facebook and Instagram ads at all, which most local businesses are not.");
  if (!missing.length) missing.push("No clear gap in the public data. Beat them with a sharper offer and a newer hook.");
  return {
    pageName: scan.pageName, pageId: scan.pageId, adLibraryUrl: adLibraryPageUrl(scan.pageId), scannedAt: scan.scannedAt, liveCount, ads,
    longestRunDays: longest, newestRunDays: newest, formatMix, withOffer, stale, ctaMix, well: well.slice(0, 5), missing: missing.slice(0, 5),
  };
}

// ------------------------------------------------------------------------------------------------ AI write-up

const line = (max: number) => z.string().trim().min(8).max(max);
export const TEARDOWN_AI_OUTPUT = z.object({
  summary: line(320),
  well: z.array(line(220)).min(2).max(4),
  missing: z.array(line(220)).min(2).max(4),
  /** Three ways the visitor's own ads can beat them (angles, not copied text). */
  plays: z.array(line(200)).length(3),
});
export type TeardownAi = z.infer<typeof TEARDOWN_AI_OUTPUT>;

export const TEARDOWN_AI_SCHEMA = {
  type: "object", additionalProperties: false, required: ["summary", "well", "missing", "plays"],
  properties: {
    summary: { type: "string" },
    well: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 4 },
    missing: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 4 },
    plays: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 3 },
  },
} as const;

/** The facts the AI may use (also the source for the invented-number check). */
export function teardownFacts(t: Teardown): string {
  return [
    `Active ads: ${t.liveCount} (${t.ads.length} shown). Scanned ${t.scannedAt.slice(0, 10)}.`,
    `Formats: image ${t.formatMix.image}, video ${t.formatMix.video}, carousel ${t.formatMix.carousel}. Ads naming an offer: ${t.withOffer}. Ads over ${TEARDOWN_STALE_DAYS} days: ${t.stale}.`,
    `Longest running: ${t.longestRunDays ?? "n/a"} days. Newest: ${t.newestRunDays ?? "n/a"} days.`,
    `Buttons: ${t.ctaMix.map((c) => `${c.cta} x${c.n}`).join(", ") || "none"}.`,
    ...t.ads.map((a, i) => `Ad ${i + 1}: ${a.format}, running ${a.runDays} days since ${a.startedAt}. First line: ${JSON.stringify(a.hook)}. Headline: ${JSON.stringify(a.headline ?? "")}. Offer: ${JSON.stringify(a.offer ?? "none")}. Button: ${JSON.stringify(a.cta ?? "none")}.`),
    `Rule notes (good): ${t.well.join(" | ")}`,
    `Rule notes (missing): ${t.missing.join(" | ")}`,
  ].join("\n");
}

export function teardownPrompt(t: Teardown): { system: string; prompt: string; jsonSchema: Record<string, unknown> } {
  const system = withWritingRules([
    "You write a short, private teardown of one local competitor's live Facebook and Instagram ads for a small business owner.",
    "Use ONLY the facts given. Never add numbers, results, spend, reach or statistics that are not in the facts. Never guess why an ad works beyond what the facts show.",
    'Call the competitor "they". Never use their business name. Never insult them.',
    "summary: 2-3 sentences on what their ads lean on (offer, hook style, format, age).",
    "well: 2-4 things they do well, each tied to a fact. missing: 2-4 gaps the owner can use.",
    "plays: exactly 3 ways the owner's own ads can beat them. Each is an angle in plain words (new hook, clearer offer, a format they lack). Never tell the owner to copy their words or brand.",
    "Reply as JSON {summary, well[], missing[], plays[]}.",
  ].join("\n"), WRITING_RULES);
  return { system, prompt: `FACTS\n${teardownFacts(t)}`, jsonSchema: TEARDOWN_AI_SCHEMA as unknown as Record<string, unknown> };
}

/** Validate the AI answer: shape, no business name, no numbers that aren't in the facts. Null = use the rule lines. */
export function checkTeardownAi(raw: unknown, t: Teardown): TeardownAi | null {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
  const p = TEARDOWN_AI_OUTPUT.safeParse(v);
  if (!p.success) return null;
  const all = [p.data.summary, ...p.data.well, ...p.data.missing, ...p.data.plays].join("\n");
  if (ungroundedNumbers(all, teardownFacts(t)).length) return null;
  const name = t.pageName.trim().toLowerCase();
  if (name.length >= 3 && all.toLowerCase().includes(name)) return null;
  if (/one-click/i.test(all)) return null;
  return p.data;
}
