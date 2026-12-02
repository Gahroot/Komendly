import { describe, expect, it } from "vitest";
import { leftOutLine, makeMoreLabel, packLevels, packShortfall, shortPackLine } from "../pack-shortfall";

describe("packShortfall", () => {
  it("counts promised ads that are neither ready nor in progress", () => {
    expect(packShortfall({ total: 10, ready: 6, inProgress: 0 })).toBe(4);
    expect(packShortfall({ total: 10, ready: 6, inProgress: 1 })).toBe(3);
    expect(packShortfall({ total: 10, ready: 12, inProgress: 0 })).toBe(0);
  });
  it("says it plainly", () => {
    expect(leftOutLine(4)).toBe("4 ads didn't pass our quality check, so we left them out.");
    expect(leftOutLine(1)).toBe("1 ad didn't pass our quality check, so we left it out.");
  });
});

describe("short pack ('3 ads didn't come out')", () => {
  it("says the count and offers 'Make N more', with no credit maths", () => {
    expect(shortPackLine(3)).toBe("3 ads didn't come out.");
    expect(shortPackLine(1)).toBe("1 ad didn't come out.");
    expect(makeMoreLabel(3)).toBe("Make 3 more");
    expect(`${shortPackLine(3)} ${makeMoreLabel(3)}`).not.toMatch(/credit/i);
  });
  it("makes the extra ads with the levels the pack already used", () => {
    expect(packLevels([{ awareness: "unaware" }, { awareness: "product_aware" }, { awareness: "unaware" }], ["problem_aware"])).toEqual(["unaware", "product_aware"]);
    expect(packLevels([], ["problem_aware", "solution_aware"])).toEqual(["problem_aware", "solution_aware"]);
  });
});
