// Saved-copy fallback for a site that only shows us a bot wall (SiteGround sgcaptcha, Cloudflare...) from datacenter IPs.
// Reads the business's own pages from the Internet Archive's Wayback Machine: CDX lists recent snapshots, `id_` URLs return
// the raw archived HTML/images (no toolbar, no rewriting). Pages keep their original URLs (grounding, landing page, the
// brand's domain); only the bytes come from web.archive.org. Images the archive never saved are tried once on the site itself
// (WAFs often wall HTML but serve /wp-content/uploads). Polite: a handful of sequential-ish requests, a Komendly User-Agent,
// no retries. crawlSite calls this only after the live browser and fetch crawls hit a challenge.
import { log } from "../../log";
import { safeFetch } from "../../net/ssrf";
import {
  downloadImages,
  htmlLogoCandidates,
  htmlToPage,
  isChallengePage,
  rankKeyLinks,
  type CrawledPage,
  type CrawlLimits,
  type CrawlResult,
  type ImageCandidate,
} from "./crawl";

export interface FetchResp { url: string; status: number; contentType: string; body: Buffer }
export type Fetcher = (url: string, opts: { maxBytes?: number; timeoutMs?: number; signal?: AbortSignal }) => Promise<FetchResp>;
/** Test seams: archive requests, requests to the site itself (images/logo not in the archive), the clock. */
export interface ArchiveDeps { archiveFetch?: Fetcher; liveFetch?: Fetcher; now?: () => number }

export const ARCHIVE_UA = "KomendlyBot/1.0 (+https://www.komendly.com; reads a business's own site to make its ads)";
const ARCHIVE_HOSTS = new Set(["web.archive.org", "archive.org"]);
/** Snapshots older than this (about 18 months) are still used, but logged. */
export const STALE_SNAPSHOT_DAYS = 548;
/** Internal pages read from the archive besides the homepage. */
export const ARCHIVE_PAGE_LIMIT = 4;
/** A homepage copy older than this gets a fresh capture first (Save Page Now): sites change their photos. */
export const FRESH_SNAPSHOT_DAYS = 30;
const SAVE_TIMEOUT_MS = 90_000;

/**
 * Public image relays that fetch from their own servers (a bot wall that blocks our datacenter IP usually lets
 * these through): WordPress's Photon CDN and wsrv.nl. Tried after the archived copy and the site itself.
 */
export function imageRelays(src: string): string[] {
  try {
    const u = new URL(src);
    if (!/^https?:$/.test(u.protocol) || parseArchiveUrl(src)) return [];
    return [`https://i0.wp.com/${u.host}${u.pathname}`, `https://wsrv.nl/?url=${encodeURIComponent(u.toString())}`];
  } catch {
    return [];
  }
}
const ARCHIVE_TIMEOUT_MS = 15_000;
const GALLERY: Array<[RegExp, number]> = [[/gallery|portfolio|projects?|our-work|photos/i, 7]];

/** The raw (`id_`) archived copy of `url` nearest to `ts`. An archive URL (any flag) is turned into its `id_` form. */
export function archivedRawUrl(url: string, ts: string): string {
  const a = parseArchiveUrl(url);
  return a ? `https://web.archive.org/web/${a.ts}id_/${a.original}` : `https://web.archive.org/web/${ts}id_/${url}`;
}

/** { ts, original } of a Wayback URL (`/web/<ts>[flag_]/<original>`), else null. */
export function parseArchiveUrl(u: string): { ts: string; original: string } | null {
  const m = /^https?:\/\/(?:web\.)?archive\.org\/web\/(\d{4,14})(?:[a-z]{2}_)?\/(https?:\/\/.+)$/i.exec(u);
  return m?.[1] && m[2] ? { ts: m[1], original: m[2] } : null;
}

/** A 14-digit Wayback timestamp as a Date (UTC). */
export function snapshotDate(ts: string): Date {
  const p = ts.padEnd(14, "0");
  return new Date(Date.UTC(+p.slice(0, 4), +p.slice(4, 6) - 1, +p.slice(6, 8), +p.slice(8, 10), +p.slice(10, 12), +p.slice(12, 14)));
}

/** CDX JSON rows (header first) -> snapshots, newest first. */
export function parseCdx(json: string): Array<{ ts: string; original: string }> {
  const rows = JSON.parse(json) as unknown;
  if (!Array.isArray(rows) || rows.length < 2) return [];
  const head = rows[0] as string[];
  const ti = head.indexOf("timestamp");
  const oi = head.indexOf("original");
  return rows
    .slice(1)
    .map((r) => ({ ts: String((r as string[])[ti] ?? ""), original: String((r as string[])[oi] ?? "") }))
    .filter((r) => /^\d{14}$/.test(r.ts) && /^https?:\/\//.test(r.original))
    .sort((a, b) => b.ts.localeCompare(a.ts));
}

/** fetch for archive.org only (https, redirects followed only within archive.org), with a User-Agent naming Komendly. */
export async function fetchFromArchive(url: string, opts: { maxBytes?: number; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<FetchResp> {
  const maxBytes = opts.maxBytes ?? 5_000_000;
  const signal = AbortSignal.any([AbortSignal.timeout(opts.timeoutMs ?? ARCHIVE_TIMEOUT_MS), ...(opts.signal ? [opts.signal] : [])]);
  let current = url;
  for (let hop = 0; hop <= 4; hop++) {
    const u = new URL(current);
    if (!ARCHIVE_HOSTS.has(u.hostname)) throw new Error(`not an archive address: ${u.hostname}`);
    u.protocol = "https:";
    const res = await fetch(u.toString(), { redirect: "manual", signal, headers: { "User-Agent": ARCHIVE_UA, Accept: "*/*" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      void res.body?.cancel().catch(() => undefined);
      current = new URL(res.headers.get("location") ?? "", u).toString();
      continue;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    if (res.body) {
      for await (const chunk of res.body) {
        total += (chunk as Uint8Array).byteLength;
        if (total > maxBytes) {
          void res.body.cancel().catch(() => undefined);
          throw new Error("archive response too large");
        }
        chunks.push(Buffer.from(chunk as Uint8Array));
      }
    }
    return { url: u.toString(), status: res.status, contentType: res.headers.get("content-type") ?? "", body: Buffer.concat(chunks) };
  }
  throw new Error("archive: too many redirects");
}

const bareHost = (h: string) => h.toLowerCase().replace(/^www\./, "");
const sameSite = (a: string, b: string) => {
  try {
    return bareHost(new URL(a).hostname) === bareHost(new URL(b).hostname);
  } catch {
    return false;
  }
};

/** <img> photos in raw HTML (lazy-load placeholders resolve to data-lazy-src/data-src), same site only; logos/icons skipped. */
export function htmlImageCandidates(html: string, base: string): Array<{ src: string; w: number; h: number; alt: string }> {
  const out: Array<{ src: string; w: number; h: number; alt: string }> = [];
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const attr = (n: string) => new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1]?.replace(/&amp;/g, "&") ?? "";
    const raw = [attr("data-lazy-src"), attr("data-src"), attr("src")].find((v) => v && !v.startsWith("data:")) ?? "";
    if (!raw || /logo|icon|sprite|pixel|avatar|badge/i.test(tag)) continue;
    let src: string;
    try {
      src = new URL(raw, base).toString();
    } catch {
      continue;
    }
    if (!sameSite(src, base) || out.some((o) => o.src === src)) continue;
    out.push({ src, w: Number(attr("width")) || 800, h: Number(attr("height")) || 600, alt: attr("alt") });
  }
  return out;
}

interface Snapshot { ts: string; page: CrawledPage; html: string }

/**
 * Reads a whole site from its saved copies: homepage (newest readable snapshot), up to ARCHIVE_PAGE_LIMIT key pages
 * (services/about/gallery...), photos and the logo. Throws an Error whose message says why nothing usable was found.
 */
export async function crawlFromArchive(url: string, limits: CrawlLimits, signal?: AbortSignal, deps: ArchiveDeps = {}): Promise<CrawlResult> {
  const archive = deps.archiveFetch ?? fetchFromArchive;
  const live = deps.liveFetch ?? safeFetch;
  const now = deps.now ?? Date.now;
  const deadline = now() + Math.max(limits.totalTimeoutMs, 30_000);
  let reachable = false;
  let walled = 0;
  const servedTs = new Map<string, string>(); // page -> timestamp of the copy the archive actually served (nearest capture)

  const listSnapshots = async (target: string): Promise<Array<{ ts: string; original: string }>> => {
    const q = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(target)}&output=json&fl=timestamp,original,statuscode&filter=statuscode:200&filter=mimetype:text/html&collapse=digest&limit=-4`;
    try {
      const r = await archive(q, { maxBytes: 200_000, timeoutMs: ARCHIVE_TIMEOUT_MS, signal });
      if (r.status === 200) {
        reachable = true;
        return parseCdx(r.body.toString("utf8"));
      }
    } catch {
      /* CDX is sometimes down: the availability API below */
    }
    try {
      const r = await archive(`https://archive.org/wayback/available?url=${encodeURIComponent(target)}`, { maxBytes: 100_000, timeoutMs: ARCHIVE_TIMEOUT_MS, signal });
      if (r.status !== 200) return [];
      reachable = true;
      const c = (JSON.parse(r.body.toString("utf8")) as { archived_snapshots?: { closest?: { available?: boolean; status?: string; timestamp?: string; url?: string } } }).archived_snapshots?.closest;
      if (!c?.available || String(c.status) !== "200" || !/^\d{14}$/.test(c.timestamp ?? "")) return [];
      return [{ ts: c.timestamp ?? "", original: parseArchiveUrl(c.url ?? "")?.original ?? target }];
    } catch {
      return [];
    }
  };

  /** One archived page: null when missing, not HTML, a saved bot wall, or without readable text. */
  const readSnapshot = async (original: string, ts: string): Promise<Snapshot | null> => {
    if (now() > deadline || signal?.aborted) return null;
    try {
      const r = await archive(archivedRawUrl(original, ts), { maxBytes: 5_000_000, timeoutMs: ARCHIVE_TIMEOUT_MS, signal });
      if (r.status !== 200 || !/html/i.test(r.contentType)) return null;
      reachable = true;
      servedTs.set(original, parseArchiveUrl(r.url)?.ts ?? ts);
      const html = r.body.toString("utf8");
      const { page } = htmlToPage(html, original);
      if (isChallengePage(page)) {
        walled++;
        return null;
      }
      if (page.text.trim().length < 50) return null;
      return { ts: parseArchiveUrl(r.url)?.ts ?? ts, page: { ...page, text: page.text.slice(0, limits.maxTextChars) }, html };
    } catch {
      return null;
    }
  };

  // Homepage: newest readable snapshot of the address given (or of the site's root), at most 3 tries.
  let snaps = await listSnapshots(url);
  const root = `${new URL(url).origin}/`;
  if (snaps.length === 0 && url.replace(/\/$/, "") !== root.replace(/\/$/, "")) snaps = await listSnapshots(root);
  // No copy, or only a stale one: ask the archive for a fresh capture of the homepage (one request; its crawler
  // reads the real page with current photo URLs). Any failure just falls back to the saved copies.
  const newest = snaps[0];
  if (!newest || now() - snapshotDate(newest.ts).getTime() > FRESH_SNAPSHOT_DAYS * 86_400_000) {
    const target = newest?.original ?? url;
    try {
      const r = await archive(`https://web.archive.org/save/${target}`, { maxBytes: 5_000_000, timeoutMs: SAVE_TIMEOUT_MS, signal });
      const saved = parseArchiveUrl(r.url);
      if (r.status === 200 && saved && saved.ts !== newest?.ts) {
        reachable = true;
        snaps = [{ ts: saved.ts, original: saved.original }, ...snaps];
        log("info", "archive fresh capture", { url: target, ts: saved.ts });
      }
    } catch {
      /* Save Page Now is rate limited and slow: the saved copies below */
    }
  }
  let home: Snapshot | null = null;
  for (const s of snaps.slice(0, 3)) {
    home = await readSnapshot(s.original, s.ts);
    if (home) break;
  }
  if (!home) {
    throw new Error(!reachable ? "archive unavailable" : snaps.length === 0 ? "no saved copy" : walled > 0 ? "saved copies are bot challenge pages" : "saved copy has no readable text");
  }
  const homeSnap: Snapshot = home;
  const homeUrl = home.page.url;

  // Key pages near the homepage's snapshot; a saved bot wall (archived during the same challenge) falls back to one older copy.
  const { links, icons } = htmlToPage(home.html, homeUrl);
  const hostOf = new URL(homeUrl).host;
  const sameHostLinks = links.flatMap((l) => {
    try {
      const u = new URL(l.href);
      if (!sameSite(u.toString(), homeUrl)) return [];
      u.host = hostOf;
      return [{ href: u.toString(), text: l.text }];
    } catch {
      return [];
    }
  });
  // rankKeyLinks drops the trailing slash; the archive keys pages by the exact URL the site linked, so look that up.
  const asLinked = (k: string) => sameHostLinks.map((l) => l.href.split("#")[0] ?? "").find((h) => h.replace(/\/$/, "") === k) ?? k;
  const targets = rankKeyLinks(homeUrl, sameHostLinks, Math.min(ARCHIVE_PAGE_LIMIT, limits.maxPages - 1), GALLERY).map(asLinked);
  const found: Array<Snapshot | null> = new Array(targets.length).fill(null);
  let next = 0;
  await Promise.all(
    Array.from({ length: 2 }, async () => {
      for (;;) {
        const i = next++;
        const t = targets[i];
        if (!t || now() > deadline || signal?.aborted) return;
        let s = await readSnapshot(t, homeSnap.ts);
        if (!s) {
          const bad = servedTs.get(t) ?? homeSnap.ts;
          const older = (await listSnapshots(t)).find((x) => x.ts < bad);
          if (older) s = await readSnapshot(older.original, older.ts);
        }
        found[i] = s;
      }
    }),
  );
  const subs = found.filter((s): s is Snapshot => s !== null);
  const all = [home, ...subs];

  // Photos: archived raw copy first, then the site itself (the archive often never saved a page's images).
  const via = (src: string, ts: string) => [archivedRawUrl(src, ts), ...(parseArchiveUrl(src) ? [] : [src, ...imageRelays(src)])];
  const candidates: ImageCandidate[] = all.flatMap((s) => {
    const og = s.page.og["og:image"];
    const list = htmlImageCandidates(s.html, s.page.url);
    if (og) {
      try {
        const src = new URL(og, s.page.url).toString();
        if (sameSite(src, homeUrl)) list.push({ src, w: 1200, h: 630, alt: "og:image" });
      } catch {
        /* bad url */
      }
    }
    return list.map((c) => ({ ...c, via: via(c.src, s.ts) }));
  });
  const router: Fetcher = (u, o) => (parseArchiveUrl(u) ? archive(u, o) : live(u, o));
  const images = await downloadImages(candidates, limits, now() + 25_000, signal, {
    concurrency: 2,
    fetch: (u, maxBytes, sig) => router(u, { maxBytes, timeoutMs: parseArchiveUrl(u) ? ARCHIVE_TIMEOUT_MS : 8_000, signal: sig }),
  });

  // Logo: header logo <img>, then apple-touch/icon, then og:image; each from the archive, then the site.
  let logo: CrawlResult["logo"] = null;
  const logoSrcs = [...htmlLogoCandidates(home.html, homeUrl), ...icons.filter((i) => /apple-touch|\.svg|\.png/i.test(i)), home.page.og["og:image"] ?? ""].filter(Boolean).slice(0, 4);
  for (const src of logoSrcs) {
    for (const u of via(src, home.ts)) {
      if (logo || signal?.aborted) break;
      try {
        const f = await router(u, { maxBytes: 2_000_000, timeoutMs: parseArchiveUrl(u) ? ARCHIVE_TIMEOUT_MS : 8_000, signal });
        if (f.status === 200 && f.contentType.startsWith("image/")) logo = { sourceUrl: parseArchiveUrl(src)?.original ?? src, bytes: f.body, mime: f.contentType.split(";")[0] ?? "image/png", fetchedFrom: u };
      } catch {
        /* next */
      }
    }
    if (logo) break;
  }

  const snapshotAt = snapshotDate(home.ts);
  const ageDays = Math.floor((now() - snapshotAt.getTime()) / 86_400_000);
  log(ageDays > STALE_SNAPSHOT_DAYS ? "warn" : "info", ageDays > STALE_SNAPSHOT_DAYS ? "site read from an old archive snapshot" : "site read from archive snapshot", {
    url,
    snapshotAt: snapshotAt.toISOString(),
    ageDays,
    pages: all.length,
    images: images.length,
    logo: Boolean(logo),
  });
  const theme = /<meta[^>]*name=["']theme-color["'][^>]*content=["']([^"']+)["']/i.exec(home.html)?.[1];
  return {
    finalUrl: homeUrl,
    pages: all.map((s) => s.page),
    colors: theme && /^#[0-9a-f]{6}$/i.test(theme) ? [{ hex: theme.toLowerCase(), weight: 5, where: "theme-color" }] : [],
    fonts: [],
    logo,
    images,
    source: "archive",
    snapshotAt: snapshotAt.toISOString(),
  };
}
