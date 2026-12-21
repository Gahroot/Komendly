import { describe, expect, it } from "vitest";
import { syncEncoreCosts } from "../src/hook";
import type { Db } from "../src/db";

function fake(runCost: bigint, counted: bigint) {
  const gift = { id: "g", extraRunId: "r", extraCostMicros: counted };
  const lead = { id: "l", giftId: "g", costMicros: 0n };
  const daily: bigint[] = [];
  const db = {
    adsGift: {
      findMany: async () => [{ ...gift }],
      updateMany: async ({ where, data }: { where: { extraCostMicros: bigint }; data: { extraCostMicros: bigint } }) => {
        if (where.extraCostMicros !== gift.extraCostMicros) return { count: 0 };
        gift.extraCostMicros = data.extraCostMicros;
        return { count: 1 };
      },
    },
    adRun: { findMany: async () => [{ id: "r", costMicros: runCost }] },
    adJob: { groupBy: async () => [{ runId: "r", _sum: { costMicros: runCost } }] },
    outboundLead: {
      findMany: async ({ where }: { where?: { giftId?: { in?: string[] } } }) => (where?.giftId?.in ? [{ id: lead.id, giftId: lead.giftId }] : []),
      update: async ({ data }: { data: { costMicros: { increment: bigint } } }) => { lead.costMicros += data.costMicros.increment; return lead; },
    },
    klyDaily: { upsert: async ({ update }: { update: { costMicros?: { increment: bigint } } }) => { daily.push(update.costMicros?.increment ?? 0n); return {}; } },
  } as unknown as Db;
  return { db, gift, lead, daily };
}

describe("syncEncoreCosts", () => {
  it("credits only the new part of the encore run's cost, once", async () => {
    const f = fake(300_000n, 100_000n);
    const now = new Date("2026-11-11T20:00:00Z");
    expect(await syncEncoreCosts(f.db, now)).toBe(1);
    expect(f.lead.costMicros).toBe(200_000n);
    expect(f.gift.extraCostMicros).toBe(300_000n);
    expect(await syncEncoreCosts(f.db, now)).toBe(0);
    expect(f.lead.costMicros).toBe(200_000n);
  });
});

import { ON_CLICK_NOTE, syncOnClickRuns } from "../src/hook";
describe("syncOnClickRuns", () => {
  it("credits the live run's cost once and points the lead at its first ad", async () => {
    const lead = { id: "L1", giftId: "G1", adId: null as string | null, costMicros: 0n, qualityNotes: ON_CLICK_NOTE };
    const gift = { id: "G1", runId: "R1", extraCostMicros: 0n };
    const made: number[] = [];
    let expiries = 0;
    const db = {
      outboundLead: {
        findMany: async () => [{ id: lead.id, giftId: lead.giftId, adId: lead.adId }],
        update: async ({ data }: { data: { costMicros: { increment: bigint } } }) => { lead.costMicros += data.costMicros.increment; return lead; },
        updateMany: async ({ data }: { data: { adId: string } }) => { if (lead.adId) return { count: 0 }; lead.adId = data.adId; return { count: 1 }; },
      },
      adsGift: {
        findMany: async () => [{ ...gift }],
        updateMany: async ({ where, data }: { where: { extraCostMicros: bigint }; data: { extraCostMicros: bigint } }) => {
          if (where.extraCostMicros !== gift.extraCostMicros) return { count: 0 };
          gift.extraCostMicros = data.extraCostMicros;
          return { count: 1 };
        },
      },
      adRun: { findMany: async () => [{ id: "R1", costMicros: 700_000n }] },
      adJob: { groupBy: async () => [{ runId: "R1", _sum: { costMicros: 650_000n } }] },
      ad: { findMany: async () => [{ id: "A1", runId: "R1" }] },
      adAsset: { updateMany: async () => { expiries++; return { count: 2 }; } },
      klyDaily: { upsert: async ({ update }: { update: { giftsMade?: { increment: number } } }) => { if (update.giftsMade) made.push(update.giftsMade.increment); return {}; } },
    } as unknown as Db;
    const now = new Date("2026-11-12T12:00:00Z");
    expect(await syncOnClickRuns(db, now)).toBe(1);
    expect(lead.costMicros).toBe(700_000n);
    expect(lead.adId).toBe("A1");
    expect(made).toEqual([1]);
    expect(expiries).toBe(1);
    expect(await syncOnClickRuns(db, now)).toBe(0);
    expect(lead.costMicros).toBe(700_000n);
  });

  it("batches gift, run, job sum, and ready-ad queries across multiple leads", async () => {
    const calls: string[] = [];
    const db = {
      outboundLead: {
        findMany: async () => (calls.push("lead.findMany"), [
          { id: "L1", giftId: "G1", adId: null },
          { id: "L2", giftId: "G2", adId: null },
          { id: "L3", giftId: "G3", adId: "A3" },
        ]),
        updateMany: async () => ({ count: 1 }),
        update: async () => ({}),
      },
      adsGift: {
        findMany: async () => (calls.push("gift.findMany"), [
          { id: "G1", runId: "R1", extraCostMicros: 0n },
          { id: "G2", runId: "R2", extraCostMicros: 100n },
          { id: "G3", runId: "R3", extraCostMicros: 200n },
        ]),
        updateMany: async () => ({ count: 1 }),
      },
      adRun: { findMany: async () => (calls.push("run.findMany"), [{ id: "R1", costMicros: 0n }, { id: "R2", costMicros: 100n }, { id: "R3", costMicros: 200n }]) },
      adJob: { groupBy: async () => (calls.push("job.groupBy"), []) },
      ad: { findMany: async ({ where }: { where: { runId: { in: string[] } } }) => (calls.push(`ad.findMany:${where.runId.in.join(",")}`), [{ id: "A1", runId: "R1" }, { id: "A2", runId: "R2" }]) },
      adAsset: { updateMany: async () => ({ count: 1 }) },
      klyDaily: { upsert: async () => ({}) },
    } as unknown as Db;
    await syncOnClickRuns(db, new Date("2026-11-12T12:00:00Z"));
    expect(calls).toEqual(["lead.findMany", "gift.findMany", "run.findMany", "job.groupBy", "ad.findMany:R1,R2"]);
  });
});
