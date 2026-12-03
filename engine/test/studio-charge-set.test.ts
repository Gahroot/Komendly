import { describe, expect, it } from "vitest";
import { planTurnCharge, type ChargeWorkspace, type PriorRender } from "../src/studio/charge";
import { studioDeliveredTurns } from "../../src/lib/studio/contracts";

const ws = (over: Partial<ChargeWorkspace> = {}): ChargeWorkspace => ({ adsPlan: "growth", subscriptionStatus: "active", suspendedAt: null, creditBalance: 50, studioFreeVideos: 0, ...over });
const row = (messageId: string | null, over: Partial<PriorRender> = {}): PriorRender => ({ messageId, watermarked: false, free: false, kind: "new", ...over });

describe("studioDeliveredTurns", () => {
  it("counts a turn's set once, message-less renders one each, and can leave out the current turn", () => {
    expect(studioDeliveredTurns([])).toBe(0);
    expect(studioDeliveredTurns([row("m1"), row("m1"), row("m1"), row("m1")])).toBe(1);
    expect(studioDeliveredTurns([row("m1"), row("m1"), row("m2"), row(null), row(null)])).toBe(4);
    expect(studioDeliveredTurns([row("m1"), row("m2"), row("m2")], "m2")).toBe(1);
  });
});

describe("planTurnCharge: one turn's set is one video charge", () => {
  it("prices the first video of a new session as a new video, the other three of the set free", () => {
    const first = planTurnCharge(ws(), { prior: [], messageId: "m1", seconds: 28, sessionFree: false });
    expect(first).toMatchObject({ kind: "new", deducted: 5, extra: false, watermark: false });
    const prior = [row("m1", { kind: "new" })];
    for (let i = 0; i < 3; i++) {
      const extra = planTurnCharge(ws(), { prior, messageId: "m1", seconds: 28, sessionFree: false });
      expect(extra).toMatchObject({ kind: "new", credits: 0, deducted: 0, useFreeVideo: false, extra: true, watermark: false, insufficient: false });
      prior.push(row("m1"));
    }
  });

  it("a free first video makes the whole set free, spending the free video once", () => {
    const free = ws({ adsPlan: "trial", subscriptionStatus: "none", creditBalance: 0, studioFreeVideos: 1 });
    expect(planTurnCharge(free, { prior: [], messageId: "m1", seconds: 20, sessionFree: false })).toMatchObject({ useFreeVideo: true, free: true, deducted: 0, extra: false });
    expect(planTurnCharge(free, { prior: [row("m1", { free: true })], messageId: "m1", seconds: 20, sessionFree: true })).toMatchObject({ useFreeVideo: false, free: true, deducted: 0, extra: true });
  });

  it("extras follow the first video's watermark (short balance)", () => {
    expect(planTurnCharge(ws({ creditBalance: 0 }), { prior: [row("m1", { watermarked: true })], messageId: "m1", seconds: 20, sessionFree: false })).toMatchObject({ watermark: true, deducted: 0, extra: true });
  });

  it("the next turn after a 4-video set is the first revision, not the fifth", () => {
    const prior = [row("m1"), row("m1"), row("m1"), row("m1")];
    expect(planTurnCharge(ws(), { prior, messageId: "m2", seconds: 20, sessionFree: false })).toMatchObject({ kind: "revision", deducted: 0, extra: false });
    // Three included revisions, then 1 credit, counted in turns.
    const later = [...prior, row("m2", { kind: "revision" }), row("m3", { kind: "revision" }), row("m3", { kind: "revision" }), row("m4", { kind: "revision" })];
    expect(planTurnCharge(ws(), { prior: later, messageId: "m5", seconds: 20, sessionFree: false })).toMatchObject({ kind: "revision", deducted: 1 });
  });

  it("the set is priced on its longest video", () => {
    expect(planTurnCharge(ws(), { prior: [], messageId: "m1", seconds: 45, sessionFree: false })).toMatchObject({ deducted: 8 });
  });
});
