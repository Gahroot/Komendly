import { describe, expect, it } from "vitest";
import type { RunningCampaign } from "../contracts";
import { budgetLine, campaignLine, cardAction, numberTiles } from "../view-model";

const camp = (o: Partial<RunningCampaign> = {}): RunningCampaign => ({
  campaignId: "1", name: "Komendly · Acme", state: "running", ads: 4, adSets: 2, dailyBudgetMinor: 500, spentMinor: 1200, sales: 0, salesValueMinor: 0, leads: 0, adsManagerUrl: null, headline: null, ...o,
});

describe("numberTiles", () => {
  const t = (o = {}) => ({ spentMinor: 6200, sales: 0, salesValueMinor: 0, leads: 0, ...o });
  it("shows spend only when nothing was counted yet", () => expect(numberTiles(t(), "USD", true)).toEqual([{ label: "Spent this month", value: "$62" }]));
  it("adds sales and the cost of one", () => {
    expect(numberTiles(t({ sales: 4 }), "USD", true)).toEqual([{ label: "Spent this month", value: "$62" }, { label: "Sales", value: "4" }, { label: "Cost per sale", value: "$15.50" }]);
    expect(numberTiles(t({ sales: 1 }), "USD", true)[1]).toEqual({ label: "Sale", value: "1" });
  });
  it("uses leads when there are no sales", () => expect(numberTiles(t({ leads: 2 }), "USD", true).map((x) => x.label)).toEqual(["Spent this month", "Leads", "Cost per lead"]));
  it("shows no numbers when Meta could not be read (never a made-up $0)", () => expect(numberTiles(t(), "USD", false)).toEqual([]));
});

describe("campaignLine + budgetLine", () => {
  it("is plain and does not claim more than Meta counted", () => {
    expect(campaignLine(camp(), "USD")).toBe("Spent $12 this month");
    expect(campaignLine(camp({ sales: 2, salesValueMinor: 3800 }), "USD")).toBe("Spent $12 this month · 2 sales worth $38");
    expect(campaignLine(camp({ leads: 1 }), "USD")).toBe("Spent $12 this month · 1 lead");
    expect(campaignLine(camp({ spentMinor: null }), "USD")).toContain("can't read");
  });
  it("adds the ad sets' daily budgets", () => {
    expect(budgetLine(camp(), "USD")).toBe("Up to $10 a day");
    expect(budgetLine(camp({ dailyBudgetMinor: null }), "USD")).toBeNull();
  });
});

describe("cardAction", () => {
  const o = { canResume: true, limitReached: false };
  it("offers Pause while running and Turn back on while paused", () => {
    expect(cardAction(camp(), o)).toEqual({ kind: "pause" });
    expect(cardAction(camp({ state: "paused" }), o)).toEqual({ kind: "resume", disabledReason: null });
  });
  it("blocks Turn back on at the limit, and hides it when turning on is not available", () => {
    expect(cardAction(camp({ state: "paused_by_limit" }), { ...o, limitReached: true })).toMatchObject({ kind: "resume", disabledReason: expect.stringContaining("Raise your monthly limit") });
    expect(cardAction(camp({ state: "paused" }), { ...o, canResume: false })).toBeNull();
  });
  it("offers nothing for ended campaigns, but keeps Pause one tap away when we could not read the state", () => {
    expect(cardAction(camp({ state: "ended" }), o)).toBeNull();
    expect(cardAction(camp({ state: "unknown" }), o)).toEqual({ kind: "pause" });
  });
  it("routes paused Growth Autopilot campaigns to Marketing team instead of DIY resume", () => {
    expect(cardAction(camp({ state: "paused", teamManaged: true }), o)).toEqual({ kind: "team" });
    expect(cardAction(camp({ state: "paused_by_limit", teamManaged: true }), { canResume: false, limitReached: true })).toEqual({ kind: "team" });
    expect(cardAction(camp({ state: "running", teamManaged: true }), o)).toEqual({ kind: "pause" });
  });
});
