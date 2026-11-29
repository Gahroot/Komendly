import { describe, expect, it } from "vitest";
import { IG_SLUGS, igBodyStrings, igTradePage, instagramPathFor } from "../instagram-trade-pages";
import { SEASONAL_TRADES, seasonalBodyStrings, seasonalTradePage, seasonalTradesFor } from "../seasonal-trade-pages";
import { getIndustry } from "../../ads/industries";
import { season } from "../trade-playbooks";

const BANNED = /one-click|email verification required|guarantee[ds]?|more leads|\d+\s?%|\| Komendly|publish(es|ed)? automatically|auto-?publish/i;

/** Share of A's distinct body strings that also appear in B. */
function overlap(a: string[], b: string[]): number {
  const A = new Set(a.map((s) => s.trim().toLowerCase())), B = new Set(b.map((s) => s.trim().toLowerCase()));
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return n / A.size;
}

function siblingCheck(pages: Array<{ path: string; body: string[] }>) {
  for (const a of pages) for (const b of pages) {
    if (a.path === b.path) continue;
    expect(overlap(a.body, b.body), `${a.path} vs ${b.path}`).toBeLessThanOrEqual(0.5);
  }
}

describe("instagram trade pages", () => {
  const pages = IG_SLUGS.map((s) => igTradePage(s)!);
  it("has the 10 trades, all in the industry registry, with full content", () => {
    expect(IG_SLUGS).toHaveLength(10);
    for (const p of pages) {
      expect(getIndustry(p.slug), p.slug).toBeTruthy();
      expect(p.path).toBe(`/ad-examples/${p.slug}/instagram`);
      expect(p.feed.length).toBeGreaterThanOrEqual(2);
      expect(p.stories.length).toBeGreaterThanOrEqual(2);
      expect(p.carousels.length).toBeGreaterThanOrEqual(2);
      expect(p.hashtags.length).toBeLessThanOrEqual(5);
      expect(p.faq.length).toBeGreaterThanOrEqual(4);
      expect(BANNED.test([p.title, p.description, ...igBodyStrings(p)].join("\n")), p.slug).toBe(false);
    }
    expect(new Set(pages.map((p) => p.title)).size).toBe(pages.length);
  });
  it("every page links to its hub, and the hub links back", () => {
    for (const p of pages) {
      expect(p.links[0]!.href).toBe(`/ad-examples/${p.slug}`);
      expect(instagramPathFor(p.slug)).toBe(p.path);
    }
    expect(instagramPathFor("bakeries")).toBeNull();
  });
  it("siblings share no more than half their body strings", () => {
    siblingCheck(pages.map((p) => ({ path: p.path, body: igBodyStrings(p) })));
  });
});

describe("seasonal trade pages", () => {
  const pages = SEASONAL_TRADES.map((x) => seasonalTradePage(x.season, x.trade)!);
  it("has the 6 combos with 5 concepts each and real seasons/trades", () => {
    expect(pages).toHaveLength(6);
    for (const p of pages) {
      expect(p, `${SEASONAL_TRADES}`).toBeTruthy();
      expect(season(p.season)).toBeTruthy();
      expect(p.concepts).toHaveLength(5);
      expect(p.timing.length).toBeGreaterThanOrEqual(3);
      expect(BANNED.test([p.title, p.description, ...seasonalBodyStrings(p)].join("\n")), p.path).toBe(false);
    }
  });
  it("every page links to its season hub and trade page, and the hub lists it", () => {
    for (const p of pages) {
      expect(p.links.map((l) => l.href)).toContain(`/seasonal/${p.season}`);
      expect(p.links.map((l) => l.href)).toContain(`/ad-examples/${p.trade}`);
      expect(seasonalTradesFor(p.season).map((x) => x.path)).toContain(p.path);
    }
  });
  it("siblings share no more than half their body strings", () => {
    siblingCheck(pages.map((p) => ({ path: p.path, body: seasonalBodyStrings(p) })));
  });
});
