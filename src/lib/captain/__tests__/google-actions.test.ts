// Captain Google cards on Approve (src/lib/captain/server.ts): create paused, start, pause. Google is a fake; no network, no database.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CAPTAIN_ACTIONS_FLAG, CAPTAIN_FOLLOWUP_EVENT, CAPTAIN_LIMITS_EVENT, CAPTAIN_PROPOSAL_EVENT, type CaptainProposal } from "../contracts";
import { CAPTAIN_GOOGLE_FLAG, CAPTAIN_GOOGLE_MAX_EVENT } from "../google-plan";
import { AdsHttpError } from "@/lib/ads/workspace";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ getCookieUser: vi.fn(), getCurrentUser: vi.fn() }));
vi.mock("@/lib/agent-keys/context", () => ({ currentAgent: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/ads/meta/connection", () => ({ loadMetaToken: vi.fn() }));
vi.mock("@/lib/ads/team/server", () => ({ authorizeTeam: vi.fn() }));
vi.mock("@/lib/ads/team/delegation-server", () => ({ createDelegation: vi.fn() }));
vi.mock("@/lib/ads/run-start", () => ({ startRun: vi.fn() }));

import { decideProposal, type CaptainDeps } from "../server";

const NOW = new Date("2026-12-22T15:00:00Z");
const RES = "customers/1234567890/campaigns/9";
type Ev = { id: string; workspaceId: string; name: string; props: Record<string, unknown>; createdAt: Date };
let events: Ev[], row: Record<string, unknown> | null, conn: Record<string, unknown> | null, flags: Record<string, boolean>;
const g = { access: vi.fn(), ready: vi.fn(), live: vi.fn(), publish: vi.fn(), activate: vi.fn() };
const addEvent = (name: string, props: Record<string, unknown>) => {
  const e = { id: `ev${events.length + 1}`, workspaceId: "w1", name, props, createdAt: new Date(NOW.getTime() + events.length) };
  events.push(e);
  return e;
};
const matches = (e: Ev, w: Record<string, unknown>) => (w.id === undefined || e.id === w.id) && (w.name === undefined || e.name === w.name);
const db = {
  adsEvent: {
    findFirst: async ({ where }: { where: Record<string, unknown> }) => [...events].reverse().find((e) => matches(e, where)) ?? null,
    findMany: async ({ where }: { where: Record<string, unknown> }) => [...events].reverse().filter((e) => matches(e, where)),
    create: async ({ data }: { data: { name: string; props: Record<string, unknown> } }) => addEvent(data.name, data.props),
  },
  marketingAction: { create: async ({ data }: { data: unknown }) => data, upsert: async ({ create }: { create: unknown }) => create },
  marketingMandate: { findUnique: async () => null },
  metaConnection: { findUnique: async () => null },
  googleAdsConnection: { findUnique: async () => conn },
  googlePublish: { findFirst: async () => row, findMany: async () => (row ? [row] : []) },
};
const deps = (): Partial<CaptainDeps> => ({
  db: db as never, now: () => NOW, flag: async (k) => !!flags[k], googleAccess: g.access, googleReady: g.ready, googleLive: g.live, googlePublish: g.publish as never, googleActivate: g.activate as never,
});
const access = () => ({ user: { id: "u1", email: "o@komendly.com" }, workspace: { id: "w1", ownerId: "u1", adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null, unlimitedUntil: null, creditBalance: 0 }, role: "owner" }) as never;
function decide(action: CaptainProposal["action"], args: Record<string, unknown>, checks: Record<string, unknown> = { customerId: "1234567890" }) {
  const p: CaptainProposal = {
    v: 1, action, sessionId: "s1", messageId: "m1", createdByUserId: "u1", createdAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 3_600_000).toISOString(),
    title: "t", summary: "s", consentText: "I approve exactly this.", args, checks, currency: "USD", adAccountId: null,
  };
  return decideProposal(access(), addEvent(CAPTAIN_PROPOSAL_EVENT, p as never).id, { decision: "approve", consentText: "I approve exactly this." }, deps());
}
const CREATE = {
  runId: "run1", adId: "ad1", customerId: "1234567890", finalUrl: "https://komendly.com", headlines: ["Ads made for you", "Your ad department", "Start in minutes"],
  descriptions: ["Get ads made for your business.", "Tell Ozzy what you sell."], path1: "", path2: "", keywords: [{ text: "ad maker", match: "PHRASE" }],
  geo: [{ kind: "location", id: "2840", name: "United States", type: "Country", countryCode: "US" }], dailyMaxMinor: 1000, dailyBudgetMinor: 500,
};
const START = { publishId: "gp1", dailyMaxMinor: 1000 };
const live = (over = {}) => ({ serving: "paused", name: "Komendly search", dailyBudgetMinor: 500, sharedBudget: false, spentTodayMinor: 0, ...over });
const limits = (dailyMaxMinor = 1000) => addEvent(CAPTAIN_LIMITS_EVENT, { dailyMaxMinor, monthlyMaxMinor: 30000, currency: "USD", preapproved: [], setAt: NOW.toISOString(), setByUserId: "u1" });

beforeEach(() => {
  vi.clearAllMocks();
  events = [];
  row = { id: "gp1", runId: "run1", workspaceId: "w1", status: "published", customerId: "1234567890", campaignResource: RES, serving: "paused" };
  conn = { workspaceId: "w1", mode: "manager", customerId: "1234567890", loginCustomerId: null, currency: "USD" };
  flags = { [CAPTAIN_ACTIONS_FLAG]: true, [CAPTAIN_GOOGLE_FLAG]: true };
  g.access.mockResolvedValue("ok");
  g.ready.mockResolvedValue({ canPublish: true, blockers: [] });
  g.live.mockResolvedValue(live());
  g.publish.mockResolvedValue({ jobId: "job1", resumed: false });
  g.activate.mockImplementation(async (_r: unknown, _c: unknown, o: { action: string }) => ({ jobId: "job2", action: o.action }));
});

describe("google_create", () => {
  it("queues one search campaign with the card's budget and never starts it", async () => {
    limits();
    const r = await decide("google_create", CREATE);
    expect(r.status).toBe("executed");
    expect(r.note).toMatch(/paused.*Nothing is spent until you approve/);
    expect(g.publish).toHaveBeenCalledTimes(1);
    expect(g.publish.mock.calls[0]![0]).toMatchObject({ campaigns: ["search"], dailyBudget: 5, customerId: "1234567890", adIds: ["ad1"] });
    expect(g.activate).not.toHaveBeenCalled();
    expect(events.filter((e) => e.name === CAPTAIN_FOLLOWUP_EVENT).map((e) => e.props)).toContainEqual(expect.objectContaining({ kind: "google_created", ref: "gp1" }));
  });
  it.each([
    ["no limits approved", () => {}, CREATE, /haven't approved spending limits/],
    ["over the limits", () => limits(500), CREATE, /daily maximum/],
    ["a budget that doesn't match the maximum", () => limits(), { ...CREATE, dailyBudgetMinor: 900 }, /doesn't match/],
    ["the switch is off", () => { limits(); flags[CAPTAIN_GOOGLE_FLAG] = false; }, CREATE, /switched off/],
    ["not a paid plan", () => { limits(); g.access.mockResolvedValue("not_paid"); }, CREATE, /paid plans/],
    ["another Google account connected", () => { limits(); conn!.customerId = "9999999999"; }, CREATE, /different Google Ads account/],
    ["another currency", () => { limits(); conn!.currency = "EUR"; }, CREATE, /bills in EUR/],
    ["the account isn't ready", () => { limits(); g.ready.mockResolvedValue({ canPublish: false, blockers: ["Add a payment method."] }); }, CREATE, /payment method/],
  ])("refuses: %s", async (_n, setup, args, why) => {
    setup();
    const r = await decide("google_create", args);
    expect(r.status).toBe("failed");
    expect(r.note).toMatch(why);
    expect(g.publish).not.toHaveBeenCalled();
  });
  it("passes on the publisher's own refusal", async () => {
    limits();
    g.publish.mockRejectedValue(new AdsHttpError(429, "rate_limited", "Too many publishes today."));
    expect(await decide("google_create", CREATE)).toMatchObject({ status: "failed", note: expect.stringMatching(/Too many publishes/) });
  });
});

describe("google_start / google_pause", () => {
  it("records the daily maximum before asking Google to start", async () => {
    limits();
    g.activate.mockImplementation(async (_r: unknown, _c: unknown, o: { action: string }) => {
      expect(events.some((e) => e.name === CAPTAIN_GOOGLE_MAX_EVENT)).toBe(true);
      return { jobId: "job2", action: o.action };
    });
    const r = await decide("google_start", START);
    expect(r.status).toBe("executed");
    expect(g.activate.mock.calls[0]![2]).toMatchObject({ action: "enable", userId: "u1" });
  });
  it.each([
    ["the budget on Google changed", () => g.live.mockResolvedValue(live({ dailyBudgetMinor: 5000 })), /budget on Google changed/],
    ["the budget is shared", () => g.live.mockResolvedValue(live({ sharedBudget: true })), /budget on Google changed/],
    ["Google can't be read", () => g.live.mockRejectedValue(new Error("down")), /couldn't read/],
    ["the campaign is gone", () => g.live.mockResolvedValue(null), /no longer exists/],
    ["it isn't ours", () => { row = null; }, /can't find that campaign/],
  ])("refuses to start: %s", async (_n, setup, why) => {
    limits();
    setup();
    const r = await decide("google_start", START);
    expect(r.status).toBe("failed");
    expect(r.note).toMatch(why);
    expect(g.activate).not.toHaveBeenCalled();
    expect(events.some((e) => e.name === CAPTAIN_GOOGLE_MAX_EVENT)).toBe(false);
  });
  it("pauses with no limits and with the switch off", async () => {
    flags[CAPTAIN_GOOGLE_FLAG] = false;
    g.live.mockResolvedValue(live({ serving: "enabled" }));
    expect((await decide("google_pause", { publishId: "gp1" })).status).toBe("executed");
    expect(g.activate.mock.calls[0]![2]).toMatchObject({ action: "pause" });
  });
  it("a start still running at Google is not reported as a pause", async () => {
    g.live.mockResolvedValue(live({ serving: "enabled" }));
    g.activate.mockResolvedValue({ jobId: "job3", action: "enable" });
    expect(await decide("google_pause", { publishId: "gp1" })).toMatchObject({ status: "failed", note: expect.stringMatching(/still starting/) });
  });
});
