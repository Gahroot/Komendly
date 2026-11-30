import { describe, expect, it } from "vitest";
import { weeklyPctFromUsage, weeklyUsageFromBody } from "../src/ai";
import { BUFFER_DAYS, giftAllowance, giftHeadroom, giftPlan, MAX_GIFTS_PER_TICK, newLoopState, SURPLUS_BUFFER_DAYS, SURPLUS_GIFTS_PER_TICK, surplusConfig, surplusMode } from "../src/loop";
import { statusOf } from "../src/main";

const NOW = new Date("2026-11-29T12:00:00Z");
const H = 3_600_000;
const body = {
  rate_limit: {
    primary_window: { used_percent: 12, limit_window_seconds: 18_000, reset_at: 1 },
    secondary_window: { used_percent: 41, limit_window_seconds: 604_800, reset_at: Math.floor(NOW.getTime() / 1000) + 3_600, reset_after_seconds: 99 },
  },
};

describe("weekly usage parser", () => {
  it("returns the weekly pct and reset_at", () => {
    expect(weeklyUsageFromBody(body)).toEqual({ pct: 41, resetAt: new Date(NOW.getTime() + H) });
    expect(weeklyPctFromUsage(body)).toBe(41);
  });
  it("falls back to reset_after_seconds, then unknown", () => {
    const w = { used_percent: 5, limit_window_seconds: 604_800, reset_after_seconds: 7_200 };
    expect(weeklyUsageFromBody({ rate_limit: { primary_window: w } }, NOW.getTime()).resetAt).toEqual(new Date(NOW.getTime() + 2 * H));
    expect(weeklyUsageFromBody({ rate_limit: { primary_window: { used_percent: 5, limit_window_seconds: 604_800 } } })).toEqual({ pct: 5, resetAt: null });
    expect(weeklyUsageFromBody(null)).toEqual({ pct: null, resetAt: null });
    expect(weeklyPctFromUsage({})).toBeNull();
  });
});

describe("surplusMode", () => {
  const at = (h: number) => new Date(NOW.getTime() + h * H);
  it("is on inside the window before the reset with usage below the limit", () => {
    expect(surplusMode({ pct: 30, resetAt: at(10), now: NOW })).toBe(true);
    expect(surplusMode({ pct: 30, resetAt: at(24), now: NOW })).toBe(true);
  });
  it("is off when the reset or usage is unknown", () => {
    expect(surplusMode({ pct: 30, resetAt: null, now: NOW })).toBe(false);
    expect(surplusMode({ pct: null, resetAt: at(10), now: NOW })).toBe(false);
  });
  it("is off outside the window (too early or already reset)", () => {
    expect(surplusMode({ pct: 30, resetAt: at(25), now: NOW })).toBe(false);
    expect(surplusMode({ pct: 30, resetAt: at(0), now: NOW })).toBe(false);
    expect(surplusMode({ pct: 30, resetAt: at(-1), now: NOW })).toBe(false);
    expect(surplusMode({ pct: 30, resetAt: at(30), now: NOW, windowHours: 36 })).toBe(true);
  });
  it("is off at or above the usage limit", () => {
    expect(surplusMode({ pct: 60, resetAt: at(10), now: NOW })).toBe(false);
    expect(surplusMode({ pct: 75, resetAt: at(10), now: NOW })).toBe(false);
    expect(surplusMode({ pct: 59.9, resetAt: at(10), now: NOW })).toBe(true);
    expect(surplusMode({ pct: 70, resetAt: at(10), now: NOW, maxPct: 80 })).toBe(true);
  });
  it("reads env overrides; KLY_SURPLUS=0 disables", () => {
    expect(surplusConfig({})).toEqual({ enabled: true, windowHours: 24, maxPct: 60, giftCap: 300 });
    expect(surplusConfig({ KLY_SURPLUS: "0" }).enabled).toBe(false);
    expect(surplusConfig({ KLY_SURPLUS_WINDOW_HOURS: "12", KLY_SURPLUS_MAX_PCT: "50", KLY_SURPLUS_GIFT_CAP: "150" })).toEqual({ enabled: true, windowHours: 12, maxPct: 50, giftCap: 150 });
    expect(surplusConfig({ KLY_SURPLUS_WINDOW_HOURS: "abc", KLY_SURPLUS_MAX_PCT: "-1", KLY_SURPLUS_GIFT_CAP: "" })).toEqual({ enabled: true, windowHours: 24, maxPct: 60, giftCap: 300 });
  });
});

describe("gift plan (headroom + allowance)", () => {
  const gate = { giftsToday: 0, overBudget: false, codexPct: 30, maxCodexWeeklyPct: 85 };
  it("normal mode keeps BUFFER_DAYS, dailyGiftCap and the per-tick limit", () => {
    const p = giftPlan(false, 40, {});
    expect(p).toEqual({ bufferDays: BUFFER_DAYS, dailyCap: 40, perTick: MAX_GIFTS_PER_TICK });
    expect(giftHeadroom(true, 100, 50, p.bufferDays)).toBe(150);
    expect(giftAllowance({ ...gate, dailyGiftCap: p.dailyCap, giftsToday: 40 }, p.perTick).allowed).toBe(0);
  });
  it("surplus mode uses a 7-day buffer and the surplus gift cap", () => {
    const p = giftPlan(true, 40, {});
    expect(p).toEqual({ bufferDays: SURPLUS_BUFFER_DAYS, dailyCap: 300, perTick: SURPLUS_GIFTS_PER_TICK });
    expect(giftHeadroom(true, 100, 50, p.bufferDays)).toBe(650);
    expect(giftHeadroom(false, 100, 0, p.bufferDays)).toBe(6);
    expect(giftAllowance({ ...gate, dailyGiftCap: p.dailyCap, giftsToday: 40 }, p.perTick).allowed).toBe(10);
    expect(giftPlan(true, 40, { KLY_SURPLUS_GIFT_CAP: "120" }).dailyCap).toBe(120);
  });
  it("spend stops still win in surplus mode", () => {
    const p = giftPlan(true, 40, {});
    expect(giftAllowance({ ...gate, dailyGiftCap: p.dailyCap, codexPct: 85 }, p.perTick)).toMatchObject({ allowed: 0 });
    expect(giftAllowance({ ...gate, dailyGiftCap: p.dailyCap, overBudget: true }, p.perTick)).toEqual({ allowed: 0, reason: "monthly budget reached" });
  });
});

describe("status", () => {
  it("reports surplus and the reset time", () => {
    const st = { ...newLoopState(), surplus: true, codexResetAt: NOW };
    expect(statusOf(st, {}, true)).toMatchObject({ surplus: true, codexResetAt: NOW.toISOString() });
    expect(statusOf(newLoopState(), {}, true)).toMatchObject({ surplus: false, codexResetAt: null });
  });
});
