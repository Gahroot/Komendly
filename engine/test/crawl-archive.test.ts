// Bot-walled site -> Internet Archive fallback, from recorded Wayback responses (test/fixtures/archive, recorded 2 Dec 2026
// for maxteriorslighting.com; scripts/styles trimmed). No live network: archive and site requests go to fake fetchers.
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ARCHIVE_UA, archivedRawUrl, fetchFromArchive, imageRelays, parseArchiveUrl, parseCdx, snapshotDate, type Fetcher, type FetchResp } from "../src/jobs/extract/archive";
import { crawlSite, DEFAULT_LIMITS, isChallengePage, metaRefreshTarget, SiteUnreachableError, type CrawlAttempt, type CrawlResult } from "../src/jobs/extract/crawl";
import { htmlToPage } from "../src/jobs/extract/crawl";

const FX = path.join(__dirname, "fixtures/archive");
const fx = (f: string) => readFileSync(path.join(FX, f));
const SITE = "https://maxteriorslighting.com/";
const resolve = async () => ["93.184.216.34"]; // no DNS in tests
const NOW = Date.UTC(2026, 11, 2);
const VAN = "https://maxteriorslighting.com/wp-content/uploads/2025/05/Maxteriors-LLC-Christmas-Light-Installation-Van.png";
const LOGO = "https://maxteriorslighting.com/wp-content/uploads/2026/03/cropped-Maxteriors_Logo_FINAL_1-scaled-1.png";

const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 20, g: 90, b: 60 } } }).png().toBuffer();
const resp = (url: string, status: number, contentType: string, body: Buffer | string): FetchResp => ({ url, status, contentType, body: Buffer.isBuffer(body) ? body : Buffer.from(body) });

/** The archive as recorded: home snapshot 20260514130419; /about/ nearest copy is a saved sgcaptcha page, the Jan copy is real. */
async function recordedArchive(opts: { empty?: boolean } = {}) {
  const van = await png(1200, 692);
  const calls: string[] = [];
  const archiveFetch: Fetcher = async (url) => {
    calls.push(url);
    if (url.includes("/cdx/search/cdx")) {
      const target = decodeURIComponent(/[?&]url=([^&]+)/.exec(url)?.[1] ?? "");
      if (opts.empty) return resp(url, 200, "application/json", "[]");
      if (/\/about\/$/.test(target)) return resp(url, 200, "application/json", fx("maxteriors-about-cdx.json"));
      if (/maxteriorslighting\.com\/?$/.test(target)) return resp(url, 200, "application/json", fx("maxteriors-cdx.json"));
      return resp(url, 200, "application/json", "[]");
    }
    const a = parseArchiveUrl(url);
    if (!a) return resp(url, 404, "text/html", "not found");
    if (a.original === SITE && a.ts === "20260514130419") return resp(url, 200, "text/html; charset=UTF-8", fx("maxteriors-home.html"));
    if (a.original === `${SITE}about/`) {
      // Wayback redirects id_ requests to the nearest capture: from the May homepage that is the April bot wall.
      if (a.ts === "20260124090948") return resp(url, 200, "text/html; charset=UTF-8", fx("maxteriors-about.html"));
      return resp(`https://web.archive.org/web/20260421231236id_/${a.original}`, 200, "text/html; charset=utf-8", fx("sgcaptcha-one-moment.html"));
    }
    if (a.original === VAN) return resp(url, 200, "image/png", van);
    return resp(url, 404, "text/html", "<html>Wayback: not archived</html>");
  };
  const liveCalls: string[] = [];
  const logoBytes = await png(800, 190);
  const liveFetch: Fetcher = async (url) => {
    liveCalls.push(url);
    if (url === LOGO) return resp(url, 200, "image/png", logoBytes);
    return resp(url, 202, "text/html", fx("sgcaptcha-one-moment.html")); // the wall answers everything else
  };
  return { archiveFetch, liveFetch, calls, liveCalls, now: () => NOW };
}

const walled = (label: string): CrawlAttempt => ({
  label,
  run: async () => ({ finalUrl: SITE, pages: [{ ...htmlToPage(fx("sgcaptcha-one-moment.html").toString("utf8"), SITE).page }], colors: [], fonts: [], logo: null, images: [] }),
});

describe("archive URL rewriting", () => {
  it("turns a site URL into its raw (id_) archived copy and back", () => {
    expect(archivedRawUrl(VAN, "20260514130419")).toBe(`https://web.archive.org/web/20260514130419id_/${VAN}`);
    expect(archivedRawUrl(`http://web.archive.org/web/20240101000000im_/${VAN}`, "20260514130419")).toBe(`https://web.archive.org/web/20240101000000id_/${VAN}`);
    expect(parseArchiveUrl(`https://web.archive.org/web/20260421231236id_/${SITE}about/`)).toEqual({ ts: "20260421231236", original: `${SITE}about/` });
    expect(parseArchiveUrl(VAN)).toBeNull();
    expect(snapshotDate("20260514130419").toISOString()).toBe("2026-05-14T13:04:19.000Z");
  });
  it("lists CDX snapshots newest first", () => {
    const s = parseCdx(fx("maxteriors-cdx.json").toString("utf8"));
    expect(s[0]).toEqual({ ts: "20260514130419", original: SITE });
    expect(s).toHaveLength(5);
    expect(parseCdx("[]")).toEqual([]);
  });
});

describe("SiteGround walls are recognised", () => {
  it("the 'One moment, please...' loader and the sgcaptcha meta refresh", () => {
    expect(isChallengePage(htmlToPage(fx("sgcaptcha-one-moment.html").toString("utf8"), SITE).page)).toBe(true);
    const target = metaRefreshTarget('<html><head><meta http-equiv="refresh" content="0;/.well-known/sgcaptcha/?r=%2F&amp;y=abc"></head></html>', SITE);
    expect(target).toBe("https://maxteriorslighting.com/.well-known/sgcaptcha/?r=%2F&y=abc");
    expect(metaRefreshTarget("<html><title>x</title></html>", SITE)).toBeNull();
  });
});

describe("challenge -> archive fallback", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reads the homepage, an older real /about/ copy, photos and the logo when browser and fetch only hit a bot wall", async () => {
    const a = await recordedArchive();
    const r = await crawlSite(SITE, DEFAULT_LIMITS, undefined, { resolve, attempts: [walled("browser(3)"), walled("browser(1)"), walled("fetch")], archiveDeps: a });
    expect(r.source).toBe("archive");
    expect(r.snapshotAt).toBe("2026-05-14T13:04:19.000Z");
    expect(r.finalUrl).toBe(SITE);
    expect(r.pages[0]?.title).toMatch(/Maxteriors/);
    expect(r.pages[0]?.text).toMatch(/light/i);
    const about = r.pages.find((p) => p.url === `${SITE}about/`);
    expect(about?.title).toMatch(/About - Maxteriors/);
    expect(r.pages.some(isChallengePage)).toBe(false);
    expect(r.pages.every((p) => !p.url.includes("archive.org"))).toBe(true); // pages keep the brand's own URLs
    // Photo: archived raw copy; sourceUrl stays the site's URL (the brand's domain), fetchedFrom says where the bytes came from.
    const van = r.images.find((i) => i.sourceUrl === VAN);
    expect(van?.fetchedFrom).toBe(`https://web.archive.org/web/20260514130419id_/${VAN}`);
    expect(van?.width).toBe(1200);
    expect(r.images.every((i) => !i.sourceUrl.includes("archive.org"))).toBe(true);
    // Logo: not in the archive (404), then the site itself served the image.
    expect(r.logo?.sourceUrl).toBe(LOGO);
    expect(r.logo?.mime).toBe("image/png");
    expect(r.logo?.fetchedFrom).toBe(LOGO);
    expect(a.calls.every((u) => /^https:\/\/(web\.)?archive\.org\//.test(u))).toBe(true);
    expect(a.calls.length).toBeLessThan(40); // a few requests, not a crawl of the archive
  });

  it("logs a snapshot older than ~18 months but still uses it", async () => {
    const a = await recordedArchive();
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const r = await crawlSite(SITE, DEFAULT_LIMITS, undefined, { resolve, simulateChallenge: true, archiveDeps: { ...a, now: () => Date.UTC(2028, 0, 1) } });
    expect(r.source).toBe("archive");
    expect(err.mock.calls.map((c) => String(c[0])).join("")).toMatch(/old archive snapshot/);
  });

  it("stays honest when there is no saved copy either", async () => {
    const a = await recordedArchive({ empty: true });
    const e = await crawlSite(SITE, DEFAULT_LIMITS, undefined, { resolve, attempts: [walled("browser(3)"), walled("fetch")], archiveDeps: a }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(SiteUnreachableError);
    expect((e as Error).message).toBe("crawl failed: browser(3): bot challenge page | fetch: bot challenge page | archive: no saved copy");
    expect((e as SiteUnreachableError).userMessage).toMatch(/security check/);
  });

  it("never reads the archive for a site that is down or readable", async () => {
    const a = await recordedArchive();
    const down: CrawlAttempt = { label: "fetch", run: async () => { throw new Error("getaddrinfo ENOTFOUND"); } };
    const e = await crawlSite(SITE, DEFAULT_LIMITS, undefined, { resolve, attempts: [down], archiveDeps: a }).catch((x: unknown) => x);
    expect((e as SiteUnreachableError).userMessage).toMatch(/^We couldn't open this website/);
    const ok: CrawledOk = { label: "fetch", run: async () => ({ finalUrl: SITE, pages: [{ url: SITE, title: "Home", description: "", og: {}, text: "We install landscape and Christmas lighting across Oakland County." }], colors: [], fonts: [], logo: null, images: [] }) };
    const r = await crawlSite(SITE, DEFAULT_LIMITS, undefined, { resolve, attempts: [ok], archiveDeps: a });
    expect(r.source).toBeUndefined();
    expect(a.calls).toHaveLength(0);
  });

  it("flags a crawl where our own browser crashed on every try (infra), not a site that is down", async () => {
    const crash = (label: string, msg: string): CrawlAttempt => ({ label, run: async () => { throw new Error(msg); } });
    const noText: CrawlAttempt = { label: "fetch", run: async () => ({ finalUrl: SITE, pages: [{ url: SITE, title: "", description: "", og: {}, text: "" }], colors: [], fonts: [], logo: null, images: [] }) };
    const infra = await crawlSite(SITE, DEFAULT_LIMITS, undefined, { resolve, archive: false, attempts: [crash("browser(3)", "page.waitForTimeout: Page crashed"), crash("browser(1)", "browserType.launch: Target page, context or browser has been closed"), noText] }).catch((x: unknown) => x);
    expect((infra as SiteUnreachableError).infra).toBe(true);
    const slow = await crawlSite(SITE, DEFAULT_LIMITS, undefined, { resolve, archive: false, attempts: [crash("browser(3)", "page.goto: Timeout 8000ms exceeded."), crash("browser(1)", "Page crashed"), noText] }).catch((x: unknown) => x);
    expect((slow as SiteUnreachableError).infra).toBe(false);
  });

  it("a load that ended on Chrome's error page falls through to the next attempt (never a blocked address)", async () => {
    const chromeError: CrawlAttempt = { label: "browser(3)", run: async () => { throw new Error("page did not load (browser error page for x)"); } };
    const ok: CrawlAttempt = { label: "fetch", run: async () => ({ finalUrl: SITE, pages: [{ url: SITE, title: "Home", description: "", og: {}, text: "We install landscape and Christmas lighting across Oakland County." }], colors: [], fonts: [], logo: null, images: [] }) };
    const r = await crawlSite(SITE, DEFAULT_LIMITS, undefined, { resolve, archive: false, attempts: [chromeError, ok] });
    expect(r.pages[0]?.title).toBe("Home");
  });
});
type CrawledOk = CrawlAttempt & { run: () => Promise<CrawlResult> };

describe("archive fetcher", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("names Komendly, follows redirects only inside archive.org", async () => {
    const seen: Array<{ url: string; ua: string }> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      seen.push({ url, ua: (init.headers as Record<string, string>)["User-Agent"] ?? "" });
      if (url.includes("20260514130419id_")) return new Response(null, { status: 302, headers: { location: "https://web.archive.org/web/20260421231236id_/https://x.com/about/" } });
      if (url.includes("evil")) return new Response("x");
      return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } });
    });
    await expect(fetchFromArchive("https://web.archive.org/web/20260514130419id_/https://x.com/about/")).rejects.toThrow(/not an archive address/);
    expect(seen.map((s) => s.url)).toEqual(["https://web.archive.org/web/20260514130419id_/https://x.com/about/", "https://web.archive.org/web/20260421231236id_/https://x.com/about/"]);
    expect(seen.every((s) => s.ua === ARCHIVE_UA && /Komendly/.test(s.ua))).toBe(true);
    await expect(fetchFromArchive("https://evil.example/web/1id_/https://x.com/")).rejects.toThrow(/not an archive address/);
  });
});

describe("fresh capture and image relays", () => {
  it("asks for a fresh capture when the newest copy is stale, reads it, and gets photos through a relay when archive and site fail", async () => {
    const a = await recordedArchive();
    const photo = await png(1536, 1024);
    const FRESH = "20261202221045";
    const CHRISTMAS = "https://maxteriorslighting.com/wp-content/uploads/2025/09/christmas-1536x1024.jpg";
    const freshHtml = fx("maxteriors-home.html").toString("utf8").replace("</body>", `<img src="${CHRISTMAS}" width="1536" height="1024" alt="Christmas lights on a home"></body>`);
    const archiveFetch: Fetcher = async (url, o) => {
      if (url === `https://web.archive.org/save/${SITE}`) return resp(`https://web.archive.org/web/${FRESH}/${SITE}`, 200, "text/html", "<html>saved</html>");
      const p = parseArchiveUrl(url);
      if (p?.ts === FRESH && p.original === SITE) return resp(url, 200, "text/html; charset=UTF-8", freshHtml);
      return a.archiveFetch(url, o);
    };
    const relayed: string[] = [];
    const liveFetch: Fetcher = async (url, o) => {
      if (url.startsWith("https://i0.wp.com/")) {
        relayed.push(url);
        return resp(url, 200, "image/jpeg", photo);
      }
      return a.liveFetch(url, o);
    };
    const r = await crawlSite(SITE, DEFAULT_LIMITS, undefined, { resolve, attempts: [walled("browser(3)"), walled("fetch")], archiveDeps: { ...a, archiveFetch, liveFetch } });
    expect(r.snapshotAt).toBe("2026-12-02T22:10:45.000Z");
    const img = r.images.find((i) => i.sourceUrl === CHRISTMAS);
    expect(img?.fetchedFrom).toBe("https://i0.wp.com/maxteriorslighting.com/wp-content/uploads/2025/09/christmas-1536x1024.jpg");
    expect(img?.width).toBe(1536);
    expect(relayed.length).toBeGreaterThan(0);
  });

  it("relays are only for plain site image URLs", () => {
    expect(imageRelays("https://example.com/a/b.jpg?x=1")).toEqual(["https://i0.wp.com/example.com/a/b.jpg", "https://wsrv.nl/?url=https%3A%2F%2Fexample.com%2Fa%2Fb.jpg%3Fx%3D1"]);
    expect(imageRelays("https://web.archive.org/web/20260101000000id_/https://example.com/a.jpg")).toEqual([]);
    expect(imageRelays("data:image/png;base64,xx")).toEqual([]);
  });
});

describe("relays on the live crawl path", () => {
  it("a walled image URL (challenge HTML instead of the image) is fetched through a relay", async () => {
    const { downloadImages } = await import("../src/jobs/extract/crawl");
    const photo = await png(1200, 800);
    const SRC = "https://maxteriorslighting.com/wp-content/uploads/2025/09/christmas-1536x1024.jpg";
    const tried: string[] = [];
    const fetch = async (u: string) => {
      tried.push(u);
      if (u === SRC) return { status: 202, contentType: "text/html", body: Buffer.from("<html>wall</html>") };
      if (u.startsWith("https://i0.wp.com/")) return { status: 200, contentType: "image/jpeg", body: photo };
      return { status: 404, contentType: "text/html", body: Buffer.from("") };
    };
    const out = await downloadImages([{ src: SRC, w: 1536, h: 1024, alt: "" }], DEFAULT_LIMITS, Date.now() + 10_000, undefined, { fetch: fetch as never, concurrency: 1 });
    expect(out[0]?.width).toBe(1200);
    expect(out[0]?.fetchedFrom).toBe("https://i0.wp.com/maxteriorslighting.com/wp-content/uploads/2025/09/christmas-1536x1024.jpg");
    expect(tried[0]).toBe(SRC); // the site itself first
  });
});
