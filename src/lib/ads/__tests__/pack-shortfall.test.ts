import { describe, expect, it } from "vitest";
import { leftOutLine, packShortfall } from "../pack-shortfall";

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
