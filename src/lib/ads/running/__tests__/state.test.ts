import { describe, expect, it } from "vitest";
import { campaignState, canPauseState, canResumeState, decideLimitActions, headlineFor, type CronCampaign } from "../state";

describe("campaignState", () => {
  it("maps Meta statuses to words an owner understands", () => {
    expect(campaignState("ACTIVE", false)).toBe("running");
    expect(campaignState("PAUSED", false)).toBe("paused");
    expect(campaignState("PAUSED", true)).toBe("paused_by_limit");
    expect(campaignState("CAMPAIGN_PAUSED", true)).toBe("paused_by_limit");
    expect(campaignState("IN_PROCESS", false)).toBe("starting");
    expect(campaignState("PENDING_REVIEW", false)).toBe("in_review");
    expect(campaignState("WITH_ISSUES", false)).toBe("problem");
    expect(campaignState("DELETED", false)).toBe("ended");
    expect(campaignState(undefined, false)).toBe("problem");
  });
  it("a stop-by-limit flag does not turn a running campaign into a stopped one", () => expect(campaignState("ACTIVE", true)).toBe("running"));
  it("pause and resume are offered on the right states only", () => {
    expect(canPauseState("running")).toBe(true);
    expect(canPauseState("paused")).toBe(false);
    expect(canResumeState("paused")).toBe(true);
    expect(canResumeState("paused_by_limit")).toBe(true);
    expect(canResumeState("ended")).toBe(false);
    expect(canPauseState("ended")).toBe(false);
  });
});

describe("headlineFor", () => {
  const base = { currency: "USD", monthLabel: "December", readError: false, campaigns: [{ state: "running" as const }] };
  const t = (o: Partial<{ spentMinor: number; sales: number; salesValueMinor: number; leads: number }> = {}) => ({ spentMinor: 0, sales: 0, salesValueMinor: 0, leads: 0, ...o });
  it("says nothing is running when there are no campaigns", () => expect(headlineFor({ ...base, campaigns: [], totals: t() })).toBe("Nothing is running yet."));
  it("names sales Facebook counted, never as a promise", () => {
    expect(headlineFor({ ...base, totals: t({ sales: 4, salesValueMinor: 18000 }) })).toBe("In December, Facebook counted 4 sales from your ads, worth $180.");
    expect(headlineFor({ ...base, totals: t({ sales: 1, salesValueMinor: 900 }) })).toContain("1 sale from");
  });
  it("names leads", () => expect(headlineFor({ ...base, totals: t({ leads: 1 }) })).toBe("In December, your ads brought 1 lead."));
  it("is honest on day one and when nothing sold", () => {
    expect(headlineFor({ ...base, totals: t() })).toContain("can take a day");
    expect(headlineFor({ ...base, totals: t({ spentMinor: 4200 }) })).toBe("Your ads have spent $42 in December. No sales counted yet.");
  });
  it("says paused when nothing runs, and that a failed read is not a failed ad", () => {
    expect(headlineFor({ ...base, campaigns: [{ state: "paused" }], totals: t() })).toBe("Your ads are paused.");
    expect(headlineFor({ ...base, readError: true, totals: t() })).toContain("Your ads are not affected");
  });
});

describe("decideLimitActions", () => {
  const limit = { monthlyLimitMinor: 10000, currency: "USD", restartNextMonth: true };
  const camp = (campaignId: string, effectiveStatus: string, last: CronCampaign["last"] = null): CronCampaign => ({ campaignId, effectiveStatus, last });
  const run = (spent: number, campaigns: CronCampaign[], l = limit) => decideLimitActions({ limit: l, monthSpentMinor: spent, month: "2026-12", campaigns });

  it("pauses everything still running once the limit is reached", () => {
    expect(run(10000, [camp("1", "ACTIVE"), camp("2", "IN_PROCESS"), camp("3", "PAUSED"), camp("4", "DELETED")])).toEqual([{ type: "pause", campaignId: "1" }, { type: "pause", campaignId: "2" }]);
    expect(run(12000, [camp("1", "ACTIVE")])).toEqual([{ type: "pause", campaignId: "1" }]);
  });
  it("does nothing under the limit for running campaigns", () => expect(run(9999, [camp("1", "ACTIVE")])).toEqual([]));
  it("never touches a campaign the owner paused", () => {
    expect(run(0, [camp("1", "PAUSED", { kind: "owner" }), camp("2", "PAUSED", null), camp("3", "PAUSED", { kind: "uncapped" })])).toEqual([]);
  });
  it("restarts a limit stop from an earlier month (new month), if the owner left restart on", () => {
    expect(run(0, [camp("1", "PAUSED", { kind: "capped", month: "2026-11" })])).toEqual([{ type: "resume", campaignId: "1" }]);
    expect(run(0, [camp("1", "PAUSED", { kind: "capped", month: "2026-11" })], { ...limit, restartNextMonth: false })).toEqual([]);
  });
  it("restarts a stop from this month only when there is room again (the owner raised the limit), restart setting aside", () => {
    expect(run(5000, [camp("1", "PAUSED", { kind: "capped", month: "2026-12" })], { ...limit, restartNextMonth: false })).toEqual([{ type: "resume", campaignId: "1" }]);
    expect(run(10000, [camp("1", "PAUSED", { kind: "capped", month: "2026-12" })])).toEqual([]);
  });
  it("does not restart a campaign that is not paused", () => expect(run(0, [camp("1", "ACTIVE", { kind: "capped", month: "2026-11" })])).toEqual([]));
});
