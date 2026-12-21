// Public /pricing: same structure as the signed-in page, the real $197 for a signed-out or ineligible viewer, the $97 only
// for a viewer the server says can buy it, Cyber Week yearly, a plain FAQ with cancel/refund first, no jargon or banned words.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PublicPricing, viewerFromResponse, type PublicPricingProps, type PublicViewer } from "../_components/public-pricing";
import { ADS_GUARANTEE } from "@/lib/ads/billing-config";

const base: PublicPricingProps = { yearly: false, initialFirstMonth: { state: "after_free_ads" } };
const html = (p: Partial<PublicPricingProps> = {}) => renderToStaticMarkup(createElement(PublicPricing, { ...base, ...p }));
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const open = { state: "open", expiresAt: new Date("2026-12-03T00:12:00Z") } as const;
const viewer = (v: Partial<PublicViewer>): PublicViewer => ({ signedIn: true, firstMonth: { state: "none" }, onPlan: false, ...v });
const BANNED = [/unlimited/i, /20x/i, /stacked value/i, /1,119/, /awareness/i, /website2ads/i, /one[- ]click publish/i, /guarantee[ds]? (leads|sales|roi)/i, /\| Komendly/];

describe("public /pricing: signed-out visitor (what the cached page renders)", () => {
  const h = html();
  const t = text(h);
  it("shows the real $197 as the offer; the $97 only as the honest condition", () => {
    expect(t).toContain("$197 / month");
    expect(t).toContain("Make your 10 free ads first. Start within 72 hours of getting them and your first month is $97.");
    for (const s of ["Start for $97", "$97 your first month", "$97 today", "first month ends"]) expect(t).not.toContain(s);
    expect(t).toContain("Start Ozzy Ad Department");
  });
  it("buttons go through sign-up and keep the plan; the free-ads link goes through sign-up too", () => {
    expect(h).toContain('href="/ads/signup?next=%2Fads%2Fbilling%3Fplan%3Dad_department"');
    expect(h).toContain('href="/ads/signup?next=%2Fads%2Fbilling%3Fplan%3Dstarter"');
    expect(h).toContain('href="/ads/signup?next=%2Fads%2Fapp"');
  });
  it("ONE price card with ONE gold button, in order: card, what you get, all plans, questions", () => {
    expect(h.match(/spellbar__cta/g)).toHaveLength(1);
    expect(h.match(/data-pricing-plan="ad_department"/g)).toHaveLength(1);
    expect(h.indexOf('id="price-card-h"')).toBeLessThan(h.indexOf('id="gets-h"'));
    expect(h.indexOf('id="gets-h"')).toBeLessThan(h.indexOf('id="all-plans-h"'));
    expect(h.indexOf('id="all-plans-h"')).toBeLessThan(h.indexOf('id="faq-h"'));
  });
  it("cancel/refund is the first FAQ question; the exact guarantee and the no-promise line stay", () => {
    expect(t.indexOf("Can I cancel? What about a refund?")).toBeGreaterThan(t.indexOf("Questions"));
    expect(t.indexOf("Can I cancel? What about a refund?")).toBeLessThan(t.indexOf("Who puts the ads on Facebook?"));
    expect(t).toContain(ADS_GUARANTEE);
    expect(t).not.toContain("within 7 days of you connecting Meta");
    expect(t).toContain("We can't promise a number of leads or sales.");
    expect(t).toContain("Secure payment by Stripe. We never store your card.");
  });
  it("no repeated cards, no jargon before the FAQ, no banned words", () => {
    for (const s of ["Worried", "Make your own, too", "Premium add-on", "Launch Kit", "Need a few more credits", "Hire Ozzy", "Captain"]) expect(t).not.toContain(s);
    for (const re of BANNED) expect(t).not.toMatch(re);
    expect(t.slice(0, t.indexOf("Questions"))).not.toMatch(/credit/i);
    expect(t).toContain("No watermark on your ads");
  });
  it("Ozzy runs your ads: the headline, the three steps, the ad-spend line, and every launch waits for the owner's OK", () => {
    expect(t).toContain("Ozzy runs your store's Facebook and Instagram ads");
    for (const s of ["Get 10 free ads", "Chat with Ozzy", "Say OK and Ozzy sets them up"]) expect(t).toContain(s);
    expect(t.indexOf("Get 10 free ads")).toBeLessThan(t.indexOf("Chat with Ozzy"));
    expect(t).toContain("You pay Facebook directly for your ad spend. You set the limit.");
    expect(t).toContain("Nothing goes live or changes until you say OK.");
  });
  it("Growth Autopilot (founding price) comes first as the anchor, Ozzy Ad Department is the recommended pick, both buyable", () => {
    expect(h.indexOf('data-plan-role="anchor"')).toBeGreaterThan(-1);
    expect(h.indexOf('data-plan-role="anchor"')).toBeLessThan(h.indexOf('data-plan-role="recommended"'));
    expect(text(h.slice(h.indexOf('data-plan-role="anchor"'), h.indexOf('data-plan-role="recommended"')))).toMatch(/Growth Autopilot \$297 \/ month founding price/);
    expect(t).toContain("Recommended for online stores");
    expect(h).toContain('href="/ads/signup?next=%2Fads%2Fbilling%3Fplan%3Dautopilot"');
  });
});

describe("public /pricing: a signed-in viewer (answer from /api/ads/pricing-viewer)", () => {
  it("eligible: $97 with its deadline, and the button goes to the checkout that applies it (no sign-up detour)", () => {
    const h = html({ viewer: viewer({ firstMonth: open }) });
    const t = text(h);
    expect(t).toContain("$97 your first month");
    expect(t).toContain("Your $97 first month ends Wed, Dec 2, 4:12 PM PT.");
    expect(t).toContain("Start for $97");
    expect(h).toContain('href="/ads/billing?plan=ad_department"');
    expect(h).not.toContain("/ads/signup");
    expect(h.match(/spellbar__cta/g)).toHaveLength(1);
  });
  it("not eligible (window closed or not sold): no $97 anywhere, not even in the FAQ", () => {
    const t = text(html({ viewer: viewer({ firstMonth: { state: "none" } }) }));
    expect(t).toContain("$197 / month");
    expect(t).not.toContain("$97");
  });
  it("signed in but free ads not finished: only the honest condition, never available", () => {
    const t = text(html({ viewer: viewer({ firstMonth: { state: "after_free_ads" } }) }));
    expect(t).toContain("Make your 10 free ads first");
    expect(t).not.toContain("Start for $97");
  });
  it("already on a plan: Manage your plan, no $97", () => {
    const h = html({ viewer: viewer({ firstMonth: open, onPlan: true }) });
    expect(text(h)).toContain("Manage your plan");
    expect(text(h)).not.toContain("$97");
    expect(h).toContain('href="/ads/billing"');
  });
});

describe("public /pricing: Cyber Week yearly and the viewer answer parser", () => {
  it("yearly + Cyber Week: the sale price, the 12-payment comparison and the real deadline", () => {
    const t = text(html({ yearly: true, cyber: { price: "$1,497", twelveMonthly: "$2,364", href: "/ads/bfcm" } }));
    expect(t).toContain("$1,497");
    expect(t).toContain("$2,364");
    expect(t).toContain("Ends Friday night (Dec 4, 11:59 pm PT)");
  });
  it("viewerFromResponse: only an explicit open answer opens the $97; anything odd means no $97", () => {
    expect(viewerFromResponse({ onPlan: false, firstMonth: { state: "open", expiresAt: "2026-12-03T00:12:00.000Z" } })).toEqual({ signedIn: true, onPlan: false, firstMonth: { state: "open", expiresAt: new Date("2026-12-03T00:12:00.000Z") } });
    expect(viewerFromResponse({ firstMonth: { state: "open" } }).firstMonth).toEqual({ state: "open", expiresAt: null });
    expect(viewerFromResponse({ firstMonth: { state: "after_free_ads" } }).firstMonth).toEqual({ state: "after_free_ads" });
    expect(viewerFromResponse({ onPlan: true, firstMonth: { state: "open", expiresAt: null } }).onPlan).toBe(true);
    for (const bad of [null, undefined, "x", 3, {}, { firstMonth: { state: "maybe" } }, { firstMonth: null }]) expect(viewerFromResponse(bad).firstMonth).toEqual({ state: "none" });
  });
});

describe("public /pricing: page and SEO source", () => {
  const src = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
  it("the title never gets the ' | Komendly' suffix (absolute), the page does not read the session on the server", () => {
    expect(src("src/app/pricing/layout.tsx")).toMatch(/title: \{ absolute: TITLE \}/);
    expect(src("src/app/pricing/layout.tsx")).toContain("Pricing: Ozzy runs your store's Facebook and Instagram ads");
    expect(src("src/app/pricing/page.tsx")).not.toMatch(/getCurrentUser|cookies\(|headers\(\)/);
    expect(src("src/app/pricing/page.tsx")).toContain("pricingViewer(null)");
  });
  it("the public page does not use the old repeated-card component or the Make-my-video header button", () => {
    const page = src("src/app/pricing/page.tsx");
    expect(page).not.toContain("OzzyPricing");
    expect(page).toContain("<SiteHeader cta={false} />");
  });
});
