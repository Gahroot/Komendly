import { describe, expect, it } from "vitest";
import { daysLeftInMonth, defaultLimitMinor, limitLine, limitStatus, monthKey, paceLine, parseLimitProps, suggestedMonthlyLimitMajor, validateLimitMajor } from "../limit";

describe("parseLimitProps", () => {
  it("reads a good event and defaults restart to on", () => {
    expect(parseLimitProps({ monthlyLimitMinor: 15000, currency: "USD" })).toEqual({ monthlyLimitMinor: 15000, currency: "USD", restartNextMonth: true });
    expect(parseLimitProps({ monthlyLimitMinor: 15000, restartNextMonth: false })?.restartNextMonth).toBe(false);
  });
  it("rejects anything that is not a positive number", () => {
    for (const p of [null, {}, { monthlyLimitMinor: 0 }, { monthlyLimitMinor: -5 }, { monthlyLimitMinor: "150" }, { monthlyLimitMinor: NaN }]) expect(parseLimitProps(p)).toBeNull();
  });
  it("falls back to USD for a bad currency code", () => expect(parseLimitProps({ monthlyLimitMinor: 100, currency: "dollars" })?.currency).toBe("USD"));
});

describe("validateLimitMajor", () => {
  it("accepts whole numbers in range and converts to minor units", () => {
    expect(validateLimitMajor("150", "USD")).toEqual({ ok: true, minor: 15000 });
    expect(validateLimitMajor(10, "USD")).toEqual({ ok: true, minor: 1000 });
    expect(validateLimitMajor(5000, "JPY")).toEqual({ ok: true, minor: 5000 });
  });
  it("explains what is wrong in plain words", () => {
    for (const v of ["", "abc", 0, -3, null, undefined]) expect(validateLimitMajor(v, "USD")).toMatchObject({ ok: false });
    expect(validateLimitMajor(9, "USD")).toMatchObject({ ok: false, error: expect.stringContaining("smallest") });
    expect(validateLimitMajor(10_001, "USD")).toMatchObject({ ok: false, error: expect.stringContaining("biggest") });
    expect(validateLimitMajor(150.5, "USD")).toMatchObject({ ok: false, error: expect.stringContaining("whole number") });
  });
});

describe("suggested and default limits", () => {
  it("is the daily budgets over 30 days, rounded up, inside the allowed range", () => {
    expect(suggestedMonthlyLimitMajor(15, 2)).toBe(900);
    expect(suggestedMonthlyLimitMajor(5, 1)).toBe(150);
    expect(suggestedMonthlyLimitMajor(0.1, 1)).toBe(10);
    expect(suggestedMonthlyLimitMajor(1000, 5)).toBe(10_000);
  });
  it("converts a minor-unit daily budget for the API path", () => expect(defaultLimitMinor(500, 2, "USD")).toBe(30000));
});

describe("limitStatus + limitLine", () => {
  it("levels: ok under 80%, near from 80%, reached at 100%", () => {
    expect(limitStatus(10000, 7999)).toMatchObject({ level: "ok", pct: 80 });
    expect(limitStatus(10000, 8000)).toMatchObject({ level: "near", remainingMinor: 2000 });
    expect(limitStatus(10000, 10000)).toMatchObject({ level: "reached", pct: 100, remainingMinor: 0 });
    expect(limitStatus(10000, 12000)).toMatchObject({ level: "reached", pct: 100, remainingMinor: 0 });
  });
  it("never divides by zero", () => expect(limitStatus(0, 0).level).toBe("ok"));
  it("says what is left, and that ads stop, in plain words", () => {
    const i = { limitMinor: 15000, currency: "USD", monthLabel: "December" };
    expect(limitLine({ ...i, spentMinor: 6200 })).toBe("$88 left of your $150 limit for December.");
    expect(limitLine({ ...i, spentMinor: 13000 })).toContain("Your ads stop when it runs out");
    expect(limitLine({ ...i, spentMinor: 15000 })).toContain("Your ads are stopped");
  });
});

describe("monthKey", () => {
  it("is YYYY-MM", () => expect(monthKey(new Date("2026-12-05T10:00:00Z"))).toBe("2026-12"));
});

describe("daysLeftInMonth + paceLine", () => {
  it("counts today, in UTC", () => {
    expect(daysLeftInMonth(new Date("2026-12-10T12:00:00Z"))).toBe(22);
    expect(daysLeftInMonth(new Date("2026-12-31T23:00:00Z"))).toBe(1);
    expect(daysLeftInMonth(new Date("2027-02-01T00:00:00Z"))).toBe(28);
  });
  it("is plain arithmetic on what is left, in whole dollars", () => {
    expect(paceLine(8800, 14, "USD")).toBe("That's about $6 a day for the 14 days left.");
    expect(paceLine(500, 1, "USD")).toBe("That's about $5 a day for the last day.");
  });
  it("says nothing when there is nothing useful to say", () => {
    expect(paceLine(0, 10, "USD")).toBeNull();
    expect(paceLine(-100, 10, "USD")).toBeNull();
    expect(paceLine(5000, 0, "USD")).toBeNull();
    expect(paceLine(40, 30, "USD")).toBeNull();
  });
});
