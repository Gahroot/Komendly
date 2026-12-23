// "Ozzy runs your ads" (founder decision 21 Dec 2026): one offer across the homepage, both pricing pages, /free-ads/online and
// the in-app offer after the free pack. The name is Ozzy (never the in-app feature name), every number comes from config,
// no result promises, and the three steps + the ad-spend line say the same thing everywhere.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OzzyOffer } from "@/components/billing/ozzy-offer";
import { OzzySteps } from "@/components/billing/ozzy-steps";
import { FREE_TRIAL_ADS } from "../bonus-access";
import { AUTOPILOT_SELLING, PUBLIC_OFFER } from "../public-offer";
import { BIZ_KINDS, OZZY_COPY, parseBizKind, OZZY_DEPT_ONE_LINE, OZZY_DEPT_PRICE_LINE, OZZY_HEADLINE, OZZY_LAUNCH_LINE, OZZY_OK_LINE, OZZY_SPEND_LINE, OZZY_STEPS, OZZY_SUB } from "../ozzy-offer";
import { DEPT_GETS } from "../pricing-copy";

const src = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const COPY = [OZZY_HEADLINE, OZZY_SUB, OZZY_SPEND_LINE, OZZY_OK_LINE, OZZY_LAUNCH_LINE, OZZY_DEPT_ONE_LINE, OZZY_DEPT_PRICE_LINE, ...OZZY_STEPS.flatMap((s) => [s.title, s.text, s.tag]), ...DEPT_GETS].join(" ");
const BANNED = [/captain/i, /unlimited/i, /one[- ]click/i, /guarantee[ds]? (leads|sales|revenue|roi)/i, /\bget \d+ (leads|sales|customers|orders)/i, /\bmore (sales|leads)\b/i, /\bROI\b/, /watermark(?!s? on| on your)/i, /\| Komendly/];
const PUBLIC_FILES = [
  "src/app/page.tsx", "src/components/studio/studio-hero.tsx", "src/components/studio/biz-kind.tsx", "src/components/studio/studio-journey.tsx", "src/components/studio/studio-closing.tsx",
  "src/app/pricing/layout.tsx", "src/app/pricing/page.tsx", "src/app/pricing/_components/public-pricing.tsx", "src/app/ads/pricing/page.tsx",
  "src/components/billing/ads-pricing.tsx", "src/components/billing/ozzy-offer.tsx", "src/components/billing/ozzy-steps.tsx",
  "src/app/free-ads/online/page.tsx", "src/components/ads/trial-upsell.tsx", "src/components/ads/launch-quarter-card.tsx", "src/lib/ads/ozzy-offer.ts",
];

describe("Ozzy offer copy", () => {
  it("headline and the three steps, in order, free pack first", () => {
    expect(OZZY_HEADLINE).toBe("Ozzy makes and runs your business's ads");
    expect(OZZY_STEPS.map((s) => s.title)).toEqual(["He makes your ads", "He runs them", "He manages them"]);
    expect(OZZY_STEPS[0]!.tag).toBe("Free to start");
    expect(OZZY_STEPS[0]!.text).toContain(`${FREE_TRIAL_ADS} free ads`);
    expect(OZZY_STEPS[0]!.text).toContain("No card");
    expect(OZZY_STEPS[2]!.text).toContain("You approve it first");
    expect(OZZY_STEPS[1]!.text).toContain("nothing runs until you turn it on");
    expect(OZZY_SPEND_LINE).toBe("You pay Facebook and Google directly for your ad spend. You set the limit.");
  });
  it("three versions of the page: any business, online store, service business; all name Google and keep the free pack first", () => {
    expect(BIZ_KINDS.map((k) => OZZY_COPY[k].headline)).toEqual(["Ozzy makes and runs your business's ads", "Ozzy makes and runs your store's ads", "Ozzy makes and runs your service business's ads"]);
    for (const k of BIZ_KINDS) {
      const c = OZZY_COPY[k];
      const all = [c.headline, c.sub, c.madeFrom, ...c.steps.flatMap((s) => [s.title, s.text])].join(" ");
      expect(c.headline).toContain(c.em);
      expect(c.sub).toContain("Facebook, Instagram and Google");
      expect(c.steps[1]!.text).toContain("Google Search ads");
      if (k !== "store") expect(all).not.toMatch(/\bstore\b/i);
      for (const re of BANNED) expect(all).not.toMatch(re);
    }
    expect([parseBizKind("store"), parseBizKind("service"), parseBizKind("x"), parseBizKind(undefined), parseBizKind(["store"])]).toEqual(["store", "service", "business", "business", "business"]);
  });
  it("prices come from config", () => {
    expect(OZZY_DEPT_PRICE_LINE).toBe(`${PUBLIC_OFFER.diyFirstMonth} the first month if you start within ${PUBLIC_OFFER.launchWindowHours} hours of your free ads, then ${PUBLIC_OFFER.diyPrice}/month`);
    expect(src("src/lib/ads/ozzy-offer.ts")).not.toMatch(/\$\d/);
    expect(src("src/components/billing/ozzy-offer.tsx")).not.toMatch(/\$\d/);
  });
  it("no banned words or promises in the shared copy", () => {
    for (const re of BANNED) expect(COPY).not.toMatch(re);
  });
  it("no public page or the in-app offer names the in-app feature or promises results", () => {
    for (const f of PUBLIC_FILES) {
      const s = src(f).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l)).join("\n");
      for (const re of [/captain/i, /unlimited/i, /one[- ]click/i, /guarantee[ds]? (leads|sales|roi)/i]) expect(s, `${f} ${re}`).not.toMatch(re);
    }
  });
});

describe("OzzyOffer render", () => {
  const html = (p: Partial<Parameters<typeof OzzyOffer>[0]> = {}) => renderToStaticMarkup(createElement(OzzyOffer, { deptHref: "/d", autopilotHref: "/a", freeHref: "/f", firstMonth: { state: "after_free_ads" }, ...p }));
  it("Growth Autopilot first (anchor) while on sale, then Ozzy Ad Department recommended with the one gold button", () => {
    const h = html();
    const rec = h.indexOf('data-plan-role="recommended"');
    expect(rec).toBeGreaterThan(-1);
    if (AUTOPILOT_SELLING) expect(h.indexOf('data-plan-role="anchor"')).toBeLessThan(rec);
    expect(h.match(/spellbar__cta/g)).toHaveLength(1);
    expect(h.indexOf("spellbar__cta")).toBeGreaterThan(rec);
    expect(text(h)).toContain(OZZY_SPEND_LINE);
    expect(text(h)).toContain(OZZY_OK_LINE);
  });
  it("freeFirst before the free ads: the gold button is the free ads, the plan is a text link with its real terms", () => {
    const h = html({ freeFirst: true });
    const t = text(h);
    expect(t).toContain(`Get my ${PUBLIC_OFFER.freeAds} free ads first`);
    expect(t).toContain(`Or start ${PUBLIC_OFFER.diyName} now: ${PUBLIC_OFFER.diyPrice}/month`);
    expect(t).not.toContain(`Start for ${PUBLIC_OFFER.diyFirstMonth}`);
  });
  it("the founding-spots count only when known; full = no buy button", () => {
    if (!AUTOPILOT_SELLING) return;
    expect(text(html({ spotsLeft: 3 }))).toContain("3 left.");
    expect(html({ spotsLeft: 0 })).not.toContain('href="/a"');
  });
  it("the steps list renders all three with the spend line", () => {
    const t = text(renderToStaticMarkup(createElement(OzzySteps)));
    for (const s of OZZY_STEPS) expect(t).toContain(s.title);
    expect(t).toContain(OZZY_SPEND_LINE);
  });
});

describe("homepage and the in-app offer use the shared offer", () => {
  it("homepage: hero headline, three steps, then the plans", () => {
    const page = src("src/app/page.tsx");
    expect(src("src/components/studio/studio-hero.tsx")).toContain("<HeroCopy");
    expect(src("src/components/studio/studio-journey.tsx")).toContain("useOzzyCopy().steps");
    expect(page.indexOf("<StudioJourney")).toBeLessThan(page.indexOf("<OzzyOffer"));
    expect(page).not.toMatch(/getVariant\("home_hero"\)|home_headline_outcome_vs_free_first/);
  });
  it("after the free pack: 'Want Ozzy to run them?' with the spend line and the owner's OK", () => {
    const s = src("src/components/ads/trial-upsell.tsx");
    expect(s).toContain("Your ads are ready. Want Ozzy to run them?");
    expect(s).toContain("{OZZY_SPEND_LINE}");
    expect(s).toContain("{OZZY_OK_LINE}");
    expect(src("src/components/ads/launch-quarter-card.tsx")).not.toContain("Do it yourself");
  });
});
