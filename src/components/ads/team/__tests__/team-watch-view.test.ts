import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { hasTeam } from "@/lib/ads/billing-config";
import { foldCaptainMaxima } from "@/lib/ads/team/captain-max";
import type { MandateView, TeamStatus } from "@/lib/ads/team/rules";
import { buildRoster } from "@/lib/ads/team/rules";
import { buildWatchView, watchesOwnerCampaigns } from "@/lib/ads/team/watch";
import { teamPageView } from "../team-paused";
import { TeamDashboard } from "../team-dashboard";
import { OzzyWatchPage } from "../ozzy-watch";
import { whenUtc } from "../local-time";

const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const ws = (adsPlan: string) => ({ adsPlan, subscriptionStatus: "active", currentPeriodEnd: new Date(Date.now() + 30 * 864e5), suspendedAt: null });
const NOW = new Date("2026-12-21T15:00:00Z");
const noLeadMandate = { status: "active", launchedAt: "2026-12-19T10:00:00.000Z", campaignId: null };
const leadMandate = { status: "active", launchedAt: "2026-12-19T10:00:00.000Z", campaignId: "120000000000099" };

describe("/ads/team view selection", () => {
  const pick = (plan: string, m: typeof noLeadMandate | typeof leadMandate | null, onSale = false) =>
    teamPageView({ hired: hasTeam(ws(plan) as never), checkoutSuccess: false, onSale, watching: watchesOwnerCampaigns(m) });
  it("Ad Department owner with an Ozzy-created no-lead mandate gets the watch panel, not the sales page / paused card", () => {
    expect(pick("ad_department", noLeadMandate)).toBe("watch");
    expect(pick("ad_department", noLeadMandate, true)).toBe("watch");
  });
  it("Growth Autopilot owner keeps the team app (lead or no-lead mandate)", () => {
    expect(pick("autopilot", leadMandate)).toBe("app");
    expect(pick("autopilot", noLeadMandate)).toBe("app");
  });
  it("no mandate: unchanged (paused card, or the offer when on sale)", () => {
    expect(pick("ad_department", null)).toBe("paused");
    expect(pick("ad_department", null, true)).toBe("offer");
    expect(pick("autopilot", null)).toBe("app");
    expect(teamPageView({ hired: false, checkoutSuccess: true })).toBe("pending");
  });
  it("a stopped no-lead mandate falls back to today's behaviour", () => {
    expect(pick("ad_department", { ...noLeadMandate, status: "stopped" })).toBe("paused");
  });
});

const view = (m: Partial<MandateView>): MandateView => ({
  status: "active", state: "live", stateReason: null, monthlyLimitMinor: 30000, currency: "USD", zips: [], leadEmail: "o@example.invalid", privacyUrl: null,
  adAccountId: "act_1", pageId: "p1", authorizedAt: "2026-12-19T10:00:00.000Z", authorizationText: "I approve turning these ads back on in my Meta ad account.",
  termsVersion: "captain-monitor-v1", launchedAt: "2026-12-19T10:00:00.000Z", campaignId: null, ...m,
});
const status = (m: MandateView, noLead: boolean): TeamStatus => ({
  hired: true, isOwner: true, ownerEmail: "o@example.invalid", businessName: "Harness Kitchens",
  meta: { access: "ok", connected: true, selection: null, accounts: null, adAccountName: null, pageName: null, currency: "USD", readiness: null, partner: { offered: false, businessId: null, viaPartner: false, requested: false } },
  mandate: m, numbers: null, statusLine: "Your ads are running.", roster: buildRoster({}, m.leadEmail, { noLead }),
  feed: [{ id: "f1", role: "director", roleLabel: "You", byOwner: true, kind: "authorized", summary: "You approved it.", outcome: "done", at: "2026-12-19T10:00:00.000Z" }], leads: [],
});
const watch = buildWatchView({
  mandate: { status: "active", state: "live", stateReason: null, monthlyLimitMinor: 30000, currency: "USD", authorizationText: "I approve turning these ads back on in my Meta ad account.", authorizedAt: new Date("2026-12-19T10:00:00Z"), termsVersion: "captain-monitor-v1" },
  delegations: [{ id: "d1", metaCampaignId: "120000000000003", campaignName: "Sales - testimonials", status: "active", state: "running", stateReason: null, dailyBudgetCeilingMinor: 571, keepRunningOnCancel: false, consentedAt: new Date("2026-12-19T10:00:00Z"), lastCheckedAt: null, lastSpendMinor: null, lastSpendMonth: null }],
  maxima: foldCaptainMaxima([{ v: 1, scope: "campaign", adAccountId: "act_1", metaCampaignId: "120000000000003", dailyMaxMinor: 1000, currency: "USD", totalCapMinor: null, proposalId: "p", setByUserId: "u", at: "x" }], "act_1", "USD"),
  now: NOW,
});
const LEAD_UI = [/Edit budget & ZIPs/, /Leads received/, /Cost per lead/, /Your leads/, /\bZIPs\b/, /lead form/i, /leads to /];
const render = (s: TeamStatus, w: typeof watch | null) => text(renderToStaticMarkup(createElement(TeamDashboard, { status: s, refresh: async () => {}, loading: false, watch: w })));

describe("lead-only UI", () => {
  it("is hidden for a no-lead mandate, which shows the watch panel instead", () => {
    const t = render(status(view({}), true), watch);
    for (const re of LEAD_UI) expect(t).not.toMatch(re);
    expect(t).toMatch(/What Ozzy's team is watching/);
    expect(t).toMatch(/Sales - testimonials/);
    expect(t).toMatch(/Hard daily maximum \$10 /);
    expect(t).toMatch(/Daily budget on Meta \(at most\) \$5\.71/);
    expect(t).toMatch(/Monthly limit \(all watched campaigns\) \$300 /);
    expect(t).toMatch(/Unknown/);
    expect(t).not.toMatch(/\$0\.00/);
    expect(t).toMatch(/I approve turning these ads back on/);
    expect(t).toMatch(/Stop watching and pause this campaign/);
  });
  it("is unchanged for a normal lead mandate", () => {
    const t = render(status(view({ zips: ["94110"], campaignId: "120000000000099", termsVersion: "2026-11-01" }), false), null);
    for (const re of [/Edit budget & ZIPs/, /Leads received/, /Cost per lead/, /Your leads/, /ZIPs 94110/, /Pause my ads/]) expect(t).toMatch(re);
    expect(t).not.toMatch(/What Ozzy's team is watching/);
  });
  it("the Ad Department watch page has no lead wording and offers the stop only to the owner", () => {
    const owner = text(renderToStaticMarkup(createElement(OzzyWatchPage, { watch, isOwner: true, feed: [] })));
    for (const re of LEAD_UI) expect(owner).not.toMatch(re);
    expect(owner).toMatch(/Stop watching and pause this campaign/);
    const member = text(renderToStaticMarkup(createElement(OzzyWatchPage, { watch, isOwner: false, feed: [] })));
    expect(member).not.toMatch(/Stop watching/);
    expect(member).toMatch(/Only the account owner can stop this/);
  });
  it("server HTML renders times in UTC (labelled), so hydration in another time zone can't mismatch", () => {
    expect(whenUtc("2026-12-19T10:00:00.000Z")).toBe("Dec 19, 10:00 AM UTC");
    const t = render(status(view({}), true), watch);
    expect(t).toMatch(/Dec 19, 10:00 AM UTC/);
  });
});

describe("no-lead dashboard header", () => {
  it("says what the team watches, not the lead-campaign status line", () => {
    const t = render(status(view({}), true), watch);
    expect(t).toMatch(/Ozzy, Marketing Director Ozzy's team is watching 1 campaign for you\./);
    expect(t).not.toMatch(/Your ads are running/);
  });
});
