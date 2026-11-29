import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { DRAFT_LIMITS, formatPhone, hasBannedPhrase, listingFacts, normalizeHex, parseBrandFromHtml, parseDrafts, quickDrafts, quickListingDrafts, shortLine, unsupportedNumbers, PreviewBodyZ } from "../organic/brand-preview";
import { brandedTemplateSvg, wrapLines } from "../organic/brand-templates";
import { DEMO_BRANDS, GENERATORS, NEW_GENERATOR_SLUGS, SAMPLE_LISTING, pageBodyCopy, shingleOverlap } from "../organic/generators";
import { build30DayPlan, eventsInWindow, parseStart, planCsv, seasonOf } from "../organic/thirty-days";
import { BRAND_TEMPLATE_SIZES } from "../organic/brand-templates";
import sitemap from "../../../app/sitemap";

const demo = (slug: string) => parseBrandFromHtml(fs.readFileSync(`public/demo-sites/${slug}/index.html`, "utf8"), `https://${slug}.komendly.com/`);

describe("brand preview parsing", () => {
  it("reads name, colors, logo, phone and offer from every demo site the pages cite", () => {
    for (const d of Object.values(DEMO_BRANDS)) {
      const b = demo(d.slug);
      expect(b.name).toBe(d.name);
      expect(b.colors).toEqual(d.colors);
      expect(b.logoUrl).toMatch(/logo\.svg$/);
      expect(b.phone).toBe(d.phone);
      if (d.offer) expect(b.offer).toBe(d.offer);
    }
  });
  it("drops generic headings and normalizes hex and phones", () => {
    expect(demo("ridgeback-roofing").headings).not.toContain("What we do");
    expect(normalizeHex("#ABC")).toBe("#aabbcc");
    expect(normalizeHex("red")).toBeNull();
    expect(formatPhone("+19185550142")).toBe("(918) 555-0142");
  });
  it("handles a bare page without crashing", () => {
    const b = parseBrandFromHtml("<html><head><title>Joe's Plumbing - Austin</title></head><body><h1>Fast plumbing</h1></body></html>", "https://joes-plumbing.com/");
    expect(b.name).toBe("Joe's Plumbing");
    expect(b.colors).toEqual([]);
    expect(b.offer).toBeNull();
    expect(quickDrafts(b)).toHaveLength(3);
  });
});

describe("drafts", () => {
  it("quick drafts fit the Meta limits and never add numbers the site lacks", () => {
    for (const s of fs.readdirSync("public/demo-sites")) {
      const b = demo(s);
      for (const d of quickDrafts(b)) {
        expect(d.headline.length).toBeLessThanOrEqual(DRAFT_LIMITS.headline);
        expect(d.primaryText.length).toBeLessThanOrEqual(DRAFT_LIMITS.primaryText);
        expect(d.overlay.length).toBeLessThanOrEqual(DRAFT_LIMITS.overlay);
        expect(unsupportedNumbers(d, `${b.description} ${b.offer} ${b.text}`)).toEqual([]);
        expect(d.headline).not.toMatch(/ (a|and|the|with)$/);
      }
    }
  });
  it("parseDrafts replaces invented offers and banned phrases with the fallback", () => {
    const b = demo("ridgeback-roofing");
    const fb = quickDrafts(b);
    const raw = { drafts: [
      { angle: "Offer", headline: "50% off every roof", primaryText: "Half price this week.", cta: "Get Offer", overlay: "50% off" },
      { angle: "Easy", headline: "One-click roof quotes", primaryText: "Fast.", cta: "Book Now", overlay: "Fast" },
      { angle: "Trust", headline: "Photos of every problem", primaryText: "We photograph what we find and you decide.", cta: "Weird", overlay: "" },
    ] };
    const out = parseDrafts(raw, `${b.description} ${b.text}`, fb)!;
    expect(out[0]).toEqual(fb[0]);
    expect(out[1]).toEqual(fb[1]);
    expect(out[2]!.headline).toBe("Photos of every problem");
    expect(out[2]!.cta).toBe(fb[2]!.cta);
    expect(parseDrafts("not json", "", fb)).toBeNull();
  });
  it("listing drafts use typed facts only", () => {
    expect(listingFacts(SAMPLE_LISTING)).toBe("3 bed · 2 bath · 1,640 sq ft · Elm Park · $389,000");
    for (const d of quickListingDrafts(SAMPLE_LISTING)) {
      expect(d.headline.length).toBeLessThanOrEqual(DRAFT_LIMITS.headline);
      expect(`${d.headline} ${d.primaryText}`).not.toMatch(/famil|retiree|kids/i);
    }
  });
  it("shortLine keeps whole sentences", () => {
    expect(shortLine("Free scan. Walk in or book a time today with us please.", 20)).toBe("Free scan.");
  });
  it("request body schema accepts a beacon and rejects unknown tools", () => {
    expect(PreviewBodyZ.safeParse({ tool: "30-days-of-ads", beacon: true }).success).toBe(true);
    expect(PreviewBodyZ.safeParse({ tool: "ai-ugc-ad-generator", url: "x.com" }).success).toBe(false);
  });
});

describe("30 days of ads", () => {
  it("makes 30 dated days with week 1 free", () => {
    const plan = build30DayPlan("landscapers", parseStart("2027-03-01"));
    expect(plan).toHaveLength(30);
    expect(plan[0]!.date).toBe("2027-03-01");
    expect(plan.filter((d) => d.freeWeek)).toHaveLength(7);
    expect(plan[29]!.date).toBe("2027-03-30");
    expect(planCsv(plan).split("\r\n")).toHaveLength(32);
    expect(build30DayPlan("nope", new Date())).toEqual([]);
  });
  it("puts dated events on their start-ads day", () => {
    const start = parseStart("2027-04-20");
    expect(eventsInWindow(start).map((e) => e.key)).toContain("mothers-day");
    const plan = build30DayPlan("florists", start);
    if (plan.length) expect(plan.some((d) => d.title.includes("Mother"))).toBe(true);
    expect(seasonOf(12)).toBe("winter");
    expect(seasonOf(7)).toBe("summer");
  });
});

describe("brand templates", () => {
  it("draws escaped SVG for every layout and size", () => {
    for (const l of ["offer", "photo-headline", "review", "announcement"]) for (const s of BRAND_TEMPLATE_SIZES) {
      const svg = brandedTemplateSvg(l, s, { name: "A & <B>", colors: ["#f26b1d"], logoUrl: null, imageUrl: null }, { headline: "Free \"scan\"", line: "x", cta: "Book Now" });
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).toContain(`width="${s.w}"`);
      expect(svg).not.toContain("<B>");
    }
    expect(wrapLines("one two three four five six", 100, 400, 2).length).toBeLessThanOrEqual(2);
  });
});

describe("generator pages", () => {
  it("have the 7 slugs, house-style copy and no brand suffix in titles", () => {
    expect(GENERATORS.map((g) => g.slug).sort()).toEqual(["30-days-of-ads", "ad-maker", "ad-templates", "facebook-ad-generator", "instagram-ad-maker", "real-estate-ad-generator", "website-to-ads"]);
    for (const g of GENERATORS) {
      const all = `${g.title} ${g.description} ${pageBodyCopy(g)}`;
      expect(g.title).not.toMatch(/\|\s*Komendly/);
      expect(hasBannedPhrase(all)).toBe(false);
      expect(all).not.toMatch(/ugc|free video/i);
      expect(all).not.toMatch(/publish(es)? automatically|auto-?post/i);
      expect(g.faq.length).toBeGreaterThanOrEqual(4);
      expect(g.path).toBe(`/tools/${g.slug}`);
    }
  });
  it("siblings share no more than about half of their body copy", () => {
    for (const a of GENERATORS) for (const b of GENERATORS) {
      if (a === b) continue;
      const o = shingleOverlap(pageBodyCopy(a), pageBodyCopy(b));
      expect(o, `${a.slug} vs ${b.slug}: ${o.toFixed(2)}`).toBeLessThan(0.5);
    }
  });
  it("overlap check catches a near-copy", () => {
    const g = GENERATORS[0]!;
    expect(shingleOverlap(pageBodyCopy(g), `${pageBodyCopy(g)} extra words here`)).toBeGreaterThan(0.9);
  });
  it("new pages are in the sitemap", async () => {
    const urls = (await sitemap()).map((s) => s.url);
    for (const s of NEW_GENERATOR_SLUGS) expect(urls).toContain(`https://www.komendly.com/tools/${s}`);
    expect(urls).not.toContain("https://www.komendly.com/tools/ozzys-ad-report");
  });
});
