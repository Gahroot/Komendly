// Captain web server (src/lib/captain/server.ts): who may decide, when a proposal can be decided, and what approval re-checks.
// Prisma, Meta and the team/delegation helpers are mocked: no network, no database.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import {
  CAPTAIN_ACTIONS_FLAG, CAPTAIN_DECISION_EVENT, CAPTAIN_FOLLOWUP_EVENT, CAPTAIN_LIMITS_EVENT, CAPTAIN_PROPOSAL_EVENT, type CaptainProposal,
} from "../contracts";
import { CAPTAIN_DAILY_MAX_EVENT } from "@/lib/ads/team/captain-max";
import { parseSelfMandate, SELF_AD_ACCOUNT, SELF_MANDATE_EVENT } from "@/lib/exec/komendly-self";
import { EXEC_AUTHORITY } from "@/lib/exec/authority-defaults";

const m = vi.hoisted(() => ({
  cookieUser: vi.fn(), agent: vi.fn(), authorization: { value: null as string | null }, workspace: vi.fn(), loadToken: vi.fn(),
  authorize: vi.fn(), delegate: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ getCookieUser: m.cookieUser, getCurrentUser: m.cookieUser }));
vi.mock("@/lib/agent-keys/context", () => ({ currentAgent: m.agent }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(m.authorization.value ? { authorization: m.authorization.value } : {}) }));
vi.mock("@/lib/ads/workspace", async (orig) => ({ ...(await orig<typeof import("@/lib/ads/workspace")>()), getOrCreateWorkspace: m.workspace }));
vi.mock("@/lib/ads/meta/connection", () => ({ loadMetaToken: m.loadToken }));
vi.mock("@/lib/ads/team/server", () => ({ authorizeTeam: m.authorize }));
vi.mock("@/lib/ads/team/delegation-server", () => ({ createDelegation: m.delegate }));

import { decideProposal, requireCaptainOwner, routesToCaptain, type CaptainDeps } from "../server";

const NOW = new Date("2026-12-17T15:00:00Z");
const CONSENT = "I approve exactly this. Results are not guaranteed.";
type Row = { id: string; seq: number; workspaceId: string | null; userId?: string | null; name: string; props: Record<string, unknown>; createdAt: Date };

function fakeDb() {
  const events: Row[] = [];
  const actions: Array<Record<string, unknown>> = [];
  let seq = 0;
  const state = {
    mandate: { status: "active", adAccountId: "act_1", currency: "USD", campaignId: null as string | null, leadEmail: "o@roof.example", privacyUrl: null },
    conn: { adAccountId: "act_1", pageId: "555" } as { adAccountId: string | null; pageId: string | null } | null,
    delegations: [{ id: "d1", workspaceId: "w1", metaCampaignId: "3001", adAccountId: "act_1", status: "active", dailyBudgetCeilingMinor: 5000, consentedAt: new Date("2026-12-01") }],
    adIds: ["ad1", "ad2"],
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
        const row: Row = { id: `ev${seq}`, seq, ...data, createdAt: data.createdAt ?? new Date(NOW.getTime() + seq) } as Row;
        events.push(row);
        return row;
      }),
    },
    marketingAction: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        await Promise.resolve(); // let a concurrent request interleave
        if (data.dedupeKey && actions.some((a) => a.dedupeKey === data.dedupeKey)) throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" });
        actions.push(data);
        return data;
      }),
      upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => { actions.push(create); return create; }),
    },
    marketingMandate: { findUnique: vi.fn(async () => state.mandate) },
    metaConnection: { findUnique: vi.fn(async () => state.conn) },
    marketingDelegation: { findFirst: vi.fn(async ({ where }: { where: { metaCampaignId: string; status: string } }) => state.delegations.find((d) => d.metaCampaignId === where.metaCampaignId && d.status === where.status) ?? null) },
    ad: { count: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => state.adIds.includes(id)).length) },
  };
  return { db, events, actions, state, named: (n: string) => events.filter((e) => e.name === n) };
}

let f: ReturnType<typeof fakeDb>;
let flags: Record<string, boolean>;
let clock: Date;
let accountCurrency = "USD";
const workspace = (over: Record<string, unknown> = {}) => ({ id: "w1", ownerId: "u1", adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null, ...over });
const access = (over: Record<string, unknown> = {}) => ({ user: { id: "u1", email: "o@roof.example" }, workspace: workspace(over), role: "owner" }) as never;
const deps = (): Partial<CaptainDeps> => ({
  db: f.db as never, now: () => clock, flag: async (k) => !!flags[k],
  campaign: async (_w, id) => ({ id, name: "Spring", status: "ACTIVE", effectiveStatus: "ACTIVE", objective: "OUTCOME_LEADS", accountId: "1", dailyBudgetMinor: 3000, lifetimeBudgetMinor: null, spendCapMinor: null, createdTime: null }),
  accountCurrency: async () => accountCurrency,
  authorize: m.authorize, delegate: m.delegate,
});
async function propose(action: CaptainProposal["action"], args: Record<string, unknown>, over: Partial<CaptainProposal> = {}): Promise<string> {
  const p: CaptainProposal = {
    v: 1, action, sessionId: "s1", messageId: "msg1", createdByUserId: "u1", createdAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 72 * 3_600_000).toISOString(),
    title: `Do ${action}`, summary: "summary", consentText: CONSENT, args, checks: {}, currency: "USD", adAccountId: "act_1", ...over,
  };
  return (await f.db.adsEvent.create({ data: { workspaceId: "w1", userId: "u1", name: CAPTAIN_PROPOSAL_EVENT, props: p as never } })).id;
}
const setLimits = (dailyMaxMinor = 10000, currency = "USD") =>
  f.db.adsEvent.create({ data: { workspaceId: "w1", userId: "u1", name: CAPTAIN_LIMITS_EVENT, props: { dailyMaxMinor, monthlyMaxMinor: 200000, currency, preapproved: [], setAt: NOW.toISOString(), setByUserId: "u1" } } });
const approve = (id: string, a = access(), consentText = CONSENT) => decideProposal(a, id, { decision: "approve", consentText }, deps());
const decline = (id: string) => decideProposal(access(), id, { decision: "decline", consentText: CONSENT }, deps());
const LIMITS = { dailyMaxMinor: 5000, monthlyMaxMinor: 100000, why: "Keep spend predictable for now." };
const DELEGATE = { metaCampaignId: "3001", dailyMaxMinor: 3500, why: "Owner wants Ozzy to watch it." };
const LAUNCH = { title: "Roof leads", goal: "leads", adIds: ["ad1"], dailyMaxMinor: 3500, days: 30, area: "94110 94114", why: "Leads in the service area.", stopRule: "Pause if no leads after $150." };

beforeEach(() => {
  vi.clearAllMocks();
  f = fakeDb();
  flags = { [CAPTAIN_ACTIONS_FLAG]: true };
  clock = NOW;
  accountCurrency = "USD";
  m.authorization.value = null;
  m.agent.mockReturnValue(null);
  m.cookieUser.mockResolvedValue({ id: "u1" });
  m.workspace.mockResolvedValue(workspace());
  m.delegate.mockResolvedValue({ id: "del1", dailyBudgetCeilingMinor: 2000, state: "pending" });
  m.authorize.mockResolvedValue({ status: "active", currency: "USD" });
});

describe("requireCaptainOwner / routesToCaptain", () => {
  it("refuses Bearer / agent-key requests before reading the cookie", async () => {
    m.authorization.value = "Bearer kmd_abc";
    await expect(requireCaptainOwner()).rejects.toMatchObject({ status: 403, code: "api_key_refused" });
    m.authorization.value = null;
    m.agent.mockReturnValue({ user: { id: "u1" }, keyId: "k1", via: "mcp" });
    await expect(requireCaptainOwner()).rejects.toMatchObject({ status: 403, code: "api_key_refused" });
    expect(m.cookieUser).not.toHaveBeenCalled();
    m.agent.mockReturnValue(null);
    const base = { user: { id: "u1" }, workspace: { ownerId: "u1" }, hasText: true, uploads: 0, retry: false };
    expect(await routesToCaptain({ ...base, authorization: "Bearer kmd_abc" }, { flag: async () => true })).toBe(false);
    expect(await routesToCaptain({ ...base, authorization: null }, { flag: async () => true })).toBe(true);
    expect(await routesToCaptain({ ...base, authorization: null }, { flag: async () => { throw new Error("db down"); } })).toBe(false);
  });
  it("refuses a non-owner and a suspended workspace; the owner gets role owner", async () => {
    m.cookieUser.mockResolvedValueOnce(null);
    await expect(requireCaptainOwner()).rejects.toMatchObject({ status: 401 });
    m.cookieUser.mockResolvedValueOnce({ id: "u2" });
    await expect(requireCaptainOwner()).rejects.toMatchObject({ status: 403, code: "owner_only" });
    m.workspace.mockResolvedValueOnce(workspace({ suspendedAt: new Date() }));
    await expect(requireCaptainOwner()).rejects.toMatchObject({ status: 403, code: "suspended" });
    await expect(requireCaptainOwner()).resolves.toMatchObject({ role: "owner", user: { id: "u1" } });
  });
  it("decideProposal itself refuses a member or another user's workspace", async () => {
    const id = await propose("limits", LIMITS);
    await expect(decideProposal({ ...(access() as object), role: "member" } as never, id, { decision: "approve", consentText: CONSENT }, deps())).rejects.toMatchObject({ status: 403 });
    await expect(decideProposal({ ...(access() as object), user: { id: "u2" } } as never, id, { decision: "approve", consentText: CONSENT }, deps())).rejects.toMatchObject({ status: 403 });
    expect(f.actions).toEqual([]);
  });
});

describe("decideProposal: when a proposal can be decided", () => {
  it("refuses an expired proposal", async () => {
    const id = await propose("limits", LIMITS);
    clock = new Date(NOW.getTime() + 73 * 3_600_000);
    await expect(approve(id)).rejects.toMatchObject({ status: 409, code: "proposal_expired" });
    expect(f.actions).toEqual([]);
    expect(f.named(CAPTAIN_LIMITS_EVENT)).toEqual([]);
  });
  it("refuses a declined or already executed proposal", async () => {
    const a = await propose("limits", LIMITS);
    await expect(decline(a)).resolves.toMatchObject({ status: "declined" });
    await expect(approve(a)).rejects.toMatchObject({ status: 409, code: "proposal_declined" });
    const b = await propose("limits", LIMITS);
    await expect(approve(b)).resolves.toMatchObject({ status: "executed" });
    await expect(approve(b)).rejects.toMatchObject({ status: 409, code: "proposal_executed" });
    await expect(decline(b)).rejects.toMatchObject({ status: 409 });
    expect(f.named(CAPTAIN_LIMITS_EVENT)).toHaveLength(1);
  });
  it("double approve (two tabs at once) executes once", async () => {
    const id = await propose("delegate", DELEGATE);
    await setLimits();
    const r = await Promise.allSettled([approve(id), approve(id)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(r.find((x) => x.status === "rejected")).toMatchObject({ reason: { status: 409, code: "already_decided" } });
    expect(m.delegate).toHaveBeenCalledTimes(1);
    expect(f.named(CAPTAIN_DAILY_MAX_EVENT)).toHaveLength(1);
  });
  it("refuses a consentText that differs from the stored text", async () => {
    const id = await propose("limits", LIMITS);
    await expect(approve(id, access(), `${CONSENT} `)).rejects.toMatchObject({ status: 409, code: "consent_mismatch" });
    await expect(decideProposal(access(), id, { decision: "approve" }, deps())).rejects.toMatchObject({ status: 400 });
    expect(f.actions).toEqual([]);
  });
  it("refuses approval while the actions kill flag is engaged (off), but a decline still records", async () => {
    flags[CAPTAIN_ACTIONS_FLAG] = false;
    const id = await propose("limits", LIMITS);
    await expect(approve(id)).rejects.toMatchObject({ status: 409, code: "actions_paused" });
    expect(f.named(CAPTAIN_LIMITS_EVENT)).toEqual([]);
    await expect(decline(id)).resolves.toMatchObject({ status: "declined" });
  });
});

describe("decideProposal: approval re-validates everything", () => {
  const failed = async (id: string, a = access()) => {
    const r = await approve(id, a);
    expect(r.status).toBe("failed");
    expect(r.note).toContain("Nothing changed");
    expect(m.delegate).not.toHaveBeenCalled();
    expect(m.authorize).not.toHaveBeenCalled();
    expect(f.named(CAPTAIN_DAILY_MAX_EVENT)).toEqual([]);
    return r.note!;
  };
  it("plan: a lapsed or non-self-managing plan fails", async () => {
    await setLimits();
    expect(await failed(await propose("delegate", DELEGATE), access({ subscriptionStatus: "canceled" }))).toMatch(/plan/);
    expect(await failed(await propose("delegate", DELEGATE), access({ adsPlan: "starter" }))).toMatch(/plan/);
  });
  it("connection, account and currency", async () => {
    await setLimits();
    f.state.conn = null;
    expect(await failed(await propose("delegate", DELEGATE))).toMatch(/Meta isn't connected/);
    f.state.conn = { adAccountId: "act_1", pageId: "555" };
    expect(await failed(await propose("delegate", DELEGATE, { adAccountId: "act_2" }))).toMatch(/different ad account/);
    f.state.mandate.currency = "EUR";
    expect(await failed(await propose("delegate", DELEGATE))).toMatch(/billed in EUR/);
  });
  it("owner limits: missing, other currency, or this maximum above them", async () => {
    expect(await failed(await propose("delegate", DELEGATE))).toMatch(/haven't approved spending limits/);
    await setLimits(10000, "CAD");
    expect(await failed(await propose("delegate", DELEGATE))).toMatch(/CAD/);
    await setLimits(3000);
    expect(await failed(await propose("delegate", DELEGATE))).toMatch(/above your approved daily maximum/);
  });
  it("hardDailyPlan: a maximum below Meta's floor after the overspend allowance fails", async () => {
    await setLimits();
    expect(await failed(await propose("delegate", { ...DELEGATE, dailyMaxMinor: 170 }))).toMatch(/below what Meta lets/);
    expect(await failed(await propose("launch", { ...LAUNCH, days: 91 }))).toMatch(/didn't check out/);
  });
  it("a change on a campaign that isn't delegated is refused without touching anything", async () => {
    await setLimits();
    const note = await failed(await propose("change", { metaCampaignId: "3002", change: "set_daily_max", dailyMaxMinor: 3000, why: "Lower the daily spend." }));
    expect(note).toMatch(/isn't handed to Ozzy/);
    expect(f.db.marketingAction.upsert).not.toHaveBeenCalled();
  });
  it("a valid delegate writes the daily-max record before delegating", async () => {
    await setLimits();
    const r = await approve(await propose("delegate", DELEGATE));
    expect(r.status).toBe("executed");
    expect(f.named(CAPTAIN_DAILY_MAX_EVENT)[0]!.props).toMatchObject({ scope: "campaign", metaCampaignId: "3001", dailyMaxMinor: 3500, adAccountId: "act_1" });
    expect(m.delegate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ metaCampaignId: "3001", dailyBudgetCeiling: Math.floor(3500 / 1.75) / 100 }), {}, { consentText: CONSENT });
    const maxWrite = f.db.adsEvent.create.mock.calls.findIndex(([c]) => c.data.name === CAPTAIN_DAILY_MAX_EVENT);
    expect(f.db.adsEvent.create.mock.invocationCallOrder[maxWrite]!).toBeLessThan(m.delegate.mock.invocationCallOrder[0]!);
  });
});

describe("decideProposal: results", () => {
  it("a limits approval writes CAPTAIN_LIMITS_EVENT with the approved numbers", async () => {
    const id = await propose("limits", LIMITS);
    expect(await approve(id)).toMatchObject({ status: "executed" });
    expect(f.named(CAPTAIN_LIMITS_EVENT)).toEqual([expect.objectContaining({ userId: "u1", props: expect.objectContaining({ dailyMaxMinor: 5000, monthlyMaxMinor: 100000, currency: "USD", setByUserId: "u1", proposalId: id }) })]);
  });
  it("a purchase launch fails closed with an honest reason (no code-level spending authority)", async () => {
    expect(EXEC_AUTHORITY.metaSpendCents).toBe(0);
    await setLimits();
    const selfMandate = { status: "active", objective: "paid_signups_purchases", adAccountId: SELF_AD_ACCOUNT.id, adAccountName: SELF_AD_ACCOUNT.name, workspaceId: null, dailyCapCents: 1000, setBy: "founder", setAt: NOW.toISOString(), note: null };
    expect(parseSelfMandate(selfMandate)).not.toBeNull();
    await f.db.adsEvent.create({ data: { workspaceId: null, name: SELF_MANDATE_EVENT, props: selfMandate } });
    const own = await approve(await propose("launch", { ...LAUNCH, goal: "purchases" }, { adAccountId: SELF_AD_ACCOUNT.id }));
    expect(own).toMatchObject({ status: "failed" });
    expect(own.note).toContain("EXEC_AUTHORITY.metaSpendCents is 0");
    const theirs = await approve(await propose("launch", { ...LAUNCH, goal: "purchases" }));
    expect(theirs.note).toMatch(/only lead campaigns/);
    expect(m.authorize).not.toHaveBeenCalled();
    expect(f.named(CAPTAIN_DAILY_MAX_EVENT)).toEqual([]);
  });
  it("a lead launch writes the mandate daily max (with the lifetime backstop) and authorizes as self-service", async () => {
    await setLimits();
    f.state.mandate.status = "stopped";
    const text = "I authorize Komendly to spend up to $1,050.00 a month. Results are not guaranteed.";
    const r = await approve(await propose("launch", LAUNCH, { consentText: text }), access(), text);
    expect(r.status).toBe("executed");
    expect(f.named(CAPTAIN_DAILY_MAX_EVENT)[0]!.props).toMatchObject({ scope: "mandate", dailyMaxMinor: 3500, totalCapMinor: 3500 * 30 });
    expect(m.authorize).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ zips: ["94110", "94114"], agreed: true }), {}, { selfService: true });
  });
  it("a lead launch in the wrong currency is refused before any record or mandate is written", async () => {
    await setLimits();
    f.state.mandate.status = "stopped";
    accountCurrency = "CAD";
    const text = "I authorize Komendly to spend up to $1,050.00 a month. Results are not guaranteed.";
    const r = await approve(await propose("launch", LAUNCH, { consentText: text }), access(), text);
    expect(r.status).toBe("failed");
    expect(r.note).toMatch(/billed in CAD/);
    expect(f.named(CAPTAIN_DAILY_MAX_EVENT)).toEqual([]);
    expect(m.authorize).not.toHaveBeenCalled();
  });
  it("every approval decision writes the CAPTAIN_FOLLOWUP_EVENT for the chat, executed or failed", async () => {
    const ok = await propose("limits", LIMITS);
    await approve(ok);
    const bad = await propose("delegate", DELEGATE, { adAccountId: "act_2" });
    await approve(bad);
    const fu = f.named(CAPTAIN_FOLLOWUP_EVENT).map((e) => e.props);
    expect(fu).toEqual([
      expect.objectContaining({ kind: "proposal_done", sessionId: "s1", ref: ok, postedMessageId: null }),
      expect.objectContaining({ kind: "proposal_done", sessionId: "s1", ref: bad, postedMessageId: null }),
    ]);
    const statuses = f.named(CAPTAIN_DECISION_EVENT).map((e) => [e.props.proposalId, e.props.status]);
    expect(statuses).toEqual([[ok, "approved"], [ok, "executed"], [bad, "approved"], [bad, "failed"]]);
  });
});

describe("canary and video chats", () => {
  const base = { user: { id: "u1" }, workspace: { ownerId: "u1" }, hasText: true, uploads: 0, retry: false, authorization: null };
  const flags = (on: Record<string, boolean>) => async (k: string) => on[k] === true;
  it("admins-only flag routes platform admins only; the everyone flag routes all owners", async () => {
    expect(await routesToCaptain(base, { flag: flags({ sys_ozzy_captain_admins: true }) })).toBe(false);
    expect(await routesToCaptain({ ...base, user: { id: "u1", isAdmin: true } }, { flag: flags({ sys_ozzy_captain_admins: true }) })).toBe(true);
    expect(await routesToCaptain(base, { flag: flags({ sys_ozzy_captain: true }) })).toBe(true);
    expect(await routesToCaptain({ ...base, user: { id: "u1", isAdmin: true } }, { flag: flags({}) })).toBe(false);
  });
  it("a chat with video work stays on the video path (and an unreadable check is treated as video)", async () => {
    const on = flags({ sys_ozzy_captain: true });
    expect(await routesToCaptain({ ...base, sessionId: "s1" }, { flag: on, videoChat: async () => true })).toBe(false);
    expect(await routesToCaptain({ ...base, sessionId: "s1" }, { flag: on, videoChat: async () => false })).toBe(true);
    expect(await routesToCaptain({ ...base, sessionId: "s1" }, { flag: on, videoChat: async () => { throw new Error("db"); } })).toBe(false);
  });
});
