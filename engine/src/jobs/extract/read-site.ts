// The parts of "read a website into brand info" shared by the extract job (an ad run's first step) and the brand_refresh job
// ("Update from my website"). Moved out of extract/index.ts as-is so both do exactly the same reading; extract's behaviour is unchanged.
import { settleBrandColors } from "./brand-colors";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { analyzeLogo } from "../../render/static/logo";
import { cleanTestimonialQuote } from "./quote-clean";
import type { Extraction } from "../../../../src/lib/ads/contracts";
import { ExtractionSchema } from "../../../../src/lib/ads/contracts";
import { brandKey } from "../../storage/keys";
import type { Storage } from "../../storage/s3";
import type { JobContext } from "../context";
import { expandToSentence, isCompleteSentence, keepGrounded } from "../grounding";
import { SiteUnreachableError, type CrawlResult, type crawlSite } from "./crawl";
import { needsStoreData, withStoreData } from "./shopify-store";
import type { LlmExtraction } from "./llm";
import type { ShopifyStoreData } from "../../../../src/lib/shopify/store-data";
import { describedPage } from "../../../../src/lib/ads/described-site";

const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
  "font/woff2": "woff2",
  "font/woff": "woff",
  "font/ttf": "ttf",
  "font/otf": "otf",
};

export function hashName(buf: Buffer, mime: string): string {
  return `${createHash("sha1").update(buf).digest("hex").slice(0, 16)}.${EXT[mime] ?? "bin"}`;
}

/** Dominant vivid colour of the logo (same analysis the static renderer uses). */
export async function logoVividColor(bytes: Buffer, mime: string, scratch: string): Promise<string | null> {
  const dir = await mkdtemp(path.join(scratch, "logo-"));
  try {
    const file = path.join(dir, `logo.${EXT[mime] ?? "png"}`);
    await writeFile(file, bytes);
    const info = await analyzeLogo(file);
    return info?.vivid ?? null;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function domainOf(url: string): string {
  return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
}

/** Fields listed in BrandProfile.userEdited (object of booleans or array of names). */
export function editedFields(userEdited: unknown): Set<string> {
  if (Array.isArray(userEdited)) return new Set(userEdited.filter((x): x is string => typeof x === "string"));
  if (userEdited && typeof userEdited === "object") {
    return new Set(Object.entries(userEdited).filter(([, v]) => Boolean(v)).map(([k]) => k));
  }
  return new Set();
}

/**
 * Crawl the site; a Shopify store behind its password page (or an unreachable crawl with store data) is filled from the store data.
 * Errors come back as thrown (BlockedUrlError, SiteUnreachableError, ...): each caller words them for its own reader.
 */
export async function crawlBrandSite(crawlFn: typeof crawlSite, url: string, shopifyStore: ShopifyStoreData | null, signal?: AbortSignal, described?: string | null): Promise<CrawlResult> {
  if (!described) return crawlOrStore(crawlFn, url, shopifyStore, signal);
  // The owner described the business because the site couldn't be read (or said too little): read what can be read, then add her words
  // as the first page. When nothing can be read, her words are all there is (no logo, colours or photos).
  let crawl: CrawlResult | null = null;
  try {
    crawl = await crawlOrStore(crawlFn, url, shopifyStore, signal);
  } catch (e) {
    if (!(e instanceof SiteUnreachableError)) throw e;
  }
  const page = describedPage(url, described);
  return crawl ? { ...crawl, pages: [page, ...crawl.pages] } : { finalUrl: url, pages: [page], colors: [], fonts: [], logo: null, images: [] };
}

/** The same address with "www." added or taken off (some hosts, like www.shop.myshopify.com, only answer one way); null when it has no usable host. */
export function alternateHostUrl(url: string): string | null {
  try {
    const u = new URL(url);
    u.hostname = u.hostname.startsWith("www.") ? u.hostname.slice(4) : `www.${u.hostname}`;
    return u.hostname.includes(".") ? u.toString() : null;
  } catch {
    return null;
  }
}

/** One crawl, and when the site can't be opened, one more try on the other form of the host (a bot wall is never retried or worked around). */
async function crawlWithHostRetry(crawlFn: typeof crawlSite, url: string, signal?: AbortSignal): Promise<CrawlResult> {
  try {
    return await crawlFn(url, undefined, signal);
  } catch (e) {
    const alt = e instanceof SiteUnreachableError && !/bot challenge/i.test(e.message) && !signal?.aborted ? alternateHostUrl(url) : null;
    if (!alt) throw e;
    try {
      return await crawlFn(alt, undefined, signal);
    } catch {
      throw e; // report the address she gave us
    }
  }
}

async function crawlOrStore(crawlFn: typeof crawlSite, url: string, shopifyStore: ShopifyStoreData | null, signal?: AbortSignal): Promise<CrawlResult> {
  let crawl: CrawlResult;
  try {
    crawl = await crawlWithHostRetry(crawlFn, url, signal);
  } catch (e) {
    if (!(e instanceof SiteUnreachableError) || !shopifyStore) throw e;
    crawl = await withStoreData(null, shopifyStore, url, signal);
  }
  if (shopifyStore && needsStoreData(crawl)) crawl = await withStoreData(crawl, shopifyStore, url, signal);
  return crawl;
}

const GENERIC_TITLE = /^(home|homepage|welcome|index|untitled)$/i;

/** A name and a one-line offer straight from the page's own title, site name and description, for when the AI came back empty-handed. */
export function siteBasics(crawl: Pick<CrawlResult, "pages">): { brandName: string; mainOffer: string } {
  const clip = (t: string, n: number) => t.replace(/\s+/g, " ").trim().slice(0, n);
  let brandName = "";
  let mainOffer = "";
  for (const p of crawl.pages) {
    if (!brandName) {
      const site = clip(p.og["og:site_name"] ?? "", 80);
      const titled = p.title.split(/\s+[|\-\u2013\u2014\u00b7:]\s+/).map((t) => clip(t, 80)).find((t) => t && !GENERIC_TITLE.test(t));
      brandName = site || titled || "";
    }
    if (!mainOffer) {
      const d = clip(p.og["og:description"] || p.description, 300);
      if (d.length >= 20) mainOffer = d;
    }
  }
  return { brandName, mainOffer };
}

/** Start storing the logo, photos and font files of a crawl under the brand's own keys. Resolves (all `puts`) when everything is stored. */
export function planBrandUploads(storage: Storage, workspaceId: string, bp: string, crawl: CrawlResult, opts: { fonts?: boolean } = {}): {
  logoKey: string | null;
  imageKeys: string[];
  fonts: Extraction["fonts"];
  puts: Array<Promise<unknown>>;
} {
  const puts: Array<Promise<unknown>> = [];
  const logoKey = crawl.logo ? brandKey(workspaceId, bp, "logo", hashName(crawl.logo.bytes, crawl.logo.mime)) : null;
  if (crawl.logo && logoKey) puts.push(storage.put(logoKey, crawl.logo.bytes, crawl.logo.mime));
  const imageKeys = crawl.images.map((im) => {
    const key = brandKey(workspaceId, bp, "assets", hashName(im.bytes, im.mime));
    puts.push(storage.put(key, im.bytes, im.mime));
    return key;
  });
  const fonts: Extraction["fonts"] = crawl.fonts.map((f) => {
    const file = f.files[0];
    if (!file || opts.fonts === false) return { family: f.family, role: f.role };
    const mime = file.mime.split(";")[0] ?? "font/woff2";
    const sourceUrl = brandKey(workspaceId, bp, "fonts", hashName(file.bytes, mime));
    puts.push(storage.put(sourceUrl, file.bytes, mime));
    return { family: f.family, role: f.role, sourceUrl };
  });
  return { logoKey, imageKeys, fonts, puts };
}

/** Everything a brand profile needs from one reading: the checked extraction, plus the logo's own accent colour when it was added. */
export interface ReadExtraction {
  extraction: Extraction;
  logoAccent: string | null;
  dropped: { pains: number; proof: number; facts: number };
}

/**
 * Ground the model's answer in the crawled text (items whose quote isn't on a page are dropped), complete testimonial sentences,
 * pair photos with their classification, settle the colours (the logo's own hue included) and validate the whole thing.
 */
export async function assembleExtraction(
  ctx: Pick<JobContext, "config">,
  crawl: CrawlResult,
  llm: LlmExtraction,
  up: { domain: string; logoKey: string | null; imageKeys: string[]; fonts: Extraction["fonts"] },
): Promise<ReadExtraction> {
  const pageTexts = crawl.pages.map((p) => ({ url: p.url, text: `${p.title}\n${p.description}\n${p.text}` }));
  const pains = keepGrounded(llm.pains, pageTexts);
  const proof0 = keepGrounded(llm.proof, pageTexts);
  // Testimonials must be complete sentences, verbatim: expand fragments from the page text.
  const proof = {
    dropped: proof0.dropped,
    kept: proof0.kept.map((p) => {
      if (p.kind !== "testimonial" || !p.quote) return p;
      const cleaned = cleanTestimonialQuote(p.quote);
      if (cleaned.attribution) p = { ...p, quote: cleaned.quote, text: cleanTestimonialQuote(p.text).quote, attribution: p.attribution ?? cleaned.attribution };
      const page = pageTexts.find((t) => t.url === p.sourceUrl);
      const full = page ? expandToSentence(p.quote, page.text) : null;
      return full && isCompleteSentence(full) ? { ...p, quote: full } : { ...p, complete: false };
    }),
  };
  const facts = keepGrounded(llm.facts, pageTexts);

  const classByIndex = new Map(llm.images.map((c) => [c.id.replace(/^img/, ""), c]));
  // Unclassified photos are assumed to contain faces (never altered).
  const assets: Extraction["assets"] = crawl.images.map((im, i) => {
    const cls = classByIndex.get(String(i));
    return { key: up.imageKeys[i] ?? "", sourceUrl: im.sourceUrl, kind: cls?.kind ?? "other", width: im.width, height: im.height, hasFace: cls?.hasFace ?? true, ...(cls?.shows?.trim() ? { shows: cls.shows.trim().replace(/\s+/g, " ").slice(0, 120) } : {}) };
  });

  let logoAccent: string | null = null;
  const measured = new Set(crawl.colors.map((c) => c.hex.toLowerCase()));
  const colors = llm.colors
    .map((c): { hex: string; role: string } => ({ hex: c.hex.toLowerCase(), role: c.role }))
    .filter((c) => measured.has(c.hex) || /^#[0-9a-f]{6}$/.test(c.hex));
  if (colors.length === 0) for (const c of crawl.colors.slice(0, 4)) colors.push({ hex: c.hex, role: c.where });

  // Logo colours: the palette from CSS often misses the brand hue that only lives in the logo.
  if (crawl.logo) {
    const vivid = await logoVividColor(crawl.logo.bytes, crawl.logo.mime, ctx.config.scratchDir);
    if (vivid && !colors.some((c) => c.hex.toLowerCase() === vivid.toLowerCase())) colors.unshift({ hex: vivid.toLowerCase(), role: "accent" });
    logoAccent = vivid?.toLowerCase() ?? null;
  }

  // Keep what the brand owns (logo, buttons, headlines) and drop the page's own greys, taupes and near-duplicates.
  const measuredBy = new Map(crawl.colors.map((c) => [c.hex.toLowerCase(), { weight: c.weight, where: c.where }] as const));
  const logoSourced = colors.map((c) => (logoAccent && c.hex.toLowerCase() === logoAccent ? { ...c, source: "logo" } : c));
  const settled = settleBrandColors(logoSourced, measuredBy);
  if (settled.length >= 1) colors.splice(0, colors.length, ...settled.map((c) => ({ hex: c.hex, role: c.role })));

  const landingPage = crawl.pages.some((p) => p.url === llm.landingPage) ? llm.landingPage : crawl.finalUrl;
  const extraction: Extraction = ExtractionSchema.parse({
    url: crawl.finalUrl,
    domain: up.domain,
    brandName: llm.brandName,
    audience: llm.audience,
    mainOffer: llm.mainOffer,
    pains: pains.kept,
    proof: proof.kept,
    facts: facts.kept,
    landingPage,
    suggestedGoal: llm.suggestedGoal,
    voice: llm.voice,
    colors,
    fonts: up.fonts,
    logoKey: up.logoKey,
    assets,
  });
  return { extraction, logoAccent, dropped: { pains: pains.dropped.length, proof: proof.dropped.length, facts: facts.dropped.length } };
}

/** The BrandProfile columns an extraction fills (the logo's own accent colour is marked `source: "logo"`). */
export function profileFieldsOf(extraction: Extraction, logoAccent: string | null, url: string): Record<string, unknown> {
  return {
    url,
    name: extraction.brandName,
    colors: extraction.colors.map((c) => (c.role === "accent" && c.hex === logoAccent ? { ...c, source: "logo" } : c)),
    fonts: extraction.fonts,
    logoKey: extraction.logoKey,
    assets: extraction.assets,
    audience: extraction.audience,
    mainOffer: extraction.mainOffer,
    pains: extraction.pains,
    proof: extraction.proof,
    facts: extraction.facts,
    landingPage: extraction.landingPage,
    voice: extraction.voice,
  };
}
