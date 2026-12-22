import { describe, expect, it } from "vitest";
import { foldCaptainMaxima } from "../captain-max";
import { buildRoster } from "../rules";
import { buildWatchView, showsLeadUi, watchesOwnerCampaigns, watchHeadline } from "../watch";

const NOW = new Date("2026-12-21T15:00:00Z");
const mandate = { status: "active", state: "live", stateReason: null, monthlyLimitMinor: 30000, currency: "USD", authorizationText: "I approve turning these ads back on…", authorizedAt: new Date("2026-12-19T10:00:00Z"), termsVersion: "captain-monitor-v1" };
const del = (o: Partial<Parameters<typeof buildWatchView>[0]["delegations"][number]> = {}) => ({
  id: "d1", metaCampaignId: "120000000000003", campaignName: "Sales - testimonials", status: "active", state: "running", stateReason: null, dailyBudgetCeilingMinor: 571,
  keepRunningOnCancel: false, consentedAt: new Date("2026-12-19T10:00:00Z"), lastCheckedAt: null, lastSpendMinor: 842, lastSpendMonth: "2026-12", ...o,
});
const maxRec = (cid: string, minor: number) => ({ v: 1, scope: "campaign", adAccountId: "act_1", metaCampaignId: cid, dailyMaxMinor: minor, currency: "USD", totalCapMinor: null, proposalId: "p", setByUserId: "u", at: "2026-12-19T10:00:00Z" });

describe("no-lead (Ozzy-created) mandate detection", () => {
  it("turn-on / sales mandates (launchedAt set, no campaign) hide lead UI; lead mandates keep it", () => {
    expect(showsLeadUi({ launchedAt: "2026-12-19T10:00:00Z", campaignId: null })).toBe(false);
    expect(showsLeadUi({ launchedAt: "2026-12-19T10:00:00Z", campaignId: "120000000000099" })).toBe(true);
    expect(showsLeadUi({ launchedAt: null, campaignId: null })).toBe(true); // a lead mandate before its launch
  });
  it("only a live no-lead mandate opens the watch view", () => {
    expect(watchesOwnerCampaigns({ status: "active", launchedAt: new Date(), campaignId: null })).toBe(true);
    expect(watchesOwnerCampaigns({ status: "paused", launchedAt: new Date(), campaignId: null })).toBe(true);
    expect(watchesOwnerCampaigns({ status: "stopped", launchedAt: new Date(), campaignId: null })).toBe(false);
    expect(watchesOwnerCampaigns({ status: "active", launchedAt: new Date(), campaignId: "1" })).toBe(false);
    expect(watchesOwnerCampaigns(null)).toBe(false);
  });
});

describe("buildWatchView", () => {
  const maxima = foldCaptainMaxima([maxRec("120000000000003", 1000)], "act_1", "USD");
  it("lists active and stopping campaigns with their daily max, Meta budget and measured spend", () => {
    const v = buildWatchView({ mandate, delegations: [del(), del({ id: "d2", metaCampaignId: "120000000000001", campaignName: null, status: "revoking" }), del({ id: "d3", status: "revoked" })], maxima, now: NOW });
    expect(v.campaigns.map((c) => c.id)).toEqual(["d1", "d2"]);
    expect(v.campaigns[0]).toMatchObject({ name: "Sales - testimonials", dailyMaxMinor: 1000, metaBudgetMinor: 571, monthSpend: { value: 842, certainty: "measured" } });
    expect(v.campaigns[1]).toMatchObject({ name: "Campaign #120000000000001", dailyMaxMinor: null });
    expect(v.monthSpend).toMatchObject({ value: 1684, certainty: "measured" });
    expect(v).toMatchObject({ monthlyLimitMinor: 30000, approvedText: mandate.authorizationText, approvedAt: "2026-12-19T10:00:00.000Z", termsVersion: "captain-monitor-v1" });
    expect(watchHeadline(v)).toBe("Ozzy's team is watching 1 campaign for you.");
  });
  it("shows spend it hasn't measured as unknown, never 0", () => {
    const v = buildWatchView({ mandate, delegations: [del(), del({ id: "d2", lastSpendMinor: null, lastSpendMonth: null }), del({ id: "d3", lastSpendMonth: "2026-10" })], maxima, now: NOW });
    expect(v.campaigns[1].monthSpend).toMatchObject({ value: null, certainty: "unknown" });
    expect(v.campaigns[2].monthSpend).toMatchObject({ value: null, certainty: "unknown" });
    expect(v.monthSpend).toMatchObject({ value: null, certainty: "unknown" });
    expect(v.todaySpend).toMatchObject({ value: null, certainty: "unknown" });
  });
  it("with nothing left to watch says so (no fake zero)", () => {
    const v = buildWatchView({ mandate, delegations: [], maxima, now: NOW });
    expect(v.monthSpend.value).toBeNull();
    expect(watchHeadline(v)).toMatch(/isn't watching any/);
  });
});

describe("roster for a no-lead mandate", () => {
  it("drops lead-form / lead-desk promises; a lead mandate keeps all six roles", () => {
    const noLead = buildRoster({}, "o@example.invalid", { noLead: true });
    expect(noLead.map((r) => r.role)).toEqual(["director", "launch", "analyst"]);
    expect(noLead.map((r) => r.next).join(" ")).not.toMatch(/lead form|lead to|ZIP/i);
    const lead = buildRoster({}, "o@example.invalid");
    expect(lead).toHaveLength(6);
    expect(lead.find((r) => r.role === "launch")?.next).toMatch(/lead form/);
  });
});
