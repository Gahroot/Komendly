import { describe, expect, it } from "vitest";
import { ADLIB_SNAPSHOT } from "../adlib-report-server";
import { GENERATED_TRADE_SLUGS, NICHE_TRADE_SLUGS } from "../free-ads-trades";
import { LEGACY_NO_DATA, NICHE_PAGES, hasNicheData, nicheData, nichePage, nicheStrings, nicheTitle } from "../free-ads-niche";
import { getIndustry } from "../../ads/industries";
import { playbook } from "../trade-playbooks";

const ALL = ["roofers", ...GENERATED_TRADE_SLUGS];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const shingles = (strs: string[]) => { const ws = norm(strs.join(" ")).split(" "); const out = new Set<string>(); for (let i = 0; i + 4 < ws.length; i++) out.add(ws.slice(i, i + 5).join(" ")); return out; };

describe("/free-ads/<trade> pages", () => {
  it("every published trade has copy; every page except the 3 legacy ones has benchmark data and 2+ real ads", () => {
    for (const s of ALL) expect(nichePage(s), s).toBeDefined();
    expect(NICHE_PAGES.map((p) => p.slug).sort()).toEqual([...ALL].sort());
    for (const s of ALL.filter((x) => !LEGACY_NO_DATA.includes(x))) {
      expect(hasNicheData(ADLIB_SNAPSHOT, s), s).toBe(true);
      expect(nicheData(ADLIB_SNAPSHOT, s).ads.length, s).toBe(nichePage(s)!.ads.length);
    }
    for (const s of NICHE_TRADE_SLUGS) expect(LEGACY_NO_DATA).not.toContain(s);
  });
  it("cookie and hub slugs are real", () => {
    for (const p of NICHE_PAGES) {
      if (p.industry) expect(getIndustry(p.industry), p.slug).toBeDefined();
      if (p.examples) expect(playbook(p.examples), p.slug).toBeDefined();
    }
  });
  it("trade FAQs are unique and pages share at most ~50% of their text with any sibling", () => {
    const qs = NICHE_PAGES.flatMap((p) => p.faq.map((f) => f.q));
    expect(new Set(qs).size).toBe(qs.length);
    const sh = NICHE_PAGES.map((p) => [p.slug, shingles(nicheStrings(p))] as const);
    for (const [a, A] of sh) for (const [b, B] of sh) {
      if (a === b) continue;
      const shared = [...A].filter((x) => B.has(x)).length;
      expect(shared / A.size, `${a} vs ${b}`).toBeLessThanOrEqual(0.5);
    }
  });
  it("titles never carry the site suffix; copy avoids banned phrases", () => {
    for (const p of NICHE_PAGES) {
      expect(nicheTitle(p)).not.toMatch(/\| Komendly$/);
      const all = nicheStrings(p).join(" ");
      expect(all, p.slug).not.toMatch(/one[- ]click|email verification required|guarantee[ds]? (leads|sales)|\bget \d+ (leads|customers)/i);
    }
  });
});
