import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isPlanForSale } from "@/lib/ads/billing-config";
import { legacySwitchTarget } from "@/components/billing/legacy-switch-offer";
import { TESTIMONIAL_FAQ } from "@/components/testimonials/faq-data";
import { planAppsSummary, testimonialMonthlyPlans, testimonialPlansLabel } from "../money-model";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const BANNED_COPY = [
  /guarantee[ds]? (leads|sales|revenue|roi)/i,
  /\bget \d+ (leads|customers|sign-?ups|appointments)/i,
  /one[- ]click/i,
];

describe("testimonial conversion and live plan alignment", () => {
  it("exposes only for-sale monthly plans that include testimonials", () => {
    const plans = testimonialMonthlyPlans();
    expect(plans.length).toBeGreaterThan(0);
    for (const k of plans) expect(isPlanForSale(k)).toBe(true);
    expect(testimonialPlansLabel()).toBe(isPlanForSale("scale") ? "Scale and Agency" : "Agency");
    if (!isPlanForSale("scale")) {
      expect(planAppsSummary("starter").join(" ")).not.toContain("Scale");
      expect(planAppsSummary("ad_department").join(" ")).not.toContain("Scale");
    }
    for (const key of ["starter", "ad_department", "autopilot", "growth", "scale", "agency"] as const) {
      const rendered = planAppsSummary(key).join("\n");
      for (const re of BANNED_COPY) expect(rendered).not.toMatch(re);
    }
  });

  it("targets a for-sale Ozzy plan when a grandfathered subscriber switches", () => {
    for (const legacy of ["starter", "pro", "enterprise"]) {
      const target = legacySwitchTarget(legacy);
      expect(isPlanForSale(target), `target=${target} for legacy=${legacy}`).toBe(true);
    }
  });

  it("keeps FAQ follow-up copy aligned with live one-off pack and monthly plan pricing", () => {
    const followUp = TESTIMONIAL_FAQ.find((f) => f.q.includes("after my Launch Kit"));
    expect(followUp).toBeDefined();
    expect(followUp?.a).toContain("5-video pack");
    expect(followUp?.a).toContain("$147");
    expect(followUp?.a).toContain("Ozzy Agency");
    expect(followUp?.a).not.toContain("$197");
    for (const item of TESTIMONIAL_FAQ) {
      for (const re of BANNED_COPY) expect(`${item.q}\n${item.a}`).not.toMatch(re);
    }
  });

  it("removes dead legacy-409 upgrade and upsell paths from /testimonials, offer-gate, FAQ, and /register", () => {
    const upsell = read("src/components/testimonials/plans-upsell.tsx");
    expect(upsell).not.toContain("PricingCards");
    expect(upsell).toContain("/register?flow=first_video");
    expect(upsell).toContain("/register?flow=video_pack");
    expect(upsell).toContain("planCheckoutPath(");

    const gate = read("src/components/testimonials/create/offer-gate.tsx");
    expect(gate).not.toContain("/api/stripe/checkout");
    expect(gate).toContain("/api/stripe/credits");
    expect(gate).toContain("VIDEO_PACK_OFFER.key");
    expect(gate).toContain("/ads/billing");

    const reg = read("src/app/register/page.tsx");
    expect(reg).toContain('<OzzyAuth mode="signup" fallback="/ads/app" />');
    expect(reg).not.toContain('redirectTo: "/dashboard"');
    expect(reg).not.toContain("/api/stripe/checkout");
    expect(reg).toContain("/api/stripe/credits");

    const faq = read("src/components/testimonials/faq-data.ts");
    expect(faq).not.toContain("pricing-plans");
    expect(faq).toContain("VIDEO_PACK_OFFER");

    const layout = read("src/app/testimonials/layout.tsx");
    expect(layout).not.toContain("PLAN_CONFIG");
    expect(layout).toContain("TESTIMONIAL_OFFERS");
  });

  it("never advertises hidden Scale on billing, gate, or legacy checkout error when Scale is hidden", () => {
    if (!isPlanForSale("scale")) {
      for (const file of [
        "src/app/dashboard/billing/page.tsx",
        "src/components/hub/testimonial-gate.tsx",
        "src/app/api/stripe/checkout/route.ts",
      ]) {
        expect(read(file), file).not.toMatch(/Scale and Agency|Scale includes/);
      }
    }
  });

  it("keeps customer-facing pages and components compliant with public copy lint rules", () => {
    const files = [
      "src/components/hub/testimonial-gate.tsx",
      "src/components/testimonials/faq-data.ts",
      "src/components/testimonials/plans-upsell.tsx",
      "src/components/testimonials/create/offer-gate.tsx",
      "src/app/testimonials/page.tsx",
      "src/app/testimonials/layout.tsx",
      "src/app/dashboard/billing/page.tsx",
      "src/app/register/page.tsx",
      "src/app/api/stripe/checkout/route.ts",
    ];
    for (const file of files) {
      const src = read(file);
      for (const re of BANNED_COPY) {
        expect(src, `${file} ${re}`).not.toMatch(re);
      }
    }
  });
});
