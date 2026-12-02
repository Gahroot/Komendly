// Homepage offer card (DiyOffer): the $97 is shown as available ONLY to a viewer who can really buy it; everyone else sees
// the real $197/month and the $97 only as the honest condition. One gold button, the one guarantee, no jargon.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DiyOffer, FIRST_MONTH_CONDITION, type DiyOfferProps } from "../diy-offer";
import { LAUNCH_QUARTER } from "@/lib/ads/billing-config";
import { DEPT_GETS } from "@/lib/ads/pricing-copy";
import { AUTOPILOT_GUARANTEE_LINE, NO_GUARANTEE_LINE } from "@/lib/ads/public-offer";
import { ADS_GUARANTEE } from "@/lib/ads/billing-config";

const base: DiyOfferProps = { startHref: "/ads/signup?next=%2Fads%2Fbilling%3Fplan%3Dad_department", freeHref: "/#studio-url" };
const html = (p: Partial<DiyOfferProps> = {}) => renderToStaticMarkup(createElement(DiyOffer, { ...base, ...p }));
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const open = { state: "open", expiresAt: new Date("2026-12-03T00:12:00Z") } as const;
const BANNED = [/unlimited/i, /20x/i, /stacked value/i, /\bBonus:/, /autopilot/i, /\$297/, /website2ads/i, /one[- ]click publish/i, /guarantee[ds]? (leads|sales|roi)/i, /\| Komendly/];

describe("DiyOffer: the $97 is only offered when it is real for this viewer", () => {
  it("signed out (default): real $197 price, the $97 only as the honest condition, never available now", () => {
    const h = html();
    const t = text(h);
    expect(t).toContain("$197 / month");
    expect(t).toContain("Make your 10 free ads first: if you start within 72 hours you pay $97 for the first month.");
    expect(FIRST_MONTH_CONDITION).toBe("Make your 10 free ads first: if you start within 72 hours you pay $97 for the first month.");
    for (const s of ["Start for $97", "$97 your first month", "$97 today", "first month ends"]) expect(t).not.toContain(s);
    expect(t).toContain("See your 10 free ads first");
    expect(h).toContain('href="/#studio-url"');
    expect(h).toContain('data-first-month="after_free_ads"');
    expect(h).not.toContain("data-pricing-offer");
  });
  it("eligible (open): $97 first month with the deadline, the offer terms, and the button goes to the checkout that applies it", () => {
    const h = html({ firstMonth: open, startHref: "/ads/billing?plan=ad_department" });
    const t = text(h);
    expect(t).toContain("$97 your first month");
    expect(t).toContain("Then $197/month");
    expect(t).toContain("Your $97 first month ends Wed, Dec 2, 4:12 PM PT.");
    expect(t).toContain("$97 today, then $197/month, renews monthly. Cancel anytime online.");
    expect(t).toContain("Start for $97");
    expect(t).not.toContain("Make your 10 free ads first");
    expect(h).toContain('href="/ads/billing?plan=ad_department"');
    expect(h).toContain(`data-pricing-offer="${LAUNCH_QUARTER.key}"`);
    expect(h).toContain('data-first-month="open"');
  });
  it("not eligible (window closed, not sold, lookup failed): the real price and a plain start button, no $97 anywhere", () => {
    const h = html({ firstMonth: { state: "none" } });
    const t = text(h);
    expect(t).toContain("$197 / month");
    expect(t).toContain("Start Ozzy Ad Department");
    expect(t).not.toContain("$97");
    expect(h).toContain(`href="${base.startHref}"`);
  });
  it("already on a plan: Manage your plan, no $97, no free-ads nudge", () => {
    const h = html({ firstMonth: open, onPlan: true });
    const t = text(h);
    expect(t).toContain("Manage your plan");
    expect(t).not.toContain("$97");
    expect(t).not.toContain("free ads first");
    expect(h).toContain('href="/ads/billing"');
    expect(h).toContain('data-first-month="on_plan"');
  });
});

describe("DiyOffer: one decision, plain words", () => {
  const cases: [string, Partial<DiyOfferProps>][] = [["signed out", {}], ["eligible", { firstMonth: open }], ["not eligible", { firstMonth: { state: "none" } }], ["on a plan", { onPlan: true }]];
  for (const [name, p] of cases) {
    it(`${name}: exactly one gold button, the one guarantee, no promises, no banned words`, () => {
      const h = html(p);
      const t = text(h);
      expect(h.match(/spellbar__cta/g)).toHaveLength(1);
      // The customer posts the ads herself and Autopilot is paused: the 30-day refund, never the Autopilot "live in 7 days" line.
      expect(t).toContain(ADS_GUARANTEE);
      expect(t).not.toContain("within 7 days of you connecting Meta");
      expect(t).toContain(NO_GUARANTEE_LINE);
      for (const re of BANNED) expect(t).not.toMatch(re);
      for (const g of DEPT_GETS) expect(t).toContain(g);
    });
  }
  it("price card comes before the worry cards in the page order (phone first); four worries, not eight", () => {
    const h = html();
    expect(h.indexOf("What you get")).toBeLessThan(h.indexOf('aria-label="Common worries"'));
    expect(h.match(/Worried/g)).toHaveLength(4);
    expect(text(h)).not.toContain("How it works:");
  });
  it("a pay control always carries the renewal terms and the secure-payment line (not shown on a plan)", () => {
    expect(text(html())).toContain("$197/month, renews monthly. Cancel anytime online.");
    expect(text(html())).toContain("Secure payment by Stripe. We never store your card.");
    expect(text(html({ onPlan: true }))).not.toContain("Secure payment by Stripe");
  });
});
