// Marketplace storefronts that wall every crawler but publish the same shop openly. Etsy answers browsers and fetches from
// our IPs with a DataDome 403 ("Please enable JS and disable any ad blocker"), yet serves each shop's public RSS feed
// (www.etsy.com/shop/<name>/rss: the shop's name and its recent listings with title, price, description and photo).
// crawlSite tries this before the live site; any other address returns null without a request.
import { safeFetch } from "../../net/ssrf";
import { decodeEntities, downloadImages, type CrawledPage, type CrawlLimits, type CrawlResult, type ImageCandidate } from "./crawl";

export type MarketplaceReader = (url: string, limits: CrawlLimits, signal?: AbortSignal) => Promise<CrawlResult | null>;

type FeedFetch = (url: string, opts: { maxBytes: number; timeoutMs: number; signal?: AbortSignal }) => Promise<{ url: string; status: number; contentType: string; body: Buffer }>;

const ETSY_HOST = /^(?:www\.|m\.)?etsy\.com$/i;
const ETSY_SUBDOMAIN = /^([a-z0-9][a-z0-9-]{1,40})\.etsy\.com$/i;
const NOT_A_SHOP = new Set(["www", "m", "help", "blog", "i", "img", "api", "openapi", "developers", "community", "shop", "listing"]);

/** The Etsy shop name of a shop address (etsy.com/shop/Name, etsy.com/uk/shop/Name, name.etsy.com), else null. */
export function etsyShopName(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (ETSY_HOST.test(host)) {
    const m = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?shop\/([A-Za-z0-9]{2,40})(?:[/?#]|$)/.exec(u.pathname);
    return m?.[1] ?? null;
  }
  const sub = ETSY_SUBDOMAIN.exec(host)?.[1];
  return sub && !NOT_A_SHOP.has(sub.toLowerCase()) ? sub : null;
}

export function etsyFeedUrl(shop: string): string {
  return `https://www.etsy.com/shop/${encodeURIComponent(shop)}/rss`;
}

export interface EtsyListing { title: string; url: string; price: string; description: string; image: string | null }

const tag = (xml: string, name: string) => (new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(xml)?.[1] ?? "").trim();
const text = (html: string) => decodeEntities(html.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[ \t]+/g, " ").replace(/\n\s+/g, "\n").trim();

/** Shop name and listings from an Etsy shop feed. Listing fields are double-encoded in the feed (an escaped HTML fragment). */
export function parseEtsyFeed(xml: string): { shop: string; shopUrl: string; listings: EtsyListing[] } {
  const channel = xml.split(/<item\b/i)[0] ?? "";
  const shop = text(decodeEntities(tag(channel, "title"))).replace(/^Etsy Shop for\s+/i, "").trim();
  const shopUrl = text(tag(channel, "link")).replace(/\?.*$/, "");
  const listings: EtsyListing[] = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const item = m[1] ?? "";
    const html = decodeEntities(tag(item, "description").replace(/<!\[CDATA\[|\]\]>/g, ""));
    const part = (cls: string) => text(new RegExp(`<p class="${cls}">([\\s\\S]*?)</p>`, "i").exec(html)?.[1] ?? "");
    const byShop = new RegExp(`\\s+by\\s+${shop.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
    const title = text(decodeEntities(tag(item, "title"))).replace(byShop, "");
    const link = text(tag(item, "link")).replace(/\?.*$/, "");
    if (!title || !/^https:\/\/www\.etsy\.com\/listing\//.test(link)) continue;
    listings.push({ title, url: link, price: part("price"), description: part("description") || text(html), image: /<img\b[^>]*\bsrc="([^"]+)"/i.exec(html)?.[1] ?? null });
  }
  return { shop, shopUrl, listings };
}

/** The feed's 570px photo, asked for at 1140px first (Etsy serves both sizes from the same image id). */
function photoCandidate(src: string, alt: string): ImageCandidate {
  const big = src.replace(/\/il_\d+xN\./, "/il_1140xN.");
  return { src, w: 1140, h: 860, alt, via: big === src ? [src] : [big, src] };
}

/** Pages (the shop, then one per listing) and photos for an Etsy shop, read from its public feed; null when the address isn't an Etsy shop. */
export async function crawlEtsyShop(url: string, limits: CrawlLimits, signal?: AbortSignal, deps: { fetch?: FeedFetch; images?: typeof downloadImages } = {}): Promise<CrawlResult | null> {
  const shopName = etsyShopName(url);
  if (!shopName) return null;
  const deadline = Date.now() + limits.totalTimeoutMs;
  const res = await (deps.fetch ?? safeFetch)(etsyFeedUrl(shopName), { maxBytes: 2_000_000, timeoutMs: limits.pageTimeoutMs, signal });
  if (res.status >= 400) throw new Error(`etsy feed HTTP ${res.status}`);
  const { shop, shopUrl, listings } = parseEtsyFeed(res.body.toString("utf8"));
  const name = shop || shopName;
  const finalUrl = shopUrl || `https://www.etsy.com/shop/${shopName}`;
  const line = (l: EtsyListing) => `${l.title}${l.price ? ` (${l.price})` : ""}`;
  const home: CrawledPage = {
    url: finalUrl,
    title: `${name} | Etsy shop`,
    description: `${name} sells on Etsy: ${listings.slice(0, 3).map((l) => l.title).join(", ")}`.slice(0, 300),
    og: { "og:site_name": name },
    text: [`${name} is a shop on Etsy. What it sells right now:`, ...listings.map(line)].join("\n").slice(0, limits.maxTextChars),
  };
  const pages: CrawledPage[] = [
    home,
    ...listings.slice(0, Math.max(0, limits.maxPages - 1)).map((l) => ({ url: l.url, title: `${l.title} | ${name}`, description: l.price, og: { "og:site_name": name }, text: `${line(l)}\n\n${l.description}`.slice(0, limits.maxTextChars) })),
  ];
  const candidates = listings.flatMap((l) => (l.image ? [photoCandidate(l.image, l.title)] : []));
  const images = candidates.length ? await (deps.images ?? downloadImages)(candidates, limits, deadline, signal) : [];
  return { finalUrl, pages, colors: [], fonts: [], logo: null, images, source: "feed" };
}

/** Every marketplace reader in turn (only Etsy so far): the first that knows the address answers. */
export const crawlMarketplace: MarketplaceReader = (url, limits, signal) => crawlEtsyShop(url, limits, signal);
