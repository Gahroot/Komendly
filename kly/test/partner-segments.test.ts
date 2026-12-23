import { describe, expect, it, vi } from "vitest";
import { checkArmContent } from "../src/arms";
import { PARTNER_ARM_KEYS, PARTNER_COPY, partnerCopyErrors, partnerSeedArms, syncPartnerArms } from "../src/partner-segments";
import { audienceOf, nicheDef, NICHES } from "../src/targets";

describe("partner segments", () => {
  it("copy passes the shared rules and has three first-touch variants", () => {
    expect(partnerCopyErrors()).toEqual([]);
    expect(PARTNER_COPY.filter((c) => c.dimension === "body")).toHaveLength(3);
  });
  it("seed arms validate and are agency audience", () => {
    for (const a of partnerSeedArms()) expect(checkArmContent(a.dimension, a.content), a.key).toBeNull();
    expect(audienceOf("seo agencies")).toBe("agency");
    expect(nicheDef("media buyers")?.osm.length).toBeGreaterThan(0);
  });
  it("stays out of the default catalog", () => {
    expect(NICHES.some((n) => PARTNER_ARM_KEYS.has(`segment:${n.niche}`))).toBe(false);
  });
});

describe("syncPartnerArms", () => {
  const [one, two] = PARTNER_COPY.filter((c) => c.dimension === "body");
  const run = async (flagRetired: string[] | null) => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const create = vi.fn(async () => ({}));
    const db = { adsFeatureFlag: { findUnique: async () => ({ enabled: true }) }, klyArm: { updateMany }, klyDecision: { create, findFirst: async () => (flagRetired ? { data: { ids: flagRetired } } : null) } };
    const arms = [{ id: "a", dimension: "body", key: one!.key, status: "retired" }, { id: "b", dimension: "body", key: two!.key, status: "retired" }];
    expect(await syncPartnerArms(db as never, arms)).toBe(true);
    return { updateMany, create, arms };
  };
  it("flag on: arms retired on their results stay retired, and nothing is logged", async () => {
    const r = await run(null);
    expect(r.updateMany).not.toHaveBeenCalled();
    expect(r.create).not.toHaveBeenCalled();
  });
  it("flag on: revives only the arms the flag itself retired", async () => {
    const r = await run(["a"]);
    expect(r.arms.map((a) => a.status)).toEqual(["active", "retired"]);
  });
  it("flag on: does not re-revive an arm retired on stats after a flag-on reactivation, and memoizes unchanged state", async () => {
    const offAt = new Date("2026-12-10T00:00:00Z");
    const onAt = new Date("2026-12-11T00:00:00Z");
    const statsRetireAt = new Date("2026-12-12T00:00:00Z");
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const create = vi.fn(async () => ({}));
    const findFirst = vi.fn(async ({ where }: { where: { kind: string } }) =>
      where.kind === "arm_retire" ? { data: { ids: ["a"] }, createdAt: offAt } : { createdAt: onAt },
    );
    const db = { adsFeatureFlag: { findUnique: async () => ({ enabled: true }) }, klyArm: { updateMany }, klyDecision: { create, findFirst } };
    const arms = [{ id: "a", dimension: "body", key: one!.key, status: "retired", retiredAt: statsRetireAt }];
    expect(await syncPartnerArms(db as never, arms)).toBe(true);
    expect(updateMany).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(arms[0]!.status).toBe("retired");
    const callsAfterFirst = findFirst.mock.calls.length;
    expect(await syncPartnerArms(db as never, arms)).toBe(true);
    expect(findFirst).toHaveBeenCalledTimes(callsAfterFirst);
  });
});
