import { describe, expect, it } from "vitest";
import { landingArmFor, maskEmail } from "../../src/lib/kly/landing-experiment";
import { checkArmContent, landingArmId, seedArms } from "../src/arms";

describe("gift-page landing experiment", () => {
  it("assigns each lead a stable arm, about 50/50", () => {
    const ids = Array.from({ length: 4000 }, (_, i) => `cmx${i.toString(36)}lead${(i * 7919).toString(36)}`);
    const oneTap = ids.filter((id) => landingArmFor(id) === "one-tap").length;
    expect(oneTap / ids.length).toBeGreaterThan(0.47);
    expect(oneTap / ids.length).toBeLessThan(0.53);
    for (const id of ids.slice(0, 50)) expect(landingArmFor(id)).toBe(landingArmFor(id));
  });

  it("seeds both arms with valid content (so ensureSeeds never retires them as stale)", () => {
    const seeds = seedArms().filter((a) => a.dimension === "landing");
    expect(seeds.map((s) => s.key).sort()).toEqual(["control", "one-tap"]);
    for (const s of seeds) expect(checkArmContent(s.dimension, s.content)).toBeNull();
    expect(checkArmContent("landing", { variant: "x" })).not.toBeNull();
  });

  it("keeps a stamped arm, else picks by lead id; none when stopped", () => {
    const arms = [{ id: "A", dimension: "landing", key: "control", status: "active" }, { id: "B", dimension: "landing", key: "one-tap", status: "active" }];
    expect(landingArmId("whatever", ["B"], arms)).toBe("B");
    const id = "lead-1";
    expect(landingArmId(id, [], arms)).toBe(landingArmFor(id) === "control" ? "A" : "B");
    expect(landingArmId(id, [], arms.map((a) => ({ ...a, status: "retired" })))).toBeNull();
  });

  it("masks the email on the button", () => {
    expect(maskEmail("Jane@Acme.com")).toBe("j***@acme.com");
    expect(maskEmail("bad")).toBe("your email");
  });
});
