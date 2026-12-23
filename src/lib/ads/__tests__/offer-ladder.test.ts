import { describe, expect, it } from "vitest";
import { ADS_GUARANTEE, ADS_GUARANTEE_NAME, ADS_GUARANTEE_WHY, AUTOPILOT_ON_SALE, GUARANTEE_DAYS, TEAM_PLAN_KEYS } from "../billing-config";
import { AUTOPILOT_WAITLIST_NOTE, OFFER_LADDER } from "../public-offer";

describe("offer ladder by delegated responsibility (docs/product/offer-hormozi-2026-12.md)", () => {
  it("has four tiers at the unchanged prices, in order of delegation", () => {
    expect(OFFER_LADDER.map((t) => [t.key, t.priceLabel])).toEqual([["starter", "$49/month"], ["ad_department", "$197/month"], ["autopilot", "$497/month"], ["agency", "$497/month"]]);
  });
  it("Growth Autopilot is a waitlist anchor, never for_sale, while it is paused", () => {
    expect(AUTOPILOT_ON_SALE).toBe(false);
    expect(OFFER_LADDER.find((t) => t.key === "autopilot")!.status).toBe("waitlist");
    expect(AUTOPILOT_WAITLIST_NOTE).not.toMatch(/\bbuy|checkout|limited|only \d+ left/i);
  });
  it("Agency never claims the done-for-you team, and does not get it (TEAM_PLAN_KEYS)", () => {
    expect(TEAM_PLAN_KEYS).toEqual(["autopilot"]);
    expect(OFFER_LADDER.find((t) => t.key === "agency")!.oneLine).toMatch(/does not run ads for you/);
  });
  it("one named, conditional guarantee that covers our work, not results", () => {
    expect(GUARANTEE_DAYS).toBe(30);
    expect(ADS_GUARANTEE).toContain(ADS_GUARANTEE_NAME);
    expect(ADS_GUARANTEE).toMatch(/30-day full refund/);
    expect(ADS_GUARANTEE_WHY).toMatch(/not lead or sales numbers/);
    expect(`${ADS_GUARANTEE} ${ADS_GUARANTEE_WHY}`).not.toMatch(/one[- ]click|guarantee[ds]? (leads|sales|revenue|roi)/i);
  });
});
