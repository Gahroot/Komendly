import { describe, expect, it } from "vitest";
import { currencyProblem, dailyBudgetMinor, stopVerdict, supportsTwoDecimals } from "../contracts";
import {
  candidateEligibility, delegationConsentText, delegationStopPlan, effectiveCeilingMinor, parseDelegationInput, planBudgetCeiling, spendSince, validateCeiling,
} from "../delegation";

describe("delegation consent input", () => {
  const ok = { metaCampaignId: "120210000000001", dailyBudgetCeiling: 20, agreed: true };
  it("parses dollars to minor units and defaults keepRunningOnCancel to false (pause)", () => {
    expect(parseDelegationInput(ok)).toEqual({ ok: true, value: { metaCampaignId: "120210000000001", dailyBudgetCeilingMinor: 2000, keepRunningOnCancel: false, consentText: null } });
    expect(parseDelegationInput({ ...ok, dailyBudgetCeiling: "$12.50", keepRunningOnCancel: true })).toMatchObject({ ok: true, value: { dailyBudgetCeilingMinor: 1250, keepRunningOnCancel: true } });
  });
  it("refuses a missing agreement, a bad campaign id, junk and tiny ceilings", () => {
    expect(parseDelegationInput({ ...ok, agreed: false }).ok).toBe(false);
    expect(parseDelegationInput({ ...ok, agreed: undefined }).ok).toBe(false);
    expect(parseDelegationInput({ ...ok, metaCampaignId: "../me" }).ok).toBe(false);
    expect(parseDelegationInput({ ...ok, dailyBudgetCeiling: "lots" }).ok).toBe(false);
    expect(parseDelegationInput({ ...ok, dailyBudgetCeiling: 0.5 }).ok).toBe(false);
    expect(parseDelegationInput(null).ok).toBe(false);
  });
  it("the ceiling can never exceed what the monthly limit allows per day", () => {
    const monthly = 60000;
    const max = dailyBudgetMinor(monthly);
    expect(validateCeiling(max, monthly)).toBeNull();
    expect(validateCeiling(max + 1, monthly)).toMatch(/monthly limit/);
    expect(effectiveCeilingMinor(max * 10, monthly)).toBe(max);
    expect(effectiveCeilingMinor(500, monthly)).toBe(500);
  });
  it("consent text states the ceiling, the shared limit and the cancel behaviour", () => {
    const base = { campaignName: "Spring promo", campaignId: "1", adAccountName: "Acct", businessName: "Roof Co", dailyBudgetCeilingMinor: 2000, monthlyLimitMinor: 60000, currency: "USD" };
    const pause = delegationConsentText({ ...base, keepRunningOnCancel: false });
    const keep = delegationConsentText({ ...base, keepRunningOnCancel: true });
    expect(pause).toContain("$20");
    expect(pause).toContain("$600");
    expect(pause).toMatch(/pauses this campaign first/);
    expect(keep).toMatch(/keeps running/);
  });
});

describe("what the team does with a delegated campaign when it stops", () => {
  it("cancel / end of service: pause + release by default, release only when the owner chose keep running", () => {
    for (const code of ["subscription_ended", "owner_stopped", "refund"]) {
      expect(delegationStopPlan(code, false)).toEqual({ pause: true, revoke: true });
      expect(delegationStopPlan(code, true)).toEqual({ pause: false, revoke: true });
    }
  });
  it("every other stop pauses and keeps the delegation, whatever keepRunningOnCancel says", () => {
    for (const code of ["kill", "suspended", "owner_paused", "disconnected", "meta_disconnect", "limit_below_spend"]) {
      expect(delegationStopPlan(code, true)).toEqual({ pause: true, revoke: false });
      expect(delegationStopPlan(code, false)).toEqual({ pause: true, revoke: false });
    }
  });
  it("stopVerdict names the reason code", () => {
    const base = { killSwitch: false, mandateStatus: "active" as const, subscriptionLive: true, suspended: false, metaConnected: true };
    expect(stopVerdict({ ...base, killSwitch: true })).toMatchObject({ stop: true, code: "kill" });
    expect(stopVerdict({ ...base, subscriptionLive: false })).toMatchObject({ code: "subscription_ended" });
    expect(stopVerdict({ ...base, mandateStatus: "stopped" })).toMatchObject({ code: "owner_stopped" });
    expect(stopVerdict({ ...base, mandateStatus: "paused" })).toMatchObject({ code: "owner_paused" });
  });
});

describe("daily budget ceiling plan (never raises)", () => {
  it("lowers a campaign-level budget above the ceiling, leaves lower ones alone", () => {
    expect(planBudgetCeiling({ ceilingMinor: 2000, campaignDailyBudgetMinor: 5000, adSets: [] })).toMatchObject({ ok: true, changes: [{ kind: "campaign", fromMinor: 5000, toMinor: 2000 }] });
    expect(planBudgetCeiling({ ceilingMinor: 2000, campaignDailyBudgetMinor: 1500, adSets: [] })).toMatchObject({ ok: true, changes: [] });
  });
  it("scales ad set budgets proportionally under the ceiling", () => {
    const r = planBudgetCeiling({ ceilingMinor: 3000, campaignDailyBudgetMinor: null, adSets: [
      { id: "a", dailyBudgetMinor: 4000, lifetimeBudgetMinor: 0, active: true }, { id: "b", dailyBudgetMinor: 2000, lifetimeBudgetMinor: 0, active: true }, { id: "c", dailyBudgetMinor: 9000, lifetimeBudgetMinor: 0, active: false },
    ] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.changes.map((c) => c.id)).toEqual(["a", "b"]);
      expect(r.changes.reduce((t, c) => t + c.toMinor, 0)).toBeLessThanOrEqual(3000);
      expect(r.changes.every((c) => c.toMinor < c.fromMinor)).toBe(true);
    }
  });
  it("refuses (caller pauses) lifetime-budget ad sets and ceilings it can't honour", () => {
    expect(planBudgetCeiling({ ceilingMinor: 2000, campaignDailyBudgetMinor: null, adSets: [{ id: "a", dailyBudgetMinor: 0, lifetimeBudgetMinor: 50000, active: true }] }).ok).toBe(false);
    expect(planBudgetCeiling({ ceilingMinor: 150, campaignDailyBudgetMinor: null, adSets: [1, 2, 3].map((i) => ({ id: String(i), dailyBudgetMinor: 1000, lifetimeBudgetMinor: 0, active: true })) }).ok).toBe(false);
    expect(planBudgetCeiling({ ceilingMinor: 50, campaignDailyBudgetMinor: 100, adSets: [] }).ok).toBe(false);
  });
});

describe("eligibility, spend and currency", () => {
  it("only plain daily-budget campaigns the team doesn't already own", () => {
    expect(candidateEligibility({ status: "ACTIVE", dailyBudgetMinor: 1000 })).toEqual({ eligible: true, reason: null });
    expect(candidateEligibility({ status: "ACTIVE", dailyBudgetMinor: null, lifetimeBudgetMinor: 90000 }).eligible).toBe(false);
    expect(candidateEligibility({ status: "ACTIVE", dailyBudgetMinor: 1000, managedByKomendly: true }).eligible).toBe(false);
    expect(candidateEligibility({ status: "ACTIVE", dailyBudgetMinor: 1000, delegated: true }).eligible).toBe(false);
    expect(candidateEligibility({ status: "ARCHIVED", dailyBudgetMinor: 1000 }).eligible).toBe(false);
  });
  it("spendSince counts the consent day and later only", () => {
    expect(spendSince([{ day: "2026-12-01", spendMinor: 900 }, { day: "2026-12-05", spendMinor: 100 }, { day: "2026-12-06", spendMinor: 50 }], "2026-12-05")).toBe(150);
  });
  it("non-2-decimal and unknown currencies are refused, a changed currency is flagged", () => {
    expect(supportsTwoDecimals("usd")).toBe(true);
    for (const c of ["JPY", "KRW", "VND", "BHD", "XYZ", "", null, undefined]) expect(supportsTwoDecimals(c as string)).toBe(false);
    expect(currencyProblem("USD", "USD")).toBeNull();
    expect(currencyProblem("JPY", "USD")).toMatch(/JPY/);
    expect(currencyProblem("EUR", "USD")).toMatch(/no longer matches/);
  });
});

describe("budget ceiling plan: unbounded budgets are refused, not counted as zero", () => {
  it("refuses a campaign switched to a lifetime budget and an active ad set with an unreadable budget", () => {
    expect(planBudgetCeiling({ ceilingMinor: 2000, campaignDailyBudgetMinor: null, campaignLifetimeBudgetMinor: 90000, adSets: [] }).ok).toBe(false);
    expect(planBudgetCeiling({ ceilingMinor: 2000, campaignDailyBudgetMinor: null, adSets: [{ id: "a", dailyBudgetMinor: 0, lifetimeBudgetMinor: 0, active: true }] }).ok).toBe(false);
  });
});
