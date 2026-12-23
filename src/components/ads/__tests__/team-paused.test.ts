// /ads/team while Growth Autopilot (done for you) is paused for new buyers: ONE plain card, no buy button, no price for the
// paused plan, the honest do-it-yourself alternative; customers who already have the team keep their own page.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TeamPaused, teamPageView } from "../team/team-paused";

const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const BANNED = [/autopilot/i, /\$297/, /\$497/, /\$97/, /founding/i, /hire/i, /claim/i, /start for/i, /unlimited/i, /website2ads/i, /guarantee[ds]? (leads|sales|roi)/i];

describe("teamPageView: who sees what on /ads/team", () => {
  it("Autopilot off: only a customer who already has the team gets the team page; everyone else the paused card", () => {
    expect(teamPageView({ hired: true, checkoutSuccess: false, onSale: false })).toBe("app");
    expect(teamPageView({ hired: false, checkoutSuccess: false, onSale: false })).toBe("paused");
    expect(teamPageView({ hired: false, checkoutSuccess: true, onSale: false })).toBe("pending");
  });
  it("the default follows the real switch (AUTOPILOT_ON_SALE is false): never the offer", () => {
    expect(teamPageView({ hired: false, checkoutSuccess: false })).toBe("paused");
  });
  it("Autopilot on (switch flipped back): the offer, and the team page for customers", () => {
    expect(teamPageView({ hired: false, checkoutSuccess: false, onSale: true })).toBe("offer");
    expect(teamPageView({ hired: true, checkoutSuccess: false, onSale: true })).toBe("app");
  });
});

describe("TeamPaused: one plain card, no buy button", () => {
  it("not a customer: says it is full, offers the do-it-yourself plan with one button to /ads/pricing", () => {
    const h = renderToStaticMarkup(createElement(TeamPaused));
    const t = text(h);
    expect(t).toContain("Done-for-you is full right now");
    expect(t).toContain("Do it yourself with the Ozzy Ad Department");
    expect(h).toContain('href="/ads/pricing"');
    expect(h.match(/<a /g)).toHaveLength(1);
    expect(h.match(/spellbar__cta/g)).toHaveLength(1);
    expect(t).toContain("$197/month");
    for (const re of BANNED.filter((r) => !/\$97|hire|claim/.test(r.source))) expect(t).not.toMatch(re);
    expect(t).not.toContain("$97");
  });
  it("already on a plan: points to their plan, still no buy button", () => {
    const h = renderToStaticMarkup(createElement(TeamPaused, { onPaidPlan: true }));
    expect(text(h)).toContain("Done-for-you is full right now");
    expect(h).toContain('href="/ads/billing"');
    expect(h).not.toContain("/ads/pricing");
    expect(h.match(/<a /g)).toHaveLength(1);
  });
});

describe("/ads/team page source", () => {
  it("renders the paused card instead of redirecting a non-customer to /pricing", () => {
    const src = readFileSync(join(process.cwd(), "src/app/ads/team/page.tsx"), "utf8");
    expect(src).toContain("teamPageView(");
    expect(src).toContain("<TeamPaused");
    expect(src).not.toMatch(/redirect\([^)]*"\/pricing"/);
    expect(src).not.toMatch(/import[^;]*AUTOPILOT_ON_SALE/);
  });
});
