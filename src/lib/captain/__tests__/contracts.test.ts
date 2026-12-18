import { describe, expect, it } from "vitest";
import { CAPTAIN_TOOLS, CAPTAIN_TOOL_NAMES, TOOL_LABELS, captainAttachment, captainBlockSchema, captainStepOutputSchema, foldMemory, hardDailyPlan, proposalStatus } from "../contracts";
import { z } from "zod";

describe("hardDailyPlan", () => {
  it("keeps the documented worst day under a $10 maximum", () => {
    const p = hardDailyPlan(1000, 7);
    expect(p).toMatchObject({ ok: true, dailyBudgetMinor: 571, campaignSpendCapMinor: 7000 });
    expect(p.worstCaseDayMinor).toBeLessThanOrEqual(1000);
  });
  it("refuses maximums Meta cannot honour and bad day counts", () => {
    expect(hardDailyPlan(150, 3).ok).toBe(false);
    expect(hardDailyPlan(1000, 0).ok).toBe(false);
    expect(hardDailyPlan(1000.5, 3).ok).toBe(false);
  });
});

describe("contracts", () => {
  it("labels every tool and exposes a strict JSON schema for the step", () => {
    for (const n of CAPTAIN_TOOL_NAMES) expect(TOOL_LABELS[n]).toBeTruthy();
    expect(() => z.toJSONSchema(captainStepOutputSchema)).not.toThrow();
    expect(CAPTAIN_TOOLS.meta_performance.parse({ range: { preset: "last_90d" }, level: "ad" }).goal).toBe("all");
  });
  it("folds memory newest-first with tombstones", () => {
    const at = "2026-12-17T00:00:00Z";
    const rows = [
      { props: { key: "exclude:mowing", value: "", kind: "exclude", source: "owner", sessionId: null, deleted: true, at } },
      { props: { key: "offer:patio", value: "Patios from $8k", kind: "offer", source: "owner", sessionId: null, at } },
      { props: { key: "exclude:mowing", value: "No mowing", kind: "exclude", source: "owner", sessionId: null, at } },
      { props: { key: "offer:patio", value: "old", kind: "offer", source: "site", sessionId: null, at } },
    ];
    expect(foldMemory(rows).map((f) => f.value)).toEqual(["Patios from $8k"]);
  });
  it("derives proposal status from decisions and expiry", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    expect(proposalStatus({ expiresAt: "2026-12-18T00:00:00Z" }, [], now)).toBe("pending");
    expect(proposalStatus({ expiresAt: "2026-12-17T00:00:00Z" }, [], now)).toBe("expired");
    expect(proposalStatus({ expiresAt: "2026-12-17T00:00:00Z" }, [{ status: "executed" }], now)).toBe("executed");
  });
  it("finds the captain attachment and validates blocks", () => {
    const captain = { v: 1, steps: [{ id: "s1", label: "Reading", status: "done" }], blocks: [{ kind: "notice", id: "n1", tone: "info", text: "Hi" }], suggestions: [] };
    expect(captainAttachment([{ renderId: "r" }, { captain }])?.blocks).toHaveLength(1);
    expect(captainAttachment([{ renderId: "r" }])).toBeNull();
    expect(captainBlockSchema.safeParse({ kind: "metrics", id: "m", title: "t", source: "meta", items: [] }).success).toBe(false);
  });
});
