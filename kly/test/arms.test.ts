import { describe, expect, it } from "vitest";
import { checkArmContent, fitArms, isPinnedSegment, judgeArms, judgeArmsByAudience, pinnedReopens, leadReward, MIN_SAMPLES, pickArm, posteriorMean, seedArms, seededRng, type ArmStats } from "../src/arms";

const arm = (id: string, o: Partial<ArmStats> = {}): ArmStats => ({ id, dimension: "subject", key: id, status: "active", sends: 0, clicks: 0, positiveReplies: 0, signups: 0, paid: 0, revenueCents: 0, ...o });

describe("reward ladder", () => {
  it("paid > signup > positive reply > click > nothing", () => {
    const r = (o: Partial<Parameters<typeof leadReward>[0]>) => leadReward({ clicked: false, positive: false, signedUp: false, paid: false, revenueCents: 0, ...o });
    expect(r({ paid: true })).toBeGreaterThan(r({ signedUp: true }));
    expect(r({ signedUp: true })).toBeGreaterThan(r({ positive: true }));
    expect(r({ positive: true })).toBeGreaterThan(r({ clicked: true }));
    expect(r({ clicked: true })).toBeGreaterThan(r({}));
    expect(r({ paid: true, revenueCents: 50_000 })).toBe(1);
  });
  it("posterior mean follows the ladder for equal sends", () => {
    const m = (o: Partial<ArmStats>) => posteriorMean(arm("a", { sends: 100, ...o }));
    expect(m({ paid: 2, signups: 2 })).toBeGreaterThan(m({ signups: 2 }));
    expect(m({ signups: 2 })).toBeGreaterThan(m({ positiveReplies: 2 }));
    expect(m({ positiveReplies: 2 })).toBeGreaterThan(m({ clicks: 2 }));
  });
});

describe("Thompson selection", () => {
  it("is deterministic for a seed and favours the clearly better arm", () => {
    const arms = [arm("bad", { sends: 200, clicks: 2 }), arm("good", { sends: 200, signups: 30, clicks: 60, positiveReplies: 40 })];
    const rng = seededRng(42);
    let good = 0;
    for (let i = 0; i < 200; i++) if (pickArm(arms, rng, 0)?.id === "good") good++;
    expect(good).toBeGreaterThan(190);
    expect(pickArm(arms, seededRng(7), 0)?.id).toBe(pickArm(arms, seededRng(7), 0)?.id);
  });
  it("explores at 100% uniformly and handles no arms", () => {
    const arms = [arm("a"), arm("b"), arm("c")];
    const seen = new Set<string>();
    const rng = seededRng(1);
    for (let i = 0; i < 100; i++) seen.add(pickArm(arms, rng, 100)?.id ?? "");
    expect([...seen].sort()).toEqual(["a", "b", "c"]);
    expect(pickArm([], rng, 20)).toBeNull();
  });
});

describe("champion / retire", () => {
  it("no verdict below the minimum samples", () => {
    expect(judgeArms([arm("a", { sends: MIN_SAMPLES - 1, signups: 20 }), arm("b", { sends: 10 })])).toEqual({ champion: null, retire: [] });
  });
  it("crowns the best mature arm and retires clearly worse ones, keeping at least 2 live", () => {
    const v = judgeArms([arm("a", { sends: 300, signups: 40, clicks: 80 }), arm("b", { sends: 300 }), arm("c", { sends: 300, clicks: 1 }), arm("d", { sends: 5 })]);
    expect(v.champion).toBe("a");
    expect(v.retire.sort()).toEqual(["b", "c"]);
    const two = judgeArms([arm("a", { sends: 300, signups: 40 }), arm("b", { sends: 300 })]);
    expect(two.retire).toEqual([]);
  });
  it("does not retire an arm that is only slightly worse", () => {
    const v = judgeArms([arm("a", { sends: 60, clicks: 6 }), arm("b", { sends: 60, clicks: 5 }), arm("c", { sends: 60, clicks: 5 })]);
    expect(v.retire).toEqual([]);
  });
});

describe("seeds", () => {
  it("every seed arm passes validation", () => {
    for (const a of seedArms()) expect(checkArmContent(a.dimension, a.content), `${a.dimension}/${a.key}`).toBeNull();
  });
});

describe("the market is pinned (founder's pick)", () => {
  const seg = (id: string, niche: string, status = "retired") => ({ id, dimension: "segment", status, content: { niche, cities: ["Online, US"], audience: "online" } });
  it("never lets the stats retire the active market's segment arm", () => {
    expect(isPinnedSegment(seg("s", "online stores"))).toBe(true);
    expect(isPinnedSegment(seg("s", "coaches"))).toBe(false);
    expect(isPinnedSegment(seg("s", "roofers"))).toBe(false);
    expect(isPinnedSegment({ dimension: "body", content: { niche: "online stores" } })).toBe(false);
  });
  it("reopens a retired active-market segment arm, leaves the others alone", () => {
    expect(pinnedReopens([seg("a", "online stores"), seg("b", "coaches"), seg("c", "online stores", "active"), { id: "d", dimension: "body", status: "retired", content: { niche: "online stores" } }])).toEqual(["a"]);
  });
});

describe("audiences do not judge each other (18 Dec 2026: agency copy retired the store copy)", () => {
  const withAud = (aud: string, id: string, o: Partial<ArmStats>) => ({ ...arm(id, { dimension: "body", ...o }), content: { audience: aud } });
  // Real numbers from 18 Dec 14:17 UTC: three store arms at ~160 sends vs agency arms (53 sends / 1 click looks better than 764 sends / 15 clicks).
  const real = () => [
    withAud("online", "d17a", { sends: 164, clicks: 3 }), withAud("online", "d17b", { sends: 159, clicks: 1 }), withAud("online", "d17c", { sends: 155 }),
    withAud("agency", "roster", { sends: 53, clicks: 1 }), withAud("agency", "headline", { sends: 53, clicks: 1 }),
    withAud("agency", "pfd", { sends: 764, clicks: 15, positiveReplies: 1, signups: 1 }), withAud("agency", "pmb", { sends: 658, clicks: 15, positiveReplies: 1 }), withAud("agency", "ps", { sends: 632, clicks: 8, positiveReplies: 1 }),
  ];
  it("the global judge retired store arms because of agency arms; the per-audience judge never does", () => {
    // Premise: an overwhelming agency arm does beat the store arms when everything is judged together.
    const strong = [...real(), withAud("agency", "agency-hit", { sends: 3000, clicks: 600, signups: 300 })];
    expect(judgeArms(strong).retire.filter((id) => id.startsWith("d17")).length).toBeGreaterThan(0);
    expect(judgeArmsByAudience(strong, "body").retire.filter((id) => id.startsWith("d17"))).toEqual([]);
    expect(judgeArmsByAudience(real(), "body").retire.filter((id) => id.startsWith("d17"))).toEqual([]);
  });
  it("still retires a clearly worse arm inside its own audience, but keeps MIN_ACTIVE live", () => {
    const arms = [withAud("online", "s1", { sends: 300, clicks: 40, positiveReplies: 5 }), withAud("online", "s2", { sends: 300 }), withAud("online", "s3", { sends: 300 })];
    const v = judgeArmsByAudience(arms, "body");
    expect(v.retire.length).toBe(1);
    expect(arms.length - v.retire.length).toBeGreaterThanOrEqual(2);
  });
  it("non-copy dimensions are judged as before", () => {
    const arms = [arm("x1", { dimension: "format", sends: 100, signups: 20 }), arm("x2", { dimension: "format", sends: 100 }), arm("x3", { dimension: "format", sends: 100 })];
    expect(judgeArmsByAudience(arms, "format")).toEqual(judgeArms(arms));
  });
});

describe("fitArms never hands agency partner copy to a store or local lead", () => {
  const c = (audience?: string) => ({ content: audience ? { audience } : {} });
  it("uses the lead's own audience first", () => {
    expect(fitArms([c("online"), c("agency"), c()], "online")).toEqual([c("online")]);
  });
  it("falls back to other non-agency copy when nothing is live for the audience", () => {
    expect(fitArms([c("agency"), c()], "online")).toEqual([c()]);
  });
  it("agency leads may still use agency copy, and with only agency copy left the old behaviour holds", () => {
    expect(fitArms([c("agency"), c("online")], "agency")).toEqual([c("agency")]);
    expect(fitArms([c("agency")], "online")).toEqual([c("agency")]);
    expect(fitArms([c("agency"), c()], undefined)).toEqual([c("agency"), c()]);
  });
});

describe("an untested arm never retires a proven one", () => {
  it("keeps the real 22 Dec partner copy against ~50-send arms with 0-1 clicks", () => {
    const arms = [arm("partner-first-draft", { sends: 1326, clicks: 34, signups: 2 }), arm("partner-many-brands", { sends: 1216, clicks: 24, positiveReplies: 1 }), arm("partner-sample", { sends: 972, clicks: 13 }), arm("headline", { sends: 53, clicks: 1 }), arm("roster", { sends: 53, clicks: 1 }), arm("partner-roster", { sends: 51 })];
    expect(judgeArms(arms).retire).toEqual([]);
  });
});
