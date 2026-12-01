import { describe, expect, it } from "vitest";
import { autoCheckoutPlan, planCheckoutPath, signedOutBillingRedirect } from "../plan-checkout";

describe("plan checkout handoff", () => {
  it("keeps the picked plan and interval in the billing link", () => {
    expect(planCheckoutPath("ad_department", false)).toBe("/ads/billing?plan=ad_department");
    expect(planCheckoutPath("starter", true)).toBe("/ads/billing?plan=starter&billing=year");
  });

  it("sends signed-out plan pickers to sign-up with the plan kept, others to sign-in", () => {
    expect(signedOutBillingRedirect("ad_department", false)).toBe(`/ads/signup?next=${encodeURIComponent("/ads/billing?plan=ad_department")}`);
    expect(signedOutBillingRedirect(undefined, false)).toBe("/ads/login?next=%2Fads%2Fbilling");
    expect(signedOutBillingRedirect("not_a_plan", true)).toBe(`/ads/login?next=${encodeURIComponent("/ads/billing?billing=year")}`);
  });

  it("auto-opens checkout only for a new buyer on a plan for sale", () => {
    const base = { plan: "ad_department", paid: false, suspended: false, configured: true };
    expect(autoCheckoutPlan(base)).toBe("ad_department");
    expect(autoCheckoutPlan({ ...base, paid: true })).toBeNull();
    expect(autoCheckoutPlan({ ...base, checkout: "canceled" })).toBeNull();
    expect(autoCheckoutPlan({ ...base, suspended: true })).toBeNull();
    expect(autoCheckoutPlan({ ...base, configured: false })).toBeNull();
    expect(autoCheckoutPlan({ ...base, plan: "growth" })).toBeNull();
    expect(autoCheckoutPlan({ ...base, plan: undefined })).toBeNull();
  });
});

import { AUTOPILOT_LAUNCH, LAUNCH_QUARTER } from "../billing-config";
import { billingLaunchOffers, checkoutReturnMessage, checkoutReturnState, checkoutReturnUrls, joinedRunHref, launchOfferTerms, oneTimePaymentIntentData, savedCardOptions } from "../plan-checkout";

describe("shared checkout return URLs (main route + recovery resume)", () => {
  const base = "https://www.komendly.com";
  it("Ad Department offer: success on billing, cancel keeps declined=<key>", () => {
    const u = checkoutReturnUrls({ base, kind: "offer", key: "launch_department", offerPlan: "ad_department" });
    expect(u.success_url).toBe(`${base}/ads/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`);
    expect(u.cancel_url).toBe(`${base}/ads/billing?checkout=canceled&declined=launch_department`);
  });
  it("team plans land on the team page; the $9 unlock on its pack; topups and free months drop declined", () => {
    expect(checkoutReturnUrls({ base, kind: "offer", key: "autopilot_launch", offerPlan: "autopilot" }).success_url).toContain("/ads/team?checkout=success");
    const unlock = checkoutReturnUrls({ base, kind: "topup", key: "unlock_pack", unlockRunId: "run_1" });
    expect(unlock.success_url).toBe(`${base}/ads/runs/run_1?checkout=success&bought=unlock_pack&session_id={CHECKOUT_SESSION_ID}`);
    expect(unlock.cancel_url).toBe(`${base}/ads/billing?checkout=canceled`);
    expect(checkoutReturnUrls({ base, kind: "free_month", key: "starter", freeMonth: true }).cancel_url).not.toContain("declined");
  });
  it("saved-card options are the same everywhere", () => {
    expect(savedCardOptions().saved_payment_method_options.allow_redisplay_filters).toEqual(["always", "limited", "unspecified"]);
    expect(oneTimePaymentIntentData({ product: "ads" })).toEqual({ metadata: { product: "ads" }, setup_future_usage: "off_session" });
  });
});

describe("launch offer terms", () => {
  it("says the real first charge and renewal from config", () => {
    expect(launchOfferTerms(LAUNCH_QUARTER)).toMatch(/^\$97 today, then \$197\/month/);
    expect(launchOfferTerms(AUTOPILOT_LAUNCH)).toMatch(/^\$97 today, then \$297\/month/);
  });
});

describe("billing launch-offer slot", () => {
  const now = Date.now();
  const base = { department: { open: true, expiresAt: new Date(now + 3_600_000) }, autopilot: { open: true, expiresAt: new Date(now + 86_400_000) }, autopilotSpotsLeft: 3, paid: false, suspended: false, configured: true, buyable: () => true, autopilotOnSale: true };
  it("shows open offers, soonest first, the declined one on top", () => {
    expect(billingLaunchOffers(base).map((o) => o.offer.key)).toEqual(["launch_department", "autopilot_launch"]);
    const after = billingLaunchOffers({ ...base, declined: "autopilot_launch" });
    expect(after.map((o) => [o.offer.key, o.declined])).toEqual([["autopilot_launch", true], ["launch_department", false]]);
  });
  it("hides closed, unbuyable, full or paid cases", () => {
    expect(billingLaunchOffers({ ...base, paid: true })).toEqual([]);
    expect(billingLaunchOffers({ ...base, configured: false })).toEqual([]);
    expect(billingLaunchOffers({ ...base, autopilotSpotsLeft: 0 }).map((o) => o.offer.key)).toEqual(["launch_department"]);
    expect(billingLaunchOffers({ ...base, department: { open: false, expiresAt: null } }).map((o) => o.offer.key)).toEqual(["autopilot_launch"]);
    expect(billingLaunchOffers({ ...base, buyable: (o) => o.key !== "launch_department" }).map((o) => o.offer.key)).toEqual(["autopilot_launch"]);
  });
  it("never shows the Growth Autopilot first month while it is paused (the default switch)", () => {
    expect(billingLaunchOffers({ ...base, autopilotOnSale: undefined }).map((o) => o.offer.key)).toEqual(["launch_department"]);
    expect(billingLaunchOffers({ ...base, autopilotOnSale: false, department: { open: false, expiresAt: null } })).toEqual([]);
  });
});

describe("checkout return notice", () => {
  it("says payment received only when the sync saw a paid session", () => {
    expect(checkoutReturnState("fulfilled")).toBe("paid");
    expect(checkoutReturnState("unpaid")).toBe("pending");
    expect(checkoutReturnState("skipped")).toBe("pending");
    expect(checkoutReturnState("failed")).toBe("failed");
    expect(checkoutReturnMessage("paid", false)).toMatch(/^Payment received/);
    expect(checkoutReturnMessage("paid", true)).toBe("Payment received. You're in. Ozzy is making this week's ads now.");
    for (const s of ["pending", "failed"] as const) expect(checkoutReturnMessage(s, false)).not.toMatch(/Payment received/);
  });
  it("links the weekly drop run when it exists, else the app", () => {
    const since = new Date("2026-11-29T10:00:00Z");
    expect(joinedRunHref({ id: "r1", createdAt: new Date("2026-11-29T10:05:00Z") }, since)).toBe("/ads/runs/r1");
    expect(joinedRunHref({ id: "r0", createdAt: new Date("2026-11-20T10:00:00Z") }, since)).toBe("/ads/app");
    expect(joinedRunHref(null, since)).toBe("/ads/app");
  });
});
