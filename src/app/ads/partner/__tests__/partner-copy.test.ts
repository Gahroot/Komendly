// /ads/partner copy: the numbers come from PARTNER_TERMS and the partner's own row, nothing is promised, 4 questions at most.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { partnerBlurbs, partnerFaq, partnerTerms, type PartnerCopyInput } from "../_copy";
import { PARTNER_TERMS } from "@/lib/ads/partner";

const p: PartnerCopyInput = { commissionPct: PARTNER_TERMS.commissionPct, commissionMonths: PARTNER_TERMS.commissionMonths, demoGiftsPerMonth: PARTNER_TERMS.demoGiftsPerMonth, payoutMethod: "paypal", payoutEmail: "pay@studio.test" };
const BANNED = [/unlimited/i, /autopilot/i, /website2ads/i, /one[- ]click publish/i, /guarantee[ds]? (leads|sales|roi)/i, /\| Komendly/, /passive income/i, /get rich/i];

describe("partner copy", () => {
  it("terms state the real numbers (30% for 12 months, 30-day refund window, $50 minimum, 3 demo packs)", () => {
    const t = partnerTerms(p).join(" ");
    expect(t).toContain("30% of every payment");
    expect(t).toContain("12 months");
    expect(t).toContain("30-day refund window");
    expect(t).toContain("$50");
    expect(t).toContain("3 free demo packs a month");
    expect(partnerTerms({ ...p, commissionPct: 25 }).join(" ")).toContain("25% of every payment");
  });
  it("FAQ: at most 4 questions, payout answer uses the partner's own payout details, results are not promised", () => {
    const faq = partnerFaq(p, "me@x.test");
    expect(faq.length).toBeLessThanOrEqual(4);
    expect(faq[0]!.a).toContain("paypal to pay@studio.test");
    expect(partnerFaq({ ...p, payoutEmail: null, payoutMethod: null }, "me@x.test")[0]!.a).toContain("PayPal or Wise to me@x.test");
    expect(faq.map((f) => f.a).join(" ")).toContain("We can't promise a number of leads or sales.");
    expect(faq.map((f) => f.a).join(" ")).toContain("60 days");
  });
  it("blurbs and everything else: no banned words, no invented claims, the link is in every blurb", () => {
    const all = [...partnerBlurbs("https://www.komendly.com/r/abc").flatMap((b) => [b.t, b.b]), ...partnerTerms(p), ...partnerFaq(p, "a@b.c").flatMap((f) => [f.q, f.a])].join("\n");
    for (const re of BANNED) expect(all).not.toMatch(re);
    for (const b of partnerBlurbs("https://www.komendly.com/r/abc")) expect(b.b).toContain("https://www.komendly.com/r/abc");
    expect(all).not.toMatch(/customers' own words|in minutes/);
  });
  it("the page has one primary action (the copy button in the share box): demo packs button is secondary", () => {
    const src = readFileSync(join(process.cwd(), "src/app/ads/partner/page.tsx"), "utf8");
    expect(src).toContain('variant="outline"');
    expect(src).toContain("<PageFaq");
    expect(src).toContain("partnerTerms(partner)");
    expect(src).not.toMatch(/unlimited/i);
  });
});
