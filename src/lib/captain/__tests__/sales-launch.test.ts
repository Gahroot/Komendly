// Captain sales (purchases) launches in the customer's own ad account (flag sys_ozzy_captain_sales).
// Prisma, Meta, the publish queue and the team helpers are fakes: no network, no database, no spend.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { CAPTAIN_ACTIONS_FLAG, CAPTAIN_LIMITS_EVENT, CAPTAIN_PROPOSAL_EVENT, CAPTAIN_SALES_FLAG, NO_PIXEL_REASON, type CaptainProposal } from "../contracts";
import { CAPTAIN_DAILY_MAX_EVENT } from "@/lib/ads/team/captain-max";
import { authorizationText, TEAM_EVENTS } from "@/lib/ads/team/contracts";
import { SELF_AD_ACCOUNT } from "@/lib/exec/komendly-self";

const m = vi.hoisted(() => ({ authorize: vi.fn(), delegate: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ getCookieUser: vi.fn(), getCurrentUser: vi.fn(), requireUser: vi.fn() }));
vi.mock("@/lib/agent-keys/context", () => ({ currentAgent: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/ads/meta/connection", () => ({ loadMetaToken: vi.fn(async () => { throw new Error("no network in tests"); }) }));
vi.mock("@/lib/ads/team/server", () => ({ authorizeTeam: m.authorize }));
vi.mock("@/lib/ads/team/delegation-server", () => ({ createDelegation: m.delegate }));

import { decideProposal, type CaptainDeps } from "../server";

const NOW = new Date("2026-12-21T15:00:00Z");
type Row = { id: string; seq: number; workspaceId: string | null; userId?: string | null; name: string; props: Record<string, unknown>; createdAt: Date };
type Ad = { id: string; runId: string; status: string; qcReport: unknown };

function fakeDb() {
  const events: Row[] = [];
  const actions: Array<Record<string, unknown>> = [];
  const mandates: Array<Record<string, unknown>> = [];
  let seq = 0;
  const state = {
    mandate: null as null | { status: string; campaignId: string | null; adAccountId: string; currency: string; monthlyLimitMinor: number; leadEmail: string | null; privacyUrl: string | null },
    conn: { adAccountId: "act_1", pageId: "555" } as { adAccountId: string | null; pageId: string | null } | null,
    ads: [{ id: "ad1", runId: "r1", status: "ready", qcReport: { pass: true } }, { id: "ad2", runId: "r1", status: "ready", qcReport: { pass: true } }] as Ad[],
  };
  const match = (e: Row, w: Record<string, unknown>) =>
    (w.id === undefined || e.id === w.id) && (w.workspaceId === undefined || e.workspaceId === w.workspaceId) && (w.name === undefined || e.name === w.name) &&
    (!w.props || e.props?.[(w.props as { path: string[] }).path[0]!] === (w.props as { equals: unknown }).equals);
  const newest = (a: Row, b: Row) => b.createdAt.getTime() - a.createdAt.getTime() || b.seq - a.seq;
  const db = {
    adsEvent: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => events.filter((e) => match(e, where)).sort(newest)[0] ?? null),
      findMany: vi.fn(async ({ where, take }: { where: Record<string, unknown>; take?: number }) => events.filter((e) => match(e, where)).sort(newest).slice(0, take ?? 1000)),
      create: vi.fn(async ({ data }: { data: Omit<Row, "id" | "seq" | "createdAt"> & { createdAt?: Date } }) => {
        seq++;
        const row = { id: `ev${seq}`, seq, ...data, createdAt: data.createdAt ?? new Date(NOW.getTime() + seq) } as Row;
        events.push(row);
        return row;
      }),
    },
    marketingAction: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (data.dedupeKey && actions.some((a) => a.dedupeKey === data.dedupeKey)) throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" });
        actions.push(data);
        return data;
      }),
    },
    marketingMandate: {
      findUnique: vi.fn(async () => state.mandate),
      upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => { mandates.push(create); return create; }),
    },
    metaConnection: { findUnique: vi.fn(async () => state.conn) },
    ad: { findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => state.ads.filter((a) => where.id.in.includes(a.id))) },
  };
  return { db, events, actions, mandates, state, named: (n: string) => events.filter((e) => e.name === n) };
}

let f: ReturnType<typeof fakeDb>;
let flags: Record<string, boolean>;
let access: "ok" | "upgrade" | "disabled";
let pixels: Array<{ id: string; name: string; lastFiredTime: string | null; unavailable: boolean }>;
const calls = { createSalesCampaign: vi.fn(), publish: vi.fn(), ensureLimit: vi.fn(), checkAssets: vi.fn() };
const workspace = (over: Record<string, unknown> = {}) => ({ id: "w1", ownerId: "u1", adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null, ...over });
const owner = (over: Record<string, unknown> = {}) => ({ user: { id: "u1", email: "o@shop.example" }, workspace: workspace(over), role: "owner" }) as never;
const deps = (): Partial<CaptainDeps> => ({
  db: f.db as never, now: () => NOW, flag: async (k) => !!flags[k],
  campaign: async () => { throw new Error("not used"); },
  accountCurrency: async () => "USD",
  authorize: m.authorize, delegate: m.delegate,
  metaAccess: async () => access,
  checkAssets: calls.checkAssets,
  pixels: async () => pixels,
  createSalesCampaign: calls.createSalesCampaign,
  ensureLimit: calls.ensureLimit,
  publish: calls.publish,
});
const AUTH = authorizationText({ monthlyLimitMinor: 200000, currency: "USD", adAccountName: "Shop Ads", businessName: "Shop" });
const CONSENT = `I approve a new sales campaign. Sales are not guaranteed. ${AUTH}`;
const SALES = { title: "Holiday sales", goal: "purchases", adIds: ["ad1", "ad2"], dailyMaxMinor: 3500, days: 30, why: "Sell the holiday bundle online.", stopRule: "Pause if no purchases after $150." };
async function propose(args: Record<string, unknown>, over: Partial<CaptainProposal> = {}): Promise<string> {
  const p: CaptainProposal = {
    v: 1, action: "launch", sessionId: "s1", messageId: "msg1", createdByUserId: "u1", createdAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 72 * 3_600_000).toISOString(),
    title: "Holiday sales", summary: "summary", consentText: CONSENT, args, checks: {}, currency: "USD", adAccountId: "act_1", ...over,
  };
  return (await f.db.adsEvent.create({ data: { workspaceId: "w1", userId: "u1", name: CAPTAIN_PROPOSAL_EVENT, props: p as never } })).id;
}
const setLimits = (dailyMaxMinor = 10000, monthlyMaxMinor = 200000) =>
  f.db.adsEvent.create({ data: { workspaceId: "w1", userId: "u1", name: CAPTAIN_LIMITS_EVENT, props: { dailyMaxMinor, monthlyMaxMinor, currency: "USD", preapproved: [], setAt: NOW.toISOString(), setByUserId: "u1" } } });
const approve = async (args: Record<string, unknown> = SALES, over: Partial<CaptainProposal> = {}, a = owner()) => {
  const id = await propose(args, over);
  return decideProposal(a, id, { decision: "approve", consentText: over.consentText ?? CONSENT }, deps());
};
const nothingTouched = () => {
  expect(calls.createSalesCampaign).not.toHaveBeenCalled();
  expect(calls.publish).not.toHaveBeenCalled();
  expect(m.delegate).not.toHaveBeenCalled();
  expect(f.mandates).toEqual([]);
  expect(f.named(CAPTAIN_DAILY_MAX_EVENT)).toEqual([]);
};

beforeEach(async () => {
  vi.clearAllMocks();
  f = fakeDb();
  flags = { [CAPTAIN_ACTIONS_FLAG]: true, [CAPTAIN_SALES_FLAG]: true };
  access = "ok";
  pixels = [{ id: "123456789", name: "Shop pixel", lastFiredTime: "2026-12-20T10:00:00Z", unavailable: false }];
  calls.createSalesCampaign.mockResolvedValue("777000111");
  calls.publish.mockResolvedValue({ jobId: "job1", rows: 4 });
  calls.ensureLimit.mockResolvedValue(undefined);
  calls.checkAssets.mockResolvedValue(undefined);
  m.delegate.mockResolvedValue({ id: "del1", dailyBudgetCeilingMinor: 2000, state: "pending" });
  await setLimits();
});

describe("flag off", () => {
  it("refuses exactly as before and changes nothing", async () => {
    flags[CAPTAIN_SALES_FLAG] = false;
    const r = await approve();
    expect(r).toMatchObject({ status: "failed" });
    expect(r.note).toBe("I can't launch purchase campaigns for your account yet, only lead campaigns. Nothing changed.");
    nothingTouched();
  });
});

describe("flag on", () => {
  it("creates a paused sales campaign, hands it to the team, then publishes the picked ads with the pixel (global flag)", async () => {
    const r = await approve();
    expect(r.status).toBe("executed");
    expect(r.note).toMatch(/Sales are not guaranteed\./);
    expect(calls.createSalesCampaign).toHaveBeenCalledWith("w1", "act_1", expect.objectContaining({ spendCapMinor: 3500 * 30 }));
    const max = f.named(CAPTAIN_DAILY_MAX_EVENT);
    expect(max).toHaveLength(1);
    expect(max[0]!.props).toMatchObject({ scope: "campaign", metaCampaignId: "777000111", dailyMaxMinor: 3500, adAccountId: "act_1" });
    expect(f.mandates[0]).toMatchObject({ status: "active", monthlyLimitMinor: 200000, campaignId: null, launchedAt: NOW, authorizationText: AUTH, zips: [] });
    expect(m.delegate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ metaCampaignId: "777000111", dailyBudgetCeiling: 20, keepRunningOnCancel: false }), {}, { consentText: CONSENT });
    expect(calls.ensureLimit).toHaveBeenCalledWith({ workspaceId: "w1", userId: "u1" }, { adAccountId: "act_1", monthlyLimitMinor: 200000 });
    expect(calls.publish).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "r1", adIds: ["ad1", "ad2"], adAccountId: "act_1", pageId: "555", goal: "sales", countries: ["US"] }),
      { workspaceId: "w1", userId: "u1" },
      { totalDailyBudgetMinor: 2000, pixelId: "123456789", spendCapMinor: 105000, campaignId: "777000111" },
    );
    // Order: the campaign's daily max and the hand-over exist before any ad is published.
    expect(m.delegate.mock.invocationCallOrder[0]!).toBeLessThan(calls.publish.mock.invocationCallOrder[0]!);
    expect(f.actions.map((a) => a.kind)).toEqual(expect.arrayContaining(["authorized", "campaign_launched"]));
    expect(f.named(TEAM_EVENTS.launched)[0]!.props).toMatchObject({ goal: "purchases", campaignId: "777000111" });
  });

  it("works for one workspace through sys_ozzy_captain_sales:<workspaceId>, and shares an active team's monthly limit", async () => {
    flags = { [CAPTAIN_ACTIONS_FLAG]: true, [`${CAPTAIN_SALES_FLAG}:w1`]: true };
    f.state.mandate = { status: "active", campaignId: "500", adAccountId: "act_1", currency: "USD", monthlyLimitMinor: 150000, leadEmail: null, privacyUrl: null };
    const consentText = `ok. ${authorizationText({ monthlyLimitMinor: 150000, currency: "USD", adAccountName: "Shop Ads", businessName: "Shop" })}`;
    const r = await approve(SALES, { consentText });
    expect(r.status).toBe("executed");
    expect(f.mandates).toEqual([]); // the existing team authorization is kept, not replaced
    expect(calls.publish).toHaveBeenCalled();
  });

  it("refuses without a paid plan or with publishing off", async () => {
    access = "upgrade";
    expect((await approve()).note).toMatch(/paid Komendly plan/);
    access = "disabled";
    expect((await approve()).note).toMatch(/isn't switched on/);
    nothingTouched();
  });

  it("refuses without a Meta connection or Page", async () => {
    f.state.conn = null;
    expect((await approve()).note).toMatch(/Connect Meta/);
    f.state.conn = { adAccountId: "act_1", pageId: null };
    expect((await approve()).note).toMatch(/Facebook Page/);
    nothingTouched();
  });

  it("refuses without a pixel, says what to do, and asks which one when there are several", async () => {
    pixels = [];
    expect((await approve()).note).toBe(`${NO_PIXEL_REASON} Nothing changed.`);
    pixels = [{ id: "111111", name: "A", lastFiredTime: null, unavailable: false }, { id: "222222", name: "B", lastFiredTime: null, unavailable: false }];
    expect((await approve()).note).toMatch(/2 pixels/);
    expect((await approve({ ...SALES, pixelId: "999999" })).note).toMatch(/isn't a working pixel/);
    nothingTouched();
    expect((await approve({ ...SALES, pixelId: "222222" })).status).toBe("executed");
    expect(calls.publish.mock.calls[0]![2]).toMatchObject({ pixelId: "222222" });
  });

  it("refuses ads that aren't picked, not in the workspace, not finished, or from different packs", async () => {
    expect((await approve({ ...SALES, adIds: ["ad1", "nope"] })).note).toMatch(/isn't in your workspace/);
    f.state.ads[1]!.qcReport = { pass: false };
    expect((await approve()).note).toMatch(/passed quality checks/);
    f.state.ads[1] = { id: "ad2", runId: "r2", status: "ready", qcReport: { pass: true } };
    expect((await approve()).note).toMatch(/different ad packs/);
    expect((await approve({ ...SALES, adIds: [] })).status).toBe("failed");
    nothingTouched();
  });

  it("refuses above the owner's daily maximum, next to other maximums, or a team monthly limit above the owner's", async () => {
    expect((await approve({ ...SALES, dailyMaxMinor: 12000 })).note).toMatch(/above your approved daily maximum/);
    await f.db.adsEvent.create({ data: { workspaceId: "w1", userId: "u1", name: CAPTAIN_DAILY_MAX_EVENT, props: { v: 1, scope: "campaign", adAccountId: "act_1", metaCampaignId: "3001", dailyMaxMinor: 8000, currency: "USD", totalCapMinor: null, proposalId: "p0", setByUserId: "u1", at: NOW.toISOString() } } });
    expect((await approve()).note).toMatch(/go over your approved daily maximum/);
    expect(calls.createSalesCampaign).not.toHaveBeenCalled();
  });

  it("refuses when the team's monthly limit is above the owner's monthly maximum, or the authorization is missing", async () => {
    f.state.mandate = { status: "active", campaignId: "500", adAccountId: "act_1", currency: "USD", monthlyLimitMinor: 300000, leadEmail: null, privacyUrl: null };
    expect((await approve()).note).toMatch(/above your approved monthly maximum/);
    f.state.mandate = null;
    expect((await approve(SALES, { consentText: "I approve. No authorization here." })).note).toMatch(/monthly authorization/);
    nothingTouched();
  });

  it("never runs on Komendly's own account: its own refusal is unchanged", async () => {
    const r = await approve(SALES, { adAccountId: SELF_AD_ACCOUNT.id });
    expect(r.status).toBe("failed");
    expect(r.note).not.toMatch(/only lead campaigns/);
    expect(r.note).toMatch(/Komendly's own purchase campaigns|can't be launched by code/);
    nothingTouched();
  });

  it("a Meta failure creating the campaign leaves nothing behind", async () => {
    calls.createSalesCampaign.mockRejectedValue(new Error("boom"));
    expect((await approve()).note).toMatch(/didn't create the campaign/);
    expect(f.mandates).toEqual([]);
    expect(f.named(CAPTAIN_DAILY_MAX_EVENT)).toEqual([]);
    expect(calls.publish).not.toHaveBeenCalled();
  });
});
