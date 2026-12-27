// Playwright crawler: homepage + up to ~6 key pages. Every browser request passes the
// SSRF guard (route interception; redirects are fetched hop by hop with maxRedirects 0).
import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright";
import { assertPublicUrl, BlockedUrlError, safeFetch, UA, type Resolver } from "../../net/ssrf";
import { crawlFromArchive, imageRelays, type ArchiveDeps } from "./archive";
import { crawlMarketplace, type MarketplaceReader } from "./marketplace";
import { isChallengeUrl } from "../../../../src/lib/ads/brand-freshness";

export interface CrawledPage {
  url: string;
  title: string;
  description: string;
  og: Record<string, string>;
  text: string;
  screenshot?: Buffer; // jpeg
}

/**
 * An image from the site, or through a public image relay when the site's wall answers our IP with a challenge page
 * instead of the image (the page itself may still have been read by the browser).
 */
export async function fetchImageOrRelay(src: string, opts: { maxBytes: number; timeoutMs?: number; signal?: AbortSignal }): Promise<{ status: number; contentType: string; body: Buffer; from: string } | null> {
  for (const u of [src, ...imageRelays(src)]) {
    if (opts.signal?.aborted) return null;
    try {
      const f = await safeFetch(u, opts);
      if (f.status === 200 && f.contentType.startsWith("image/")) return { status: f.status, contentType: f.contentType, body: f.body, from: u };
    } catch {
      /* next */
    }
  }
  return null;
}

/** An image to download: `via` lists the URLs to try in order (an archived copy, then the site), default [src]. */
export interface ImageCandidate { src: string; w: number; h: number; alt: string; via?: string[] }

export interface CrawledImage {
  sourceUrl: string;
  width: number;
  height: number;
  alt: string;
  bytes: Buffer;
  mime: string;
  thumb: Buffer; // small jpeg for vision classification
  /** Where the bytes came from when not sourceUrl itself (an archived copy). */
  fetchedFrom?: string;
}

export interface CrawlResult {
  finalUrl: string;
  pages: CrawledPage[];
  colors: Array<{ hex: string; weight: number; where: string }>;
  fonts: Array<{ family: string; role: "heading" | "body"; files: Array<{ url: string; bytes: Buffer; mime: string }> }>;
  logo: { sourceUrl: string; bytes: Buffer; mime: string; fetchedFrom?: string } | null;
  images: CrawledImage[];
  /**
   * "archive": the live site only showed a bot wall; pages/images come from a saved Wayback copy taken at snapshotAt.
   * "feed": a marketplace storefront (Etsy) read from its public shop feed. "profile": the workspace's saved brand profile.
   */
  source?: "live" | "archive" | "feed" | "profile";
  snapshotAt?: string;
}

export interface CrawlLimits {
  maxPages: number;
  pageTimeoutMs: number;
  totalTimeoutMs: number;
  maxImages: number;
  maxImageBytes: number;
  maxTextChars: number;
}

export const DEFAULT_LIMITS: CrawlLimits = {
  maxPages: 7,
  pageTimeoutMs: 8_000,
  totalTimeoutMs: 22_000,
  maxImages: 8,
  maxImageBytes: 8 * 1024 * 1024,
  maxTextChars: 12_000,
};

const KEY_PAGE_PATTERNS: Array<[RegExp, number]> = [
  [/pric|plans?\b/i, 10],
  [/feature|product|how-it-works|solution|platform|services?/i, 8],
  [/testimonial|review|customer|case-stud|success|stories/i, 8],
  [/about|story|team|why/i, 6],
  [/landing|start|demo|get-started|signup|trial/i, 4],
  [/faq/i, 3],
];

export function rankKeyLinks(base: string, links: Array<{ href: string; text: string }>, max: number, extra: Array<[RegExp, number]> = []): string[] {
  const origin = new URL(base).origin;
  const scored = new Map<string, number>();
  for (const l of links) {
    let u: URL;
    try {
      u = new URL(l.href, base);
    } catch {
      continue;
    }
    if (u.origin !== origin || /\.(pdf|zip|png|jpe?g|gif|svg|mp4)$/i.test(u.pathname)) continue;
    u.hash = "";
    u.search = "";
    const key = u.toString().replace(/\/$/, "");
    if (key === base.replace(/\/$/, "") || key === origin) continue;
    const hay = `${u.pathname} ${l.text}`;
    let score = 0;
    for (const [re, w] of [...KEY_PAGE_PATTERNS, ...extra]) if (re.test(hay)) score = Math.max(score, w);
    if (/blog|news|legal|privacy|terms|cookie|careers|jobs|login|sign-?in|cart|account/i.test(u.pathname)) score = 0;
    if (score > 0) scored.set(key, Math.max(scored.get(key) ?? 0, score - u.pathname.split("/").length * 0.1));
  }
  return [...scored.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([k]) => k);
}

/** SSRF guard for any engine browser context (exported for the website check-up). */
export async function guardRoute(route: Route): Promise<void> {
  const url = route.request().url();
  if (route.request().resourceType() === "media" || /\.(mp4|webm|mov|m3u8)(\?|$)/i.test(url)) return route.abort("blockedbyclient");
  if (url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
  try {
    await assertPublicUrl(url);
  } catch {
    return route.abort("blockedbyclient");
  }
  try {
    // maxRedirects 0: the browser follows redirects itself, re-entering this guard per hop.
    const resp = await route.fetch({ maxRedirects: 0, timeout: 20_000 });
    return route.fulfill({ response: resp });
  } catch {
    return route.abort("failed");
  }
}

const EXTRACT_PAGE_JS = (maxText: number) => {
  const meta = (sel: string) => document.querySelector(sel)?.getAttribute("content") ?? "";
  const og: Record<string, string> = {};
  document.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"]').forEach((m) => {
    const k = m.getAttribute("property") ?? m.getAttribute("name") ?? "";
    og[k] = m.getAttribute("content") ?? "";
  });
  const links = [...document.querySelectorAll("a[href]")].map((a) => ({
    href: (a as HTMLAnchorElement).href,
    text: (a.textContent ?? "").trim().slice(0, 80),
  }));
  return {
    title: document.title,
    description: meta('meta[name="description"]'),
    og,
    text: (document.body?.innerText ?? "").replace(/\n{3,}/g, "\n\n").slice(0, maxText),
    links,
  };
};

const BRAND_JS = () => {
  const toHex = (c: string): string | null => {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(c);
    if (!m || (m[4] !== undefined && Number(m[4]) < 0.5)) return null;
    return "#" + [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, "0")).join("");
  };
  const tally = new Map<string, { weight: number; where: string }>();
  const add = (c: string, w: number, where: string) => {
    const h = toHex(c);
    if (!h) return;
    const cur = tally.get(h);
    tally.set(h, { weight: (cur?.weight ?? 0) + w, where: cur?.where ?? where });
  };
  const sample = (sel: string, w: number, where: string, props: Array<"color" | "backgroundColor" | "borderColor">) => {
    document.querySelectorAll(sel).forEach((el, i) => {
      if (i > 40) return;
      const r = (el as HTMLElement).getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const cs = getComputedStyle(el);
      for (const p of props) add(cs[p], w, where);
    });
  };
  sample("body", 3, "bg", ["backgroundColor", "color"]);
  sample("header, nav", 3, "header", ["backgroundColor"]);
  sample("h1, h2", 3, "heading", ["color"]);
  sample("button, a[class*=btn], a[class*=button], [role=button], input[type=submit]", 5, "cta", ["backgroundColor", "color", "borderColor"]);
  sample("a", 1, "link", ["color"]);
  sample("section, footer", 1, "section", ["backgroundColor"]);
  const fontOf = (sel: string) => {
    const el = document.querySelector(sel);
    return el ? getComputedStyle(el).fontFamily : "";
  };
  // Logo candidates: things inside a link to the homepage (absolute or relative) or the header
  // win; "logo" in class/id/alt/src helps; customer-logo walls (outside header/home links) score low.
  const isHome = (a: Element | null) => {
    if (!a) return false;
    try {
      const u = new URL((a as HTMLAnchorElement).href, location.href);
      return u.origin === location.origin && (u.pathname === "/" || u.pathname === "") ;
    } catch {
      return false;
    }
  };
  const logos: Array<{ src: string; svg?: string; score: number }> = [];
  const scoreOf = (el: Element, hay: string) => {
    const r = el.getBoundingClientRect();
    let sc = 0;
    if (isHome(el.closest("a"))) sc += 6;
    if (el.closest("header,nav,[role=banner]")) sc += 3;
    if (/logo|brand/i.test(hay)) sc += 3;
    if (r.top > 400) sc -= 6; // below the fold: likely a customer-logo wall
    if (r.width < 24 || r.height < 12) sc -= 5;
    return sc;
  };
  document.querySelectorAll("img").forEach((img) => {
    const i = img as HTMLImageElement;
    const hay = `${i.className} ${i.alt} ${i.src} ${i.id}`;
    const sc = scoreOf(i, hay);
    if ((i.currentSrc || i.src) && sc >= 4) logos.push({ src: i.currentSrc || i.src, score: sc });
  });
  document.querySelectorAll("svg").forEach((s) => {
    const r = s.getBoundingClientRect();
    if (r.width < 40) return;
    const hay = `${(s.parentElement?.className ?? "").toString()} ${s.getAttribute("class") ?? ""} ${s.id} ${s.querySelector("[id*=logo i]") ? "logo" : ""} ${s.getAttribute("aria-label") ?? ""} ${s.closest("a")?.getAttribute("aria-label") ?? ""}`;
    const sc = scoreOf(s, hay) + 1; // vector beats raster at equal score
    if (sc < 4) return;
    const clone = s.cloneNode(true) as SVGElement;
    if (!clone.getAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    // Resolve currentColor so the mark keeps its rendered colour outside the page.
    const col = getComputedStyle(s).color;
    if (col) clone.setAttribute("color", col);
    if (!clone.getAttribute("width")) clone.setAttribute("width", String(Math.round(r.width)));
    if (!clone.getAttribute("height")) clone.setAttribute("height", String(Math.round(r.height)));
    logos.push({ src: "", svg: clone.outerHTML, score: sc });
  });
  const icons = [...document.querySelectorAll("link[rel*=icon]")].map((l) => (l as HTMLLinkElement).href);
  // Real content images: <img>/<picture> (natural size), og:image, and CSS background-images
  // on large hero/section blocks. Logos, icons, sprites and tiny images are skipped.
  const skip = /logo|icon|sprite|pixel|avatar|badge|flag|emoji|spinner|placeholder|blank\.gif/i;
  const imgs: Array<{ src: string; w: number; h: number; alt: string }> = [];
  document.querySelectorAll("img").forEach((el) => {
    const i = el as HTMLImageElement;
    const src = i.currentSrc || i.src;
    const r = i.getBoundingClientRect();
    const w = i.naturalWidth || Math.round(r.width);
    const h = i.naturalHeight || Math.round(r.height);
    if (!src || src.startsWith("data:") || skip.test(`${src} ${i.className} ${i.alt}`)) return;
    if (i.closest("header,nav,footer") && r.height < 120) return;
    if (w >= 300 && h >= 200) imgs.push({ src, w, h, alt: i.alt });
  });
  document.querySelectorAll("section, header, main > div, [class*=hero i], [class*=banner i], [style*=background]").forEach((el, n) => {
    if (n > 200) return;
    const bg = getComputedStyle(el).backgroundImage;
    const m = /url\(["']?([^"')]+)["']?\)/.exec(bg);
    const r = el.getBoundingClientRect();
    if (!m?.[1] || m[1].startsWith("data:") || skip.test(m[1]) || r.width < 400 || r.height < 250) return;
    try {
      imgs.push({ src: new URL(m[1], location.href).href, w: Math.round(r.width), h: Math.round(r.height), alt: "background" });
    } catch {
      /* bad url */
    }
  });
  const ogImg = document.querySelector('meta[property="og:image"]')?.getAttribute("content");
  if (ogImg) {
    try {
      imgs.push({ src: new URL(ogImg, location.href).href, w: 1200, h: 630, alt: "og:image" });
    } catch {
      /* bad url */
    }
  }
  const images = imgs;
  return {
    colors: [...tally.entries()].map(([hex, v]) => ({ hex, ...v })),
    headingFont: fontOf("h1") || fontOf("h2"),
    bodyFont: fontOf("p") || fontOf("body"),
    logos: logos.sort((a, b) => b.score - a.score).slice(0, 4),
    icons,
    images,
  };
};

/** Our own browser died or could not start (crash, launch failure, box out of threads/memory): not the site's fault. */
const BROWSER_INFRA_RE = /Target crashed|Page crashed|Target page, context or browser has been closed|Browser has been closed|browser has disconnected|browserType\.launch|Failed to launch|Executable doesn't exist|pthread_create|Resource temporarily unavailable|Cannot allocate memory|\bENOMEM\b|\bEAGAIN\b/i;

export function isBrowserInfraError(msg: string): boolean {
  return BROWSER_INFRA_RE.test(msg);
}

export class SiteUnreachableError extends Error {
  readonly userMessage: string;
  /** Every browser attempt failed because our browser crashed or could not start (30 Nov outage): worth retrying later. */
  readonly infra: boolean;
  constructor(message: string, opts: { challenged?: boolean; infra?: boolean } = {}) {
    super(message);
    this.name = "SiteUnreachableError";
    this.infra = Boolean(opts.infra);
    this.userMessage = opts.challenged
      ? "This website showed us a security check instead of its pages, and we found no saved copy of it we could read. Try again in a few minutes, or tell us what you sell."
      : "We couldn't open this website. Check the address is right and the site is publicly reachable, then try again.";
  }
}

/** Bound a promise by a deadline (rejects; the caller tears down the browser). */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<T>((_, rej) => {
      t = setTimeout(() => rej(new Error(`${what} timed out after ${ms}ms`)), ms);
    }),
  ]);
}

/**
 * Crawl with fallbacks: parallel browser crawl -> fresh browser, single tab ->
 * plain fetch + HTML parse. Only throws SiteUnreachableError/BlockedUrlError when all fail.
 */
const CHALLENGE_RE = /checking your browser|please enable js and disable any ad blocker|just a moment\.\.\.|attention required|verify(ing)? you are (a )?human|enable javascript and cookies to continue|ddos protection by|security check to access|are you a robot|access denied|request unsuccessful\. incapsula|checking the site connection|checking if the site connection is secure|sgcaptcha|robot challenge|one moment, please\.\.\./i;

/** Bot-protection interstitials (Cloudflare, SiteGround sgcaptcha, Sucuri, Imperva...): not the site's real content. */
export function isChallengePage(p: { title: string; text: string; url?: string }): boolean {
  if (isChallengeUrl(p.url)) return true;
  const t = p.text.trim();
  return (CHALLENGE_RE.test(p.title) || CHALLENGE_RE.test(t.slice(0, 600))) && t.length < 1500;
}

/**
 * The host's own "nothing here" page (closed Shopify store, parked or suspended domain), not the business: 25 Dec 2026 a closed
 * store's page became the brand "Store unavailable" and ten ads. Counted as unreadable, so the owner is asked what they sell.
 */
const DEAD_SITE_RE = /this store is (currently )?unavailable|store unavailable|this shop is (currently )?unavailable|this (domain|website) (name )?(is|may be) for sale|buy this domain|this domain is parked|domain has expired|this account has been suspended|there isn'?t a github pages site here|website (is )?not connected|looks like this domain isn'?t connected/i;
export function isDeadSitePage(p: { title: string; text: string }): boolean {
  const t = p.text.trim().replace(/[\u2018\u2019]/g, "'");
  return t.length < 600 && (DEAD_SITE_RE.test(p.title) || DEAD_SITE_RE.test(t));
}

/** Hosts/pages listed in a sitemap (<loc>) and the images it declares (<image:loc>), same-origin only. */
export function sitemapEntries(xml: string, origin: string): { pages: string[]; sitemaps: string[]; images: string[] } {
  const locs = (re: RegExp) => [...xml.matchAll(re)].map((m) => decodeEntities((m[1] ?? "").trim())).filter((u) => { try { return new URL(u).origin === origin; } catch { return false; } });
  const images = locs(/<image:loc>\s*(?:<!\[CDATA\[)?([^<\]]+)/gi);
  const all = locs(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+)/gi);
  const isMap = (u: string) => /sitemap[^/]*\.xml(\?|$)/i.test(u);
  return { pages: all.filter((u) => !isMap(u) && !/\.(png|jpe?g|webp|gif|avif|pdf)(\?|$)/i.test(u)), sitemaps: all.filter(isMap), images };
}

/** At least one page with real, readable site content. */
export function hasReadableContent(r: Pick<CrawlResult, "pages">): boolean {
  return r.pages.some((p) => p.text.trim().length >= 50 && !isChallengePage(p) && !isDeadSitePage(p));
}

/** A direct way of reading the live site (browser, plain fetch); tests replace them. */
export type CrawlAttempt = { label: string; run: (url: string, limits: CrawlLimits, signal?: AbortSignal) => Promise<CrawlResult> };

export interface CrawlOptions {
  /** Manual checks: skip the live attempts and treat them as bot-walled, so the archive fallback runs. */
  simulateChallenge?: boolean;
  /** false: never read saved copies. */
  archive?: boolean;
  archiveDeps?: ArchiveDeps;
  attempts?: CrawlAttempt[];
  resolve?: Resolver;
  /** Marketplace storefront reader (Etsy shop feed), tried before the live site; null for any other address. */
  marketplace?: MarketplaceReader;
}

/** A walled answer (403 Forbidden, 429 Too Many Requests): the site is up but refuses robots, so a saved copy is worth trying. */
const WALL_STATUS = /^HTTP (403|429)\b/;

/** The plain-fetch fallback waits longer for a slow homepage than the browser's 8 s (slow WordPress hosts timed out on both). */
export const FETCH_FALLBACK_PAGE_MS = 15_000;

const DEFAULT_ATTEMPTS: CrawlAttempt[] = [
  { label: "browser(3)", run: (u, l, s) => crawlWithBrowser(u, l, 3, s) },
  { label: "browser(1)", run: (u, l, s) => crawlWithBrowser(u, l, 1, s) },
  { label: "fetch", run: (u, l, s) => crawlWithFetch(u, { ...l, pageTimeoutMs: Math.max(l.pageTimeoutMs, FETCH_FALLBACK_PAGE_MS), totalTimeoutMs: Math.max(l.totalTimeoutMs, FETCH_FALLBACK_PAGE_MS + 10_000) }, s) },
];

/**
 * Live browser (3 tabs, then 1) and plain fetch; when none got readable content and at least one only reached a bot
 * challenge, the site's saved copy in the Internet Archive (source "archive"). Throws SiteUnreachableError when all fail.
 */
export async function crawlSite(url: string, limits: CrawlLimits = DEFAULT_LIMITS, signal?: AbortSignal, opts: CrawlOptions = {}): Promise<CrawlResult> {
  await assertPublicUrl(url, opts.resolve);
  const errors: string[] = [];
  let challenged = false;
  let browserTries = 0;
  let browserInfra = 0;
  const attempts = opts.simulateChallenge ? [] : (opts.attempts ?? DEFAULT_ATTEMPTS);
  if (opts.simulateChallenge) {
    errors.push("browser: bot challenge page (simulated)", "fetch: bot challenge page (simulated)");
    challenged = true;
  }
  // Marketplaces (Etsy) wall every crawler but publish the shop in a public feed: read that first, no browser needed.
  if (!opts.simulateChallenge) {
    try {
      const m = await (opts.marketplace ?? crawlMarketplace)(url, limits, signal);
      if (m && hasReadableContent(m)) return m;
      if (m) errors.push("feed: no readable text");
    } catch (e) {
      if (signal?.aborted) throw e;
      errors.push(`feed: ${e instanceof Error ? (e.message.split("\n")[0] ?? "") : String(e)}`);
    }
  }
  for (const a of attempts) {
    try {
      const budget = a.label === "browser(1)" ? Math.round(limits.totalTimeoutMs * 0.7) : limits.totalTimeoutMs;
      const r = await a.run(url, { ...limits, totalTimeoutMs: budget }, signal);
      if (hasReadableContent(r)) return withoutChallengePages(r, url);
      const wall = r.pages.some(isChallengePage);
      challenged ||= wall;
      errors.push(`${a.label}: ${wall ? "bot challenge page" : "no readable text"}`);
    } catch (e) {
      if (e instanceof BlockedUrlError || signal?.aborted) throw e;
      const msg = e instanceof Error ? (e.message.split("\n")[0] ?? "") : String(e);
      challenged ||= WALL_STATUS.test(msg);
      if (a.label.startsWith("browser") && isBrowserInfraError(msg)) browserInfra++;
      errors.push(`${a.label}: ${msg}`);
    }
    if (a.label.startsWith("browser")) browserTries++;
  }
  // Only a bot wall (not a dead or wrong address): read the business's own pages from their saved copy instead.
  if (challenged && opts.archive !== false) {
    try {
      const r = await crawlFromArchive(url, limits, signal, opts.archiveDeps);
      if (hasReadableContent(r)) return withoutChallengePages(r, url);
      errors.push("archive: no readable text");
    } catch (e) {
      if (signal?.aborted) throw e;
      errors.push(`archive: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  throw new SiteUnreachableError(`crawl failed: ${errors.join(" | ")}`, { challenged, infra: !challenged && browserTries > 0 && browserInfra === browserTries });
}

/** Drops challenge pages; a challenge URL never becomes the brand's URL (a profile once stored /.well-known/sgcaptcha/...). */
export function withoutChallengePages(r: CrawlResult, requested: string): CrawlResult {
  const pages = r.pages.filter((p) => !isChallengePage(p));
  const finalUrl = isChallengeUrl(r.finalUrl) ? (pages[0]?.url ?? requested) : r.finalUrl;
  return { ...r, finalUrl, pages };
}

// ---- plain fetch fallback ----------------------------------------------------
export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (m, n: string) => { const cp = Number(n); return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m; });
}

export function htmlToPage(html: string, url: string): { page: CrawledPage; links: Array<{ href: string; text: string }>; icons: string[] } {
  const attr = (tag: string, name: string) => new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1] ?? "";
  const og: Record<string, string> = {};
  let description = "";
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = attr(tag, "property") || attr(tag, "name");
    const content = decodeEntities(attr(tag, "content"));
    if (/^(og|twitter):/i.test(key)) og[key] = content;
    if (/^description$/i.test(key)) description = content;
  }
  const title = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? "");
  const links: Array<{ href: string; text: string }> = [];
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = attr(m[1] ?? "", "href");
    if (!href) continue;
    try {
      links.push({ href: new URL(href, url).toString(), text: decodeEntities((m[2] ?? "").replace(/<[^>]+>/g, " ")).trim().slice(0, 80) });
    } catch {
      /* bad href */
    }
  }
  const icons: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    if (/rel\s*=\s*["'][^"']*icon/i.test(m[0])) {
      try {
        icons.push(new URL(attr(m[0], "href"), url).toString());
      } catch {
        /* bad */
      }
    }
  }
  const text = decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(br|p|div|li|h[1-6]|section|article|tr|header|footer)\b[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return { page: { url, title, description, og, text }, links, icons };
}

/**
 * Header logo <img> candidates in raw HTML (fetch crawl: no layout to score): "logo" in alt/class/id/src wins, early
 * images (the header) help, icons/badges/partner walls lose. Lazy-load placeholders resolve to data-src / srcset.
 * Without this a bot-walled site's logo fell to its apple-touch icon (maxteriors: a mascot instead of the wordmark).
 */
export function htmlLogoCandidates(html: string, base: string): string[] {
  const out: Array<{ src: string; score: number }> = [];
  const tags = html.match(/<img\b[^>]*>/gi) ?? [];
  tags.forEach((tag, i) => {
    const attr = (n: string) => new RegExp(`\\s${n}=["']([^"']*)["']`, "i").exec(tag)?.[1] ?? "";
    const raw = [attr("data-src"), attr("src"), attr("srcset").split(/[\s,]+/)[0] ?? ""].find((v) => v && !v.startsWith("data:")) ?? "";
    if (!raw) return;
    let src: string;
    try { src = new URL(raw, base).toString(); } catch { return; }
    const hay = `${attr("alt")} ${attr("class")} ${attr("id")} ${src}`;
    let score = 0;
    if (/logo/i.test(hay)) score += 4;
    if (/custom-logo|site-logo|brand/i.test(hay)) score += 2;
    if (i < 4) score += 2;
    if (/favicon|icon|sprite|badge|payment|partner|client|award|review|google|facebook|yelp|bbb/i.test(hay)) score -= 4;
    if (score >= 4 && !out.some((o) => o.src === src)) out.push({ src, score });
  });
  return out.sort((a, b) => b.score - a.score).map((o) => o.src).slice(0, 3);
}

/** Target of a <meta http-equiv="refresh"> (SiteGround answers bots with one pointing at /.well-known/sgcaptcha). */
export function metaRefreshTarget(html: string, base: string): string | null {
  const tag = /<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/i.exec(html)?.[0];
  const raw = tag ? /content\s*=\s*["'][^"']*?url\s*=\s*([^"'\s]+)|content\s*=\s*["']\s*\d+\s*;\s*([^"'\s]+)/i.exec(tag) : null;
  const target = raw?.[1] ?? raw?.[2];
  if (!target) return null;
  try {
    return new URL(decodeEntities(target), base).toString();
  } catch {
    return null;
  }
}

async function crawlWithFetch(url: string, limits: CrawlLimits, signal?: AbortSignal): Promise<CrawlResult> {
  const deadline = Date.now() + limits.totalTimeoutMs;
  const home = await safeFetch(url, { maxBytes: 5_000_000, timeoutMs: limits.pageTimeoutMs, signal });
  if (home.status >= 400) throw new Error(`HTTP ${home.status}`);
  const h = htmlToPage(home.body.toString("utf8"), home.url);
  h.page.text = h.page.text.slice(0, limits.maxTextChars);
  const refresh = metaRefreshTarget(home.body.toString("utf8"), home.url);
  if (refresh && isChallengeUrl(refresh)) h.page.url = refresh; // marks it a challenge page (dropped later; finalUrl stays home.url)
  const pages: CrawledPage[] = [h.page];
  const logoCands: string[] = htmlLogoCandidates(home.body.toString("utf8"), home.url);
  // Homepage behind a bot wall: other pages and images are often still served (WAFs challenge "/" or HTML
  // per path). Route around it through the sitemap: its pages and declared images (a few requests, no retries).
  const challenged = isChallengePage(h.page);
  const fromMap = challenged ? await sitemapFallback(url, limits, deadline, signal) : { links: [], images: [] };
  const targets = rankKeyLinks(home.url, [...h.links, ...fromMap.links], limits.maxPages - 1);
  if (challenged && targets.length === 0) targets.push(...fromMap.links.map((l) => l.href).slice(0, limits.maxPages - 1));
  await Promise.all(
    targets.map(async (t) => {
      if (Date.now() > deadline) return;
      try {
        const r = await safeFetch(t, { maxBytes: 3_000_000, timeoutMs: Math.min(limits.pageTimeoutMs, deadline - Date.now()), signal });
        if (r.status < 400 && /html/i.test(r.contentType)) {
          const html = r.body.toString("utf8");
          const p = htmlToPage(html, r.url).page;
          pages.push({ ...p, text: p.text.slice(0, limits.maxTextChars) });
          for (const c of htmlLogoCandidates(html, r.url)) if (!logoCands.includes(c)) logoCands.push(c);
        }
      } catch {
        /* skip */
      }
    }),
  );
  pages.sort((a, b) => (a.url === home.url ? -1 : b.url === home.url ? 1 : targets.indexOf(a.url) - targets.indexOf(b.url)));
  let logo: CrawlResult["logo"] = null;
  // Header logo images first (the same wordmark on most pages), then apple-touch/icon, then og:image.
  for (const src of [...logoCands.slice(0, 3), ...h.icons.filter((i) => /apple-touch|\.svg|\.png/i.test(i)), h.page.og["og:image"] ?? ""].filter(Boolean)) {
    try {
      const f = await fetchImageOrRelay(src, { maxBytes: 2_000_000, timeoutMs: 8_000 });
      if (f) {
        logo = { sourceUrl: src, bytes: f.body, mime: f.contentType.split(";")[0] ?? "image/png", ...(f.from !== src ? { fetchedFrom: f.from } : {}) };
        break;
      }
    } catch {
      /* next */
    }
  }
  const theme = /<meta[^>]*name=["']theme-color["'][^>]*content=["']([^"']+)["']/i.exec(home.body.toString("utf8"))?.[1];
  return {
    finalUrl: home.url,
    pages,
    colors: theme && /^#[0-9a-f]{6}$/i.test(theme) ? [{ hex: theme.toLowerCase(), weight: 5, where: "theme-color" }] : [],
    fonts: [],
    logo,
    images: await downloadImages([...fetchImages(home.body.toString("utf8"), home.url, h.page.og["og:image"]), ...pages.slice(1).flatMap((p) => (p.og["og:image"] ? [{ src: p.og["og:image"], w: 1200, h: 630, alt: "og:image" }] : [])), ...fromMap.images], limits, deadline + 4_000, signal),
  };
}

/** Pages and images from /sitemap.xml (or the WordPress/Yoast index), following at most 2 child sitemaps. */
async function sitemapFallback(url: string, limits: CrawlLimits, deadline: number, signal?: AbortSignal): Promise<{ links: Array<{ href: string; text: string }>; images: Array<{ src: string; w: number; h: number; alt: string }> }> {
  const origin = new URL(url).origin;
  const queue = [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`];
  const pages = new Set<string>();
  const images = new Set<string>();
  for (let fetched = 0; queue.length && fetched < 4 && Date.now() < deadline; fetched++) {
    const u = queue.shift() ?? "";
    try {
      const r = await safeFetch(u, { maxBytes: 2_000_000, timeoutMs: Math.min(limits.pageTimeoutMs, Math.max(1_000, deadline - Date.now())), signal });
      if (r.status >= 400 || !/xml/i.test(r.contentType + r.body.subarray(0, 100).toString("utf8"))) continue;
      const e = sitemapEntries(r.body.toString("utf8"), origin);
      e.pages.forEach((p) => pages.add(p));
      e.images.forEach((i) => images.add(i));
      // Child sitemaps: pages/services first (posts and tags are least useful for a brand brief).
      const kids = e.sitemaps.sort((a, b) => Number(/page|service/i.test(b)) - Number(/page|service/i.test(a)));
      queue.unshift(...kids.slice(0, 2));
      if (pages.size >= 10) break;
    } catch {
      /* next */
    }
  }
  return { links: [...pages].map((href) => ({ href, text: "" })), images: [...images].map((src) => ({ src, w: 800, h: 600, alt: "sitemap" })) };
}

function fetchImages(html: string, base: string, og: string | undefined): Array<{ src: string; w: number; h: number; alt: string }> {
  const out: Array<{ src: string; w: number; h: number; alt: string }> = [];
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const src = /\ssrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!src || src.startsWith("data:") || /logo|icon|sprite|pixel|avatar/i.test(tag)) continue;
    try {
      out.push({ src: new URL(src, base).href, w: Number(/width=["']?(\d+)/i.exec(tag)?.[1] ?? 800), h: Number(/height=["']?(\d+)/i.exec(tag)?.[1] ?? 600), alt: /alt=["']([^"']*)/i.exec(tag)?.[1] ?? "" });
    } catch {
      /* bad */
    }
  }
  if (og) {
    try {
      out.push({ src: new URL(og, base).href, w: 1200, h: 630, alt: "og:image" });
    } catch {
      /* bad */
    }
  }
  return out;
}

const imageKey = (src: string) => {
  try {
    const u = new URL(src);
    return `${u.host}${u.pathname.replace(/[-_@](\d{2,4}x\d{0,4}|\d{2,4}w)(?=\.)/i, "")}`;
  } catch {
    return src;
  }
};

/** How long the browser waits for a self-solving bot challenge to redirect to the real page. */
export const CHALLENGE_WAIT_MS = 15_000;

/** Minimum time photo downloads always get, even past the crawl deadline. */
export const MIN_IMAGE_BUDGET_MS = 10_000;

/** Deadline for photo downloads: the crawl deadline, but never less than MIN_IMAGE_BUDGET_MS from now. */
export function imageDeadline(deadline: number, now = Date.now()): number {
  return Math.max(deadline, now + MIN_IMAGE_BUDGET_MS);
}

type ImageFetch = (url: string, maxBytes: number, signal?: AbortSignal) => Promise<{ status: number; contentType: string; body: Buffer }>;
const defaultImageFetch: ImageFetch = (url, maxBytes, signal) => safeFetch(url, { maxBytes, timeoutMs: 8_000, signal });

export async function downloadImages(
  candidates: ImageCandidate[],
  limits: CrawlLimits,
  deadline: number,
  signal?: AbortSignal,
  opts: { fetch?: ImageFetch; concurrency?: number } = {},
): Promise<CrawledImage[]> {
  const sharp = (await import("sharp")).default;
  const get = opts.fetch ?? defaultImageFetch;
  const best = new Map<string, ImageCandidate>();
  for (const c of candidates) {
    const k = imageKey(c.src);
    const cur = best.get(k);
    if (!cur || c.w * c.h > cur.w * cur.h) best.set(k, c);
  }
  const picked = [...best.values()].sort((a, b) => b.w * b.h - a.w * a.h || a.src.localeCompare(b.src)).slice(0, limits.maxImages + 6);
  // Slow pages can eat the whole crawl budget; photos still get a floor so a run never ends up
  // with zero real photos just because page loads were slow (seen under load: 0 images, AI-only ads).
  deadline = imageDeadline(deadline);
  const out: Array<CrawledImage | null> = new Array(picked.length).fill(null);
  let next = 0;
  await Promise.all(
    Array.from({ length: opts.concurrency ?? 4 }, async () => {
      for (;;) {
        const n = next++;
        const c = picked[n];
        if (!c || Date.now() > deadline || signal?.aborted) return;
        try {
          // First URL that answers with an image wins (an archived copy, then the site itself).
          let f: { status: number; contentType: string; body: Buffer } | null = null;
          let from = c.src;
          for (const u of c.via?.length ? c.via : [c.src, ...imageRelays(c.src)]) {
            const r = await get(u, limits.maxImageBytes, signal).catch(() => null);
            if (r && r.status === 200 && /^image\/(png|jpe?g|webp|gif|avif)/.test(r.contentType)) {
              f = r;
              from = u;
              break;
            }
          }
          if (!f) continue;
          const base = sharp(f.body);
          const meta = await base.metadata();
          const width = meta.width ?? c.w;
          const height = meta.height ?? c.h;
          if (width < 300 || height < 200) continue;
          let bytes = f.body;
          let mime = f.contentType.split(";")[0] ?? "image/jpeg";
          // Normalise formats renderers may not handle well (avif/gif) to PNG.
          const needPng = /avif|gif/.test(mime);
          const [pngBuf, thumb] = await Promise.all([
            needPng ? base.clone().png().toBuffer() : Promise.resolve(null),
            base.clone().resize(512, 512, { fit: "inside" }).flatten({ background: "#ffffff" }).jpeg({ quality: 60 }).toBuffer(),
          ]);
          if (pngBuf) {
            bytes = pngBuf;
            mime = "image/png";
          }
          out[n] = { sourceUrl: c.src, width, height, alt: c.alt, bytes, mime, thumb, ...(from !== c.src ? { fetchedFrom: from } : {}) };
        } catch {
          /* skip image */
        }
      }
    }),
  );
  return out.filter((x): x is CrawledImage => x !== null).slice(0, limits.maxImages);
}

const CRAWL_BROWSER_ARGS = ["--disable-dev-shm-usage", "--no-sandbox", "--disable-blink-features=AutomationControlled"];

let crawlBrowser: Promise<Browser> | null = null;
let crawlBrowserUsers = 0;
let crawlBrowserUsedAt = 0;
let crawlBrowserReaper: NodeJS.Timeout | null = null;
let crawlBrowserIdleMs = (() => {
  const n = Number(process.env.ENGINE_IDLE_CRAWL_BROWSER_MS);
  return Number.isFinite(n) && n >= 0 ? n : 90_000;
})();
let launchCrawlBrowserFn: () => Promise<Browser> = () => chromium.launch({ args: CRAWL_BROWSER_ARGS });

function ensureCrawlBrowserReaper(): void {
  if (crawlBrowserIdleMs <= 0 || crawlBrowserReaper) return;
  const every = Math.max(20, Math.min(30_000, Math.floor(crawlBrowserIdleMs / 2)));
  crawlBrowserReaper = setInterval(() => void reapIdleCrawlBrowser(), every);
  crawlBrowserReaper.unref?.();
}

async function reapIdleCrawlBrowser(): Promise<void> {
  if (!crawlBrowser || crawlBrowserUsers > 0) return;
  if (Date.now() - crawlBrowserUsedAt < crawlBrowserIdleMs) return;
  const pending = crawlBrowser;
  let b: Browser;
  try {
    b = await pending;
  } catch {
    if (crawlBrowser === pending) crawlBrowser = null;
    return;
  }
  if (crawlBrowser !== pending || crawlBrowserUsers > 0) return;
  if (Date.now() - crawlBrowserUsedAt < crawlBrowserIdleMs) return;
  if (typeof b.contexts === "function" && b.contexts().length > 0) return;
  crawlBrowser = null;
  if (crawlBrowserReaper) {
    clearInterval(crawlBrowserReaper);
    crawlBrowserReaper = null;
  }
  await b.close().catch(() => undefined);
}

function acquireCrawlBrowser(): Promise<Browser> {
  crawlBrowserUsedAt = Date.now();
  if (!crawlBrowser) {
    const pending = launchCrawlBrowserFn().then(
      (b) => {
        b.on?.("disconnected", () => {
          if (crawlBrowser === pending) crawlBrowser = null;
        });
        ensureCrawlBrowserReaper();
        return b;
      },
      (err) => {
        if (crawlBrowser === pending) crawlBrowser = null;
        throw err;
      },
    );
    crawlBrowser = pending;
  }
  return crawlBrowser;
}

/** Close the pooled crawler Chromium browser (e.g. on worker shutdown or test teardown). */
export async function closeCrawlBrowser(): Promise<void> {
  if (crawlBrowserReaper) {
    clearInterval(crawlBrowserReaper);
    crawlBrowserReaper = null;
  }
  const pending = crawlBrowser;
  crawlBrowser = null;
  if (!pending) return;
  const b = await pending.catch(() => null);
  await b?.close().catch(() => undefined);
}

/** Test-only hook to swap the crawler browser launcher and idle timeout without launching Chromium. */
export async function __configureCrawlBrowserForTest(opts?: { launch?: () => Promise<Browser>; idleMs?: number }): Promise<void> {
  await closeCrawlBrowser();
  crawlBrowserUsers = 0;
  crawlBrowserUsedAt = 0;
  launchCrawlBrowserFn = opts?.launch ?? (() => chromium.launch({ args: CRAWL_BROWSER_ARGS }));
  crawlBrowserIdleMs = opts?.idleMs ?? (() => {
    const n = Number(process.env.ENGINE_IDLE_CRAWL_BROWSER_MS);
    return Number.isFinite(n) && n >= 0 ? n : 90_000;
  })();
}

async function openCrawlContext(opts: Parameters<Browser["newContext"]>[0], signal?: AbortSignal): Promise<BrowserContext> {
  let pending = acquireCrawlBrowser();
  let browser = await pending;
  if (typeof browser.isConnected === "function" && !browser.isConnected()) {
    if (crawlBrowser === pending) crawlBrowser = null;
    await browser.close().catch(() => undefined);
    pending = acquireCrawlBrowser();
    browser = await pending;
  }
  try {
    return await browser.newContext(opts);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (signal?.aborted || !/closed|disconnected|crashed/i.test(msg)) throw err;
    if (crawlBrowser === pending) crawlBrowser = null;
    await browser.close().catch(() => undefined);
    pending = acquireCrawlBrowser();
    browser = await pending;
    return await browser.newContext(opts);
  }
}

export async function withCrawlContext<T>(
  opts: Parameters<Browser["newContext"]>[0],
  timeoutMs: number,
  signal: AbortSignal | undefined,
  fn: (ctx: BrowserContext) => Promise<T>,
): Promise<T> {
  signal?.throwIfAborted();
  crawlBrowserUsers++;
  crawlBrowserUsedAt = Date.now();
  let ctx: BrowserContext | null = null;
  let killer: NodeJS.Timeout | null = null;
  const onAbort = () => {
    void ctx?.close().catch(() => undefined);
  };
  try {
    ctx = await openCrawlContext(opts, signal);
    if (signal?.aborted) {
      await ctx.close().catch(() => undefined);
      throw signal.reason ?? new Error("aborted");
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    // Hard total deadline: close ONLY this crawl's isolated context (never the shared browser).
    killer = setTimeout(() => void ctx?.close().catch(() => undefined), timeoutMs);
    return await fn(ctx);
  } finally {
    if (killer) clearTimeout(killer);
    signal?.removeEventListener("abort", onAbort);
    await ctx?.close().catch(() => undefined);
    crawlBrowserUsers = Math.max(0, crawlBrowserUsers - 1);
    crawlBrowserUsedAt = Date.now();
  }
}

async function crawlWithBrowser(url: string, limits: CrawlLimits, tabs: number, signal?: AbortSignal): Promise<CrawlResult> {
  const deadline = Date.now() + limits.totalTimeoutMs;
  const fontFiles = new Map<string, { bytes: Buffer; mime: string }>();

  const browserPass = await withCrawlContext(
    {
      userAgent: UA,
      viewport: { width: 1280, height: 800 },
      serviceWorkers: "block",
      acceptDownloads: false,
      javaScriptEnabled: true,
    },
    limits.totalTimeoutMs + 15_000,
    signal,
    async (ctx) => {
      // tsx/esbuild (keepNames) wraps functions in __name(); define it in the page so
      // page.evaluate of our in-page functions works under both tsx and plain tsc output.
      await ctx.addInitScript({ content: "globalThis.__name = globalThis.__name || ((f) => f);" });
      await ctx.route("**/*", guardRoute);
      const fontLoads = new Set<Promise<void>>();
      ctx.on("response", (r) => {
        if (r.request().resourceType() !== "font" || fontFiles.size >= 8) return;
        const p = (async () => {
          try {
            const b = await r.body();
            if (b.length < 2_000_000) fontFiles.set(r.url(), { bytes: b, mime: r.headers()["content-type"] ?? "font/woff2" });
          } catch {
            /* ignore */
          }
        })();
        fontLoads.add(p);
        void p.finally(() => fontLoads.delete(p));
      });

      const visit = (page: Page, target: string, shot = true) => within(visitInner(page, target, shot), limits.pageTimeoutMs + 3_000, `page ${target}`);
      const visitInner = async (page: Page, target: string, shot = true) => {
        await page.goto(target, { waitUntil: "domcontentloaded", timeout: limits.pageTimeoutMs });
        await page.waitForLoadState("networkidle", { timeout: shot ? 5_000 : 2_500 }).catch(() => undefined);
        // Trigger lazy images
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2)).catch(() => undefined);
        await page.waitForTimeout(500);
        await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
        const info = await page.evaluate(EXTRACT_PAGE_JS, limits.maxTextChars);
        const screenshot = shot ? await page.screenshot({ type: "jpeg", quality: 70 }).catch(() => undefined) : undefined;
        return { info, screenshot };
      };

      const page = await ctx.newPage();
      let finalUrl = "";
      let homeInfo: Awaited<ReturnType<typeof visitInner>>["info"];
      let homeScreenshot: Buffer | undefined;
      let brand!: {
        images: ImageCandidate[];
        logos: Array<{ src: string; svg?: string | null }>;
        icons: string[];
        colors: Array<{ hex: string; weight: number; where: string }>;
        headingFont: string;
        bodyFont: string;
      };
      try {
        let home = await visit(page, url);
        // JS challenges (SiteGround sgcaptcha, Cloudflare "Just a moment") solve themselves in a real browser and
        // redirect back: wait for that once (bounded), then read the real page. Never hammer: one extra load at most.
        if (isChallengePage({ ...home.info, url: page.url() })) {
          const cleared = await page
            .waitForFunction(() => !/sgcaptcha|challenge-platform/i.test(location.href) && !/checking (the site|your browser|if the site)|just a moment|verify(ing)? you are/i.test(`${document.title} ${(document.body?.innerText ?? "").slice(0, 600)}`), undefined, { timeout: CHALLENGE_WAIT_MS, polling: 500 })
            .then(() => true, () => false);
          if (cleared) home = await within((async () => {
            await page.waitForLoadState("domcontentloaded", { timeout: limits.pageTimeoutMs }).catch(() => undefined);
            await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => undefined);
            const info = await page.evaluate(EXTRACT_PAGE_JS, limits.maxTextChars);
            const screenshot = await page.screenshot({ type: "jpeg", quality: 70 }).catch(() => undefined);
            return { info, screenshot };
          })(), limits.pageTimeoutMs + 8_000, "challenge reload");
        }
        finalUrl = page.url();
        // A load that ended on Chrome's own error page (chrome-error://chromewebdata/) is a failed load, not a blocked address:
        // let the next attempt (plain fetch) read the site (1 Dec: a roofing site's gift failed "blocked scheme chrome-error:").
        if (/^chrome-error:/i.test(finalUrl)) throw new Error(`page did not load (browser error page for ${url})`);
        await assertPublicUrl(finalUrl);
        brand = await within(page.evaluate(BRAND_JS), 8_000, "brand scan");
        homeInfo = home.info;
        homeScreenshot = home.screenshot;
      } finally {
        await page.close().catch(() => undefined);
      }

      const pages: CrawledPage[] = [
        { url: finalUrl, title: homeInfo.title, description: homeInfo.description, og: homeInfo.og, text: homeInfo.text, screenshot: homeScreenshot },
      ];
      const allImages = [...brand.images];
      // Key pages in parallel (3 tabs), results kept in rank order.
      const targets = rankKeyLinks(finalUrl, homeInfo.links, limits.maxPages - 1);
      const results: Array<{ page: CrawledPage; images: typeof brand.images } | null> = new Array(targets.length).fill(null);
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(tabs, targets.length) }, async () => {
          let tab = await ctx.newPage();
          try {
            for (;;) {
              const i = next++;
              const target = targets[i];
              if (!target || Date.now() > deadline || signal?.aborted) break;
              try {
                const p = await visit(tab, target, false);
                const extra = await within(tab.evaluate(BRAND_JS), 6_000, "brand scan");
                results[i] = { page: { url: tab.url(), title: p.info.title, description: p.info.description, og: p.info.og, text: p.info.text }, images: extra.images };
              } catch {
                // Close the tab after any timeout/error so a still-running navigation can never race the next URL.
                await tab.close().catch(() => undefined);
                if (Date.now() > deadline || signal?.aborted) return;
                tab = await ctx.newPage();
              }
            }
          } finally {
            await tab.close().catch(() => undefined);
          }
        }),
      );
      for (const r of results) {
        if (!r) continue;
        pages.push(r.page);
        allImages.push(...r.images);
      }
      if (fontLoads.size > 0) {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          Promise.allSettled([...fontLoads]),
          new Promise((r) => { timer = setTimeout(r, 500); }),
        ]).finally(() => {
          if (timer) clearTimeout(timer);
        });
      }
      return { finalUrl, pages, allImages, brand, homeOg: homeInfo.og };
    },
  );

  // Browser context is already closed above before pure HTTP image/logo downloads begin.
  const { finalUrl, pages, allImages, brand, homeOg } = browserPass;
  // Images: dedupe (ignoring CDN size params), biggest first; download 4 at a time, measure
  // real pixels and thumbnail with sharp (no page round-trips).
  const images = await downloadImages(allImages, limits, deadline + 4_000, signal);

  // Logo: best candidate, then apple-touch/icon, then og:image.
  const logoDeadline = deadline + 8_000;
  const logoTimeout = () => Math.max(1_000, Math.min(8_000, logoDeadline - Date.now()));
  let logo: CrawlResult["logo"] = null;
  for (const c of brand.logos) {
    if (c.svg) {
      logo = { sourceUrl: finalUrl, bytes: Buffer.from(c.svg), mime: "image/svg+xml" };
      break;
    }
    if (Date.now() > logoDeadline || signal?.aborted) break;
    try {
      const f = await fetchImageOrRelay(c.src, { maxBytes: 2_000_000, timeoutMs: logoTimeout(), signal });
      if (f) {
        logo = { sourceUrl: c.src, bytes: f.body, mime: f.contentType.split(";")[0] ?? "image/png", ...(f.from !== c.src ? { fetchedFrom: f.from } : {}) };
        break;
      }
    } catch {
      /* next */
    }
  }
  if (!logo && !signal?.aborted) {
    const fallbacks = [...brand.icons.filter((i) => /apple-touch|\.svg|\.png/i.test(i)), homeOg["og:image"] ?? ""].filter(Boolean);
    for (const src of fallbacks) {
      if (Date.now() > logoDeadline || signal?.aborted) break;
      try {
        const f = await fetchImageOrRelay(src, { maxBytes: 2_000_000, timeoutMs: logoTimeout(), signal });
        if (f) {
          logo = { sourceUrl: src, bytes: f.body, mime: f.contentType.split(";")[0] ?? "image/png", ...(f.from !== src ? { fetchedFrom: f.from } : {}) };
          break;
        }
      } catch {
        /* next */
      }
    }
  }

  const fontFamilies = (css: string) => css.split(",")[0]?.replace(/["']/g, "").trim() ?? "";
  const matchFiles = (fam: string) =>
    [...fontFiles.entries()]
      .filter(([u]) => u.toLowerCase().replace(/[-_ ]/g, "").includes(fam.toLowerCase().replace(/[-_ ]/g, "")))
      .map(([u, v]) => ({ url: u, ...v }));
  const fonts: CrawlResult["fonts"] = [];
  const hf = fontFamilies(brand.headingFont);
  const bf = fontFamilies(brand.bodyFont);
  if (hf) fonts.push({ family: hf, role: "heading", files: matchFiles(hf) });
  if (bf && bf !== hf) fonts.push({ family: bf, role: "body", files: matchFiles(bf) });

  return {
    finalUrl,
    pages,
    colors: brand.colors.sort((a, b) => b.weight - a.weight).slice(0, 12),
    fonts,
    logo,
    images,
  };
}
