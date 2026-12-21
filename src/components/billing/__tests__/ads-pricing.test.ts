// /ads/pricing render: price first, ONE primary button, the $97 only for a viewer who can really buy it, one FAQ with
// cancel/refund first, and none of the old jargon (credit counts, "20x Starter", stacked value, bonus credits).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AdsPricing, adsPricingFaq, firstMonthEndsLabel, type AdsPricingProps } from "../ads-pricing";
import { DEPT_GETS, DEPT_STACK_LABELS } from "@/lib/ads/pricing-copy";
import { ADS_GUARANTEE } from "@/lib/ads/billing-config";

const planHref: AdsPricingProps["planHref"] = (plan, y) => (plan ? `/ads/billing?plan=${plan}${y ? "&billing=year" : ""}` : "/ads/billing");
const base: AdsPricingProps = { yearly: false, basePath: "/ads/pricing", planHref, freeHref: "/ads/app", firstMonth: { state: "none" } };
const html = (p: Partial<AdsPricingProps> = {}) => renderToStaticMarkup(createElement(AdsPricing, { ...base, ...p }));
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const open = { state: "open", expiresAt: new Date("2026-12-03T00:12:00Z") } as const;

describe("AdsPricing: the $97 is only shown when it is real for this viewer", () => {
  it("open: $97 first month, the deadline, the real terms, and the button goes to the plan path that opens the offer", () => {
    const h = html({ firstMonth: open });
    const t = text(h);
    expect(t).toContain("$97 your first month");
    expect(t).toContain("Then $197/month");
    expect(t).toContain("Your $97 first month ends Wed, Dec 2, 4:12 PM PT.");
    expect(t).toContain("$97 today, then $197/month, renews monthly. Cancel anytime online.");
    expect(t).toContain("Start for $97");
    expect(h).toContain('href="/ads/billing?plan=ad_department"');
    expect(h).toContain('data-first-month="open"');
  });
  it("not made free ads yet / signed out: the real $197 price, the button starts the normal plan, the $97 is only explained, never offered", () => {
    const h = html({ firstMonth: { state: "after_free_ads" } });
    const t = text(h);
    expect(t).toContain("$197 / month");
    expect(t).toContain("Start Ozzy Ad Department");
    expect(t).not.toContain("Start for $97");
    expect(t).not.toContain("$97 your first month");
    expect(t).not.toContain("$97 today");
    expect(t).not.toContain("first month ends");
    expect(t).toContain("Make your 10 free ads first. Start within 72 hours of getting them and your first month is $97.");
    expect(t).toContain("See your 10 free ads first");
  });
  it("window closed, already used, not sold: no $97 anywhere on the page, not even in the FAQ", () => {
    const t = text(html({ firstMonth: { state: "none" } }));
    expect(t).toContain("$197 / month");
    expect(t).not.toContain("$97");
    expect(t).not.toContain("first month ends");
    expect(t).not.toContain("How does the");
  });
  it("already on a plan: the button opens Billing, no $97, no free-ads nudge", () => {
    const h = html({ firstMonth: open, onPlan: true });
    expect(text(h)).not.toContain("$97");
    expect(text(h)).toContain("Manage your plan");
    expect(h).toContain('href="/ads/billing"');
    expect(text(h)).not.toContain("free ads first");
  });
});

describe("AdsPricing: one decision, price first", () => {
  const h = html({ firstMonth: { state: "after_free_ads" } });
  const t = text(h);
  it("exactly one primary (gold) button and one price card", () => {
    expect(h.match(/spellbar__cta/g)).toHaveLength(1);
    expect(h.match(/aria-labelledby="price-card-h"/g)).toHaveLength(1);
    expect(h.indexOf('id="price-card-h"')).toBeLessThan(h.indexOf('id="gets-h"'));
    expect(h.indexOf('id="gets-h"')).toBeLessThan(h.indexOf('id="all-plans-h"'));
    expect(h.indexOf('id="all-plans-h"')).toBeLessThan(h.indexOf('id="faq-h"'));
  });
  it("short page: no repeated worry cards, how-it-works cards, app cards or testimonial pack box", () => {
    for (const s of ["Worried", "Make your own, too", "Premium add-on", "Launch Kit", "AI testimonial videos", "Need a few more credits", "Captain"]) expect(t).not.toContain(s);
    expect(h.length).toBeLessThan(30_000);
    expect(t.match(/Ozzy Ad Department/g)!.length).toBeLessThanOrEqual(6);
  });
  it("keeps the real guarantee, the no-promise line, the secure strip, and the exact prices", () => {
    expect(t).toContain(ADS_GUARANTEE);
    expect(t).not.toContain("within 7 days of you connecting Meta");
    expect(t).toContain("We can't promise a number of leads or sales.");
    expect(t).toContain("Secure payment by Stripe. We never store your card.");
    expect(t).toContain("$49");
    expect(t).toContain("$497");
    expect(t).toContain("10 ads for $29, 30 ads for $79");
  });
  it("what-you-get is plain words, backed by the plan's real stack", () => {
    for (const g of DEPT_GETS) expect(t).toContain(g);
    expect(DEPT_STACK_LABELS).toEqual(expect.arrayContaining(["Fresh ads every week", "Ozzy Ad Coach", "Edit any ad", "Website check-up", "30-day ad plan", "Hook & caption library"]));
  });
  it("none of the old jargon or forbidden claims", () => {
    for (const re of [/unlimited/i, /20x/i, /stacked value/i, /1,119/, /720/, /awareness/i, /\$19\b/, /\$9\b/, /website2ads/i, /one[- ]click publish/i, /guarantee[ds]? (leads|sales|roi)/i, /\| Komendly/]) expect(t).not.toMatch(re);
    expect(t).toContain("No watermark on your ads");
  });
  it("Growth Autopilot (founding price) is the anchor shown first; Ozzy Ad Department is recommended and has the gold button", () => {
    const h = html();
    const anchor = h.indexOf('data-plan-role="anchor"');
    const rec = h.indexOf('data-plan-role="recommended"');
    expect(anchor).toBeGreaterThan(-1);
    expect(anchor).toBeLessThan(rec);
    expect(text(h.slice(anchor, rec))).toMatch(/Growth Autopilot \$297 \/ month founding price/);
    expect(text(h.slice(anchor, rec))).toContain("Regular price $497");
    expect(h.slice(anchor, rec)).not.toContain("spellbar__cta");
    expect(h.slice(rec)).toContain("spellbar__cta");
    expect(h).not.toContain("Join the waitlist");
    expect(h).toContain('href="/ads/billing?plan=autopilot"');
    expect(h).toContain('data-pricing-plan="autopilot"');
  });
  it("tells the one offer in three steps, with the ad-spend line and the owner's OK, without promising results", () => {
    expect(t.indexOf("Ozzy runs your store's Facebook and Instagram ads")).toBeGreaterThan(-1);
    for (const s of ["Get 10 free ads", "Chat with Ozzy", "Say OK and Ozzy sets them up"]) expect(t).toContain(s);
    expect(t.indexOf("Chat with Ozzy")).toBeLessThan(t.indexOf("Plans"));
    expect(t).toContain("You pay Facebook directly for your ad spend. You set the limit.");
    expect(t).toContain("Nothing goes live or changes until you say OK.");
    expect(t).not.toMatch(/one[- ]click|unlimited|Captain/i);
  });
  it("credit jargon appears only in the FAQ answer that explains it", () => {
    const beforeFaq = t.slice(0, t.indexOf("Questions"));
    expect(beforeFaq).not.toMatch(/credit/i);
    expect(t.slice(t.indexOf("Questions"))).toContain("What is a credit?");
  });
});

describe("AdsPricing: All plans toggle and the Cyber Week yearly price", () => {
  it("monthly lists Starter and Agency monthly, packs, and no second Ozzy Ad Department card", () => {
    const h = html();
    expect(h).toContain('href="/ads/billing?plan=starter"');
    expect(h).toContain('href="/ads/billing?plan=agency"');
    expect(h).toContain('href="/ads/billing"');
    expect(h.match(/data-pricing-plan="ad_department"/g)).toHaveLength(1);
  });
  it("yearly: real yearly prices (10 months for 12) and the yearly links", () => {
    const h = html({ yearly: true });
    const t = text(h);
    expect(t).toContain("$490");
    expect(t).toContain("$4,970");
    expect(t).toContain("$1,970");
    expect(h).toContain('href="/ads/billing?plan=starter&amp;billing=year"');
    expect(h).toContain('aria-pressed="true"');
  });
  it("yearly keeps Growth Autopilot visible at its monthly price (no annual price exists)", () => {
    const h = html({ yearly: true });
    const t = text(h);
    expect(t).toContain("Growth Autopilot");
    expect(t).toContain("$297 / month");
    expect(h).toContain('href="/ads/billing?plan=autopilot"');
    expect(h).not.toContain("plan=autopilot&amp;billing=year");
  });
  it("Cyber Week yearly shows the sale price, the saving base and the real deadline, not the regular yearly price", () => {
    const t = text(html({ yearly: true, cyber: { price: "$1,497", twelveMonthly: "$2,364", href: "/ads/bfcm" } }));
    expect(t).toContain("$1,497");
    expect(t).toContain("$2,364");
    expect(t).toContain("Ends Friday night (Dec 4, 11:59 pm PT)");
    expect(t).not.toContain("$1,970");
  });
});

describe("AdsPricing FAQ", () => {
  it("cancel/refund is the first question; the first-month question exists only when it can be true", () => {
    expect(adsPricingFaq({ state: "none" })[0]!.q).toBe("Can I cancel? What about a refund?");
    const qs = (s: Parameters<typeof adsPricingFaq>[0]) => adsPricingFaq(s).map((f) => f.q);
    expect(qs({ state: "none" }).some((q) => q.includes("$97"))).toBe(false);
    expect(qs(open).some((q) => q.includes("$97"))).toBe(true);
    expect(qs({ state: "after_free_ads" }).some((q) => q.includes("$97"))).toBe(true);
    expect(new Set(qs(open)).size).toBe(qs(open).length);
  });
  it("the deadline reads the same for everyone (Pacific time)", () => {
    expect(firstMonthEndsLabel(new Date("2026-12-05T07:59:59Z"))).toBe("Fri, Dec 4, 11:59 PM PT");
  });
});
