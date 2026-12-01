// A finished free pack asks for ONE thing at a time: the $9 unlock beside the locked ads, plans as one small link, and only a thank-you after buying.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/ads/billing/_components/billing-action-button", () => ({ BillingActionButton: ({ label }: { label: string }) => createElement("button", null, label) }));

import { singleOfferMode } from "@/lib/ads/offer-value";
import { PlansLink } from "../trial-upsell";
import { UnlockPackNext } from "../unlock-pack-offer";

const base = { trialUnpaid: true, done: true, unlockNow: true, justUnlocked: false };

describe("singleOfferMode", () => {
  it("is on for a finished, unpaid free pack with the $9 unlock on sale", () => {
    expect(singleOfferMode(base)).toBe(true);
  });
  it("is off while the pack is still being made, for paid workspaces, when there is no $9 to sell, and right after buying it", () => {
    expect(singleOfferMode({ ...base, done: false })).toBe(false);
    expect(singleOfferMode({ ...base, trialUnpaid: false })).toBe(false);
    expect(singleOfferMode({ ...base, unlockNow: false })).toBe(false);
    expect(singleOfferMode({ ...base, justUnlocked: true })).toBe(false);
  });
});

describe("PlansLink", () => {
  it("is one plain text link to the pricing page, no button and no price", () => {
    const h = renderToStaticMarkup(createElement(PlansLink, { runId: "r1" }));
    expect(h).toContain('href="/ads/pricing"');
    expect(h).toContain("See the monthly plans");
    expect(h).not.toContain("<button");
    expect(h).not.toMatch(/\$\d/);
  });
});

describe("UnlockPackNext (after the $9 unlock)", () => {
  const html = (couponReady: boolean) => renderToStaticMarkup(createElement(UnlockPackNext, { couponReady, adsLink: false, runId: "r1" }));
  it("leads with the thank-you and a primary 'Go to my ads' button that jumps to the ads", () => {
    const h = html(true);
    expect(h).toContain("Payment received. Thank you.");
    expect(h).toContain("Your pack is unlocked. Download your ads below.");
    expect(h).toContain('href="#pack-ads"');
    expect(h.indexOf("Go to my ads")).toBeLessThan(h.indexOf("Want ads like these every month?"));
  });
  it("keeps Starter as one quieter line lower down, with the $9 credited when the coupon is ready", () => {
    const h = html(true);
    expect(h).toContain("Want ads like these every month?");
    expect(h).toMatch(/Start .* for \$40/);
    expect(html(false)).toMatch(/Start .* for \$49/);
  });
  it("says nothing banned (no promised results, no 'unlimited')", () => {
    expect(html(true).toLowerCase()).not.toContain("unlimited");
  });
});
