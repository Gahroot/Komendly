import { describe, expect, it, vi } from "vitest";
import { dispatchFollowUp, type DispatchDependencies, type DispatchQueue, type DispatchResult } from "../dispatch";
import { planAction, type DeliveryObservation, type DispatchSnapshot } from "../policy";

const action = planAction(
  { workspaceId: "shop", offerId: "refill", kind: "conversion", version: "v1", approvedAt: 10, delayMs: 5 },
  { workspaceId: "shop", offerId: "refill", kind: "conversion", source: "shopify", sourceRecordId: "checkout", occurredAt: 12 },
  12,
)!;
const liveState: DispatchSnapshot = { workspaceId: "shop", actionKey: action.key, ruleVersion: "v1", workflow: "active", connection: "connected", subscription: "active", consent: "permitted", record: "eligible", existingFlow: "not_sent" };

function fixture() {
  let state: "queued" | "claimed" | "dispatching" | "terminal" = "queued";
  let attempt = 0;
  let dueAt = action.dueAt;
  let now = dueAt;
  let canBegin = true;
  let failFinish = false;
  const queue: DispatchQueue = {
    async claimDue(key, at) {
      if (key !== action.key || state !== "queued" || dueAt > at) return null;
      state = "claimed";
      return { claimId: String(attempt), action };
    },
    async beginAttempt() {
      if (!canBegin || state !== "claimed") return null;
      state = "dispatching";
      return { attempt: ++attempt };
    },
    async finish(_claim, result) {
      if (failFinish) throw new Error("lost database connection");
      state = result.status === "queued" ? "queued" : "terminal";
      if (result.status === "queued") dueAt = result.dueAt;
    },
  };
  const getFreshState = vi.fn<DispatchDependencies["getFreshState"]>().mockResolvedValue(liveState);
  const send = vi.fn<DispatchDependencies["send"]>().mockResolvedValue({ status: "accepted", providerReceiptId: "receipt-1" });
  const deps = { queue, now: () => now, getFreshState, send };
  return { deps, getFreshState, send,
    run: (): Promise<DispatchResult> => dispatchFollowUp(action.key, deps),
    setTime: (at: number) => { now = at; },
    preventAttempt: () => { canBegin = false; },
    failFinish: () => { failFinish = true; },
  };
}

describe("follow-up dispatch orchestration", () => {
  it("two ticks sharing the queue cannot submit the same action twice", async () => {
    const f = fixture();
    const results = await Promise.all([f.run(), f.run()]);
    expect(results.map(({ status }) => status)).toEqual(["accepted", "not_claimed"]);
    expect(f.send).toHaveBeenCalledExactlyOnceWith(action, action.key);
    expect(await f.run()).toEqual({ status: "not_claimed" });
  });

  it("does not send if payment appears while queued or if the claim loses its dispatch guard", async () => {
    const paid = fixture();
    paid.getFreshState.mockResolvedValue({ ...liveState, record: "paid" });
    expect(await paid.run()).toEqual({ status: "stopped", reason: "paid" });
    expect(paid.send).not.toHaveBeenCalled();
    const paused = fixture();
    paused.preventAttempt();
    expect(await paused.run()).toEqual({ status: "not_claimed" });
    expect(paused.send).not.toHaveBeenCalled();
  });

  it("fails closed when current state cannot be fetched", async () => {
    const f = fixture();
    f.getFreshState.mockRejectedValue(new Error("shop connection failed"));
    expect(await f.run()).toEqual({ status: "review", reason: "state_unknown" });
    expect(f.send).not.toHaveBeenCalled();
  });

  it("does not retry when send threw or result persistence failed after acceptance", async () => {
    const first = fixture();
    first.send.mockRejectedValue(new Error("provider timed out"));
    expect(await first.run()).toEqual({ status: "review", reason: "delivery_uncertain" });
    expect(await first.run()).toEqual({ status: "not_claimed" });
    const second = fixture();
    second.failFinish();
    await expect(second.run()).rejects.toThrow(/database/);
    expect(await dispatchFollowUp(action.key, { ...second.deps })).toEqual({ status: "not_claimed" });
    expect(second.send).toHaveBeenCalledTimes(1);
  });

  it("only retries known non-sends, using the same key, and bounds attempts", async () => {
    const f = fixture();
    f.send.mockImplementation(async (): Promise<DeliveryObservation> => ({ status: "definitely_not_sent", retryAt: f.deps.now() + 1 }));
    expect(await f.run()).toEqual({ status: "queued", dueAt: 18 });
    expect(await f.run()).toEqual({ status: "not_claimed" });
    f.setTime(18);
    expect(await f.run()).toEqual({ status: "queued", dueAt: 19 });
    f.setTime(19);
    expect(await f.run()).toEqual({ status: "review", reason: "retry_exhausted" });
    expect(f.send.mock.calls.map(([, key]) => key)).toEqual([action.key, action.key, action.key]);
  });
});
