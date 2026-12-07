import { describe, expect, it } from "vitest";
import { ACTIVATION_TARGET_MS, measureActivation } from "../activation";

const signup = { workspaceId: "workspace", ruleVersion: "v1", signupStartedAt: 100, activatedAt: 1000 };
const evidence = { workspaceId: "workspace", ruleVersion: "v1", evidenceId: "fixture-1", observedAt: ACTIVATION_TARGET_MS + 100 };

describe("verified activation metrics", () => {
  it("counts a labeled empty-queue test for setup, never as a handled buyer action", () => {
    expect(measureActivation(signup, { ...evidence, mode: "test", status: "simulated" }, 200)).toEqual({
      verifiedAt: evidence.observedAt, elapsedMs: ACTIVATION_TARGET_MS, activeOwnerMs: 200, withinTarget: true, evidenceId: "fixture-1", mode: "test", firstHandledAt: null,
    });
  });

  it("counts a queued live opportunity for setup, but does not call it handled until acceptance", () => {
    expect(measureActivation(signup, { ...evidence, mode: "live", status: "queued", scheduledFor: evidence.observedAt + 100 }, 200)).toMatchObject({ withinTarget: true, firstHandledAt: null, mode: "live" });
    expect(measureActivation(signup, { ...evidence, mode: "live", status: "accepted", observedAt: evidence.observedAt + 1 }, 200)).toMatchObject({ withinTarget: false, firstHandledAt: evidence.observedAt + 1 });
  });

  it("rejects evidence from a different workspace/rule or impossible timing", () => {
    const simulated = { ...evidence, mode: "test", status: "simulated" } as const;
    expect(measureActivation(signup, { ...simulated, workspaceId: "another" }, 200)).toBeNull();
    expect(measureActivation(signup, { ...simulated, ruleVersion: "v0" }, 200)).toBeNull();
    expect(measureActivation(signup, { ...simulated, observedAt: signup.activatedAt - 1 }, 200)).toBeNull();
    expect(measureActivation(signup, simulated, ACTIVATION_TARGET_MS + 1)).toBeNull();
  });
});
