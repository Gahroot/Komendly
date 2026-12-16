// Growth Autopilot paused fallback: when AUTOPILOT_ON_SALE is switched off (simulated via ADS_AUTOPILOT_ON_SALE_TEST=0),
// nothing can sell Autopilot and public pages fall back to Ozzy Ad Department.
import { describe, expect, it, vi } from "vitest";
vi.hoisted(() => { process.env.ADS_AUTOPILOT_ON_SALE_TEST = "0"; });
import { AUTOPILOT_ON_SALE, isPlanForSale, PLANS_FOR_SALE } from "../billing-config";
import { autopilotLaunchState } from "../autopilot-launch";
import { AUTOPILOT_SELLING, LEAD_PLAN } from "../public-offer";
import { autopilotForSale } from "../roofer-offer";

describe("Growth Autopilot paused", () => {
  it("the switch is off and nothing can sell the plan", () => {
    expect(AUTOPILOT_ON_SALE).toBe(false);
    expect(AUTOPILOT_SELLING).toBe(false);
    expect(isPlanForSale("autopilot")).toBe(false);
    expect(autopilotForSale()).toBe(false);
    expect(PLANS_FOR_SALE.map((p) => p.key)).not.toContain("autopilot");
  });
  it("public pages lead with Ozzy Ad Department", () => {
    expect(LEAD_PLAN.key).toBe("ad_department");
    expect(PLANS_FOR_SALE.filter((p) => p.recommended).map((p) => p.key)).toEqual(["ad_department"]);
  });
  it("the $97 Autopilot first month never opens, even for an eligible workspace", () => {
    const now = new Date("2026-12-02T12:00:00Z");
    expect(autopilotLaunchState(new Date("2026-12-02T10:00:00Z"), false, now).open).toBe(false);
  });
});
