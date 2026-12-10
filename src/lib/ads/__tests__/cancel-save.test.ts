import { describe, expect, it } from "vitest";
import { CANCEL_SAVE_FROM, cancelSaveOffer } from "../cancel-save";

const ws = (adsPlan: string, subscriptionStatus = "active", stripeSubscriptionId: string | null = "sub_1") => ({ adsPlan, subscriptionStatus, stripeSubscriptionId });

describe("cancel-save offer (downgrade to Starter)", () => {
  it("offers Starter at $49 to live monthly Ad Department and Agency subscribers", () => {
    for (const p of CANCEL_SAVE_FROM) expect(cancelSaveOffer(ws(p), "month")).toMatchObject({ to: "starter", toPriceCents: 4900 });
  });
  it("never offers it to Starter, Growth Autopilot (stopping the team is a different flow), yearly, canceled or free accounts", () => {
    expect(cancelSaveOffer(ws("starter"), "month")).toBeNull();
    expect(cancelSaveOffer(ws("autopilot"), "month")).toBeNull();
    expect(cancelSaveOffer(ws("ad_department"), "year")).toBeNull();
    expect(cancelSaveOffer(ws("ad_department"), null)).toBeNull();
    expect(cancelSaveOffer(ws("ad_department", "canceled"), "month")).toBeNull();
    expect(cancelSaveOffer(ws("ad_department", "active", null), "month")).toBeNull();
  });
});
