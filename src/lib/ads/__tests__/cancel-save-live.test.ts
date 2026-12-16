// Verifies loadLiveSubscription + cancelSaveOffer integration so annual and already-ending subscriptions never get the 409 Starter downgrade modal.
import { describe, expect, it } from "vitest";
import { cancelSaveOffer } from "../cancel-save";
import { loadLiveSubscription } from "../billing-view-server";

function fakeStripe(sub: Record<string, unknown>) {
  return { subscriptions: { retrieve: async () => sub } } as never;
}

describe("Cancel-Save live Stripe interval gating", () => {
  const ws = { adsPlan: "ad_department", subscriptionStatus: "active", stripeSubscriptionId: "sub_live" };

  it("hides Cancel-Save for annual Ad Department / Agency subscribers instead of serving a 409 downgrade", async () => {
    const live = await loadLiveSubscription(
      "sub_live",
      fakeStripe({
        cancel_at_period_end: false,
        cancel_at: null,
        items: { data: [{ current_period_end: 1_800_000_000, price: { recurring: { interval: "year" } } }] },
      }),
    );
    expect(live?.interval).toBe("year");
    const saveOffer = cancelSaveOffer(ws, live?.cancelAtPeriodEnd ? null : (live?.interval ?? "month"));
    expect(saveOffer).toBeNull();
  });

  it("shows Cancel-Save for active monthly Ad Department / Agency subscribers", async () => {
    const live = await loadLiveSubscription(
      "sub_live",
      fakeStripe({
        cancel_at_period_end: false,
        cancel_at: null,
        items: { data: [{ current_period_end: 1_800_000_000, price: { recurring: { interval: "month" } } }] },
      }),
    );
    expect(live?.interval).toBe("month");
    const saveOffer = cancelSaveOffer(ws, live?.cancelAtPeriodEnd ? null : (live?.interval ?? "month"));
    expect(saveOffer).toMatchObject({ to: "starter", toPriceCents: 4900 });
  });

  it("hides Cancel-Save when cancel_at_period_end is already true", async () => {
    const live = await loadLiveSubscription(
      "sub_live",
      fakeStripe({
        cancel_at_period_end: true,
        cancel_at: null,
        items: { data: [{ current_period_end: 1_800_000_000, price: { recurring: { interval: "month" } } }] },
      }),
    );
    expect(live?.cancelAtPeriodEnd).toBe(true);
    const saveOffer = cancelSaveOffer(ws, live?.cancelAtPeriodEnd ? null : (live?.interval ?? "month"));
    expect(saveOffer).toBeNull();
  });
});
