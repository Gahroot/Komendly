import { describe, expect, it } from "vitest";
import { changePreview, emptyPreview, previewCommandSchema, type PreviewCommand } from "../preview";

const context = { workspaceId: "test-shop", now: 10000, signupAt: 1000 };
const command = { action: "approve", revision: "0", url: "example.com/products/refill#reviews", offer: "Refill", message: "Time for a refill?", kind: "conversion", delayHours: "24" };
const approved = changePreview(emptyPreview, previewCommandSchema.parse(command), context).state;
const apply = (command: Omit<PreviewCommand, "revision"> | { action: "test"; scenario: "eligible" | "empty" | "opt_out" | "paid" }, now = 11000) => changePreview(approved, { ...command, revision: approved.revision } as PreviewCommand, { ...context, now });

describe("owner preview", () => {
  it("requires approval and uses the saved destination for the offer", () => {
    expect(approved.rule).toMatchObject({ url: "https://example.com/products/refill", offer: "Refill", version: 1 });
    expect(changePreview(emptyPreview, { action: "test", revision: 0, scenario: "empty" }, context).error).toMatch(/Approve/);
    for (const url of ["javascript:alert(1)", "https://user:pass@example.com", "file:///etc/passwd", "localhost"]) {
      expect(previewCommandSchema.safeParse({ ...command, url }).success).toBe(false);
    }
  });

  it("records test-only evidence for the empty queue and eligible scenario", () => {
    expect(apply({ action: "test", scenario: "empty" }).state.history[0]).toMatchObject({ outcome: "listening", elapsedMs: 10000, dueAt: null });
    expect(apply({ action: "test", scenario: "eligible" }).state.history[0]).toMatchObject({ outcome: "would_send", dueAt: 11_000 + 86_400_000 });
  });

  it("shows why queued follow-up would stop after payment or opt-out", () => {
    expect(apply({ action: "test", scenario: "paid" }).state.history[0].outcome).toBe("paid");
    expect(apply({ action: "test", scenario: "opt_out" }).state.history[0].outcome).toBe("opted_out");
  });

  it("honors pause, rejects stale forms, and records a scenario once for an approved rule", () => {
    const paused = apply({ action: "pause" }).state;
    const test = { action: "test", scenario: "empty" } as const;
    expect(changePreview(paused, { ...test, revision: approved.revision }, context).error).toMatch(/another tab/);
    expect(changePreview(paused, { ...test, revision: paused.revision }, context).error).toMatch(/Resume/);
    const resumed = changePreview(paused, { action: "resume", revision: paused.revision }, context).state;
    const tested = changePreview(resumed, { ...test, revision: resumed.revision }, context).state;
    expect(changePreview(tested, { ...test, revision: tested.revision }, context)).toMatchObject({ state: tested, notice: expect.stringMatching(/already/)});
  });
});

it("stops the Shopify fixture on confirmed payment, holds without evidence, and never treats it as a sale", () => {
  const payment = { action: "test", scenario: "shopify_payment", revision: approved.revision } as const;
  const testContext = { ...context, now: 11_000 };
  expect(changePreview(approved, payment, testContext).state.history[0]).toMatchObject({ outcome: "payment_unverified", elapsedMs: null });
  const confirmed = changePreview(approved, payment, { ...testContext, pilotPayment: "paid_test_count_confirmed" });
  expect(confirmed.state.history[0]).toMatchObject({ scenario: "shopify_payment", outcome: "paid", paymentEvidence: "shopify_test_order_count" });
  const replay = changePreview(confirmed.state, { ...payment, revision: confirmed.state.revision }, testContext);
  expect(replay.state.history).toHaveLength(1);
});
