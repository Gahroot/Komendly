import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  members: [] as { workspaceId: string; userId: string; role: string; createdAt: number }[],
  workspaces: {} as Record<string, { id: string; name: string; ownerId: string }>,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    adsWorkspaceMember: {
      findUnique: vi.fn(async ({ where }: { where: { workspaceId_userId: { workspaceId: string; userId: string } } }) => {
        const m = db.members.find((x) => x.workspaceId === where.workspaceId_userId.workspaceId && x.userId === where.workspaceId_userId.userId);
        return m ? { ...m, workspace: db.workspaces[m.workspaceId] } : null;
      }),
      findFirst: vi.fn(async ({ where }: { where: { userId: string } }) => {
        const m = db.members.filter((x) => x.userId === where.userId)[0];
        return m ? { ...m, workspace: db.workspaces[m.workspaceId] } : null;
      }),
    },
  },
}));
const auth = vi.hoisted(() => ({ cookieUser: null as unknown }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(async () => auth.cookieUser), getCookieUser: vi.fn(async () => auth.cookieUser) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn() }));
vi.mock("@/lib/ads/meta/connection", () => ({ publisherForWorkspace: vi.fn(), loadMetaToken: vi.fn() }));

import type { AdsWorkspace, PrismaClient, User } from "@prisma/client";
import { runAsAgent, type AgentContext } from "@/lib/agent-keys/context";
import { isRefusedForApiKey } from "@/lib/agent-keys/policy";
import { AdsHttpError } from "@/lib/ads/workspace";
import type { MetaCampaignSummary } from "@/lib/ads/meta/core/team-graph";
import { authorizationText, TEAM_TERMS_VERSION } from "../contracts";
import { changeDelegation, createDelegation, loadDelegations, type DelegationDeps } from "../delegation-server";
import { requireTeamAccess, type TeamAccess } from "../server";

const NOW = new Date("2026-12-10T12:00:00Z");
const user = { id: "u1", email: "joe@biz.com" } as User;
const ws = { id: "ws1", name: "Joe", ownerId: "u1", adsPlan: "autopilot", subscriptionStatus: "active", suspendedAt: null } as AdsWorkspace;
const access = (role = "owner"): TeamAccess => ({ user, workspace: ws, role });
const camp = (over: Partial<MetaCampaignSummary> = {}): MetaCampaignSummary => ({ id: "120210000000001", name: "Spring promo", status: "ACTIVE", effectiveStatus: "ACTIVE", objective: "OUTCOME_LEADS", accountId: "1", dailyBudgetMinor: 2500, lifetimeBudgetMinor: null, spendCapMinor: null, createdTime: null, ...over });

function fakeDb(o: { mandate?: Record<string, unknown> | null; rows?: Array<Record<string, unknown>> } = {}) {
  const rows = o.rows ?? [];
  const actions: unknown[] = [];
  const mandate = o.mandate === undefined
    ? { status: "active", monthlyLimitMinor: 60000, currency: "USD", adAccountId: "act_1", campaignId: "99999", authorizationText: authorizationText({ monthlyLimitMinor: 60000, currency: "USD", adAccountName: "Joe Ads", businessName: "Joe" }), termsVersion: TEAM_TERMS_VERSION }
    : o.mandate;
  const key = (w: { workspaceId_metaCampaignId: { workspaceId: string; metaCampaignId: string } }) => rows.find((r) => r.workspaceId === w.workspaceId_metaCampaignId.workspaceId && r.metaCampaignId === w.workspaceId_metaCampaignId.metaCampaignId) ?? null;
  const d = {
    marketingMandate: { findUnique: vi.fn(async () => mandate) },
    brandProfile: { findFirst: vi.fn(async () => ({ name: "Joe" })) },
    marketingDelegation: {
      findMany: vi.fn(async () => rows),
      findUnique: vi.fn(async (a: { where: Parameters<typeof key>[0] }) => key(a.where)),
      findFirst: vi.fn(async (a: { where: { id: string; workspaceId: string } }) => rows.find((r) => r.id === a.where.id && r.workspaceId === a.where.workspaceId) ?? null),
      upsert: vi.fn(async (a: { where: Parameters<typeof key>[0]; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const found = key(a.where);
        if (found) { Object.assign(found, a.update); return found; }
        const r = { id: `d${rows.length + 1}`, revokedAt: null, ...a.create };
        rows.push(r);
        return r;
      }),
      update: vi.fn(async (a: { where: { id: string }; data: Record<string, unknown> }) => { const r = rows.find((x) => x.id === a.where.id)!; Object.assign(r, a.data); return r; }),
    },
    marketingAction: { create: vi.fn(async (a: { data: unknown }) => { actions.push(a.data); return a.data; }) },
  };
  return { db: d as unknown as PrismaClient, rows, actions };
}
const deps = (db: PrismaClient, c: MetaCampaignSummary | Error = camp()): Partial<DelegationDeps> => ({
  db, now: () => NOW,
  campaign: async () => { if (c instanceof Error) throw c; return c; },
  campaigns: async () => [camp(), camp({ id: "99999", name: "Komendly's" }), camp({ id: "777", name: "Lifetime", dailyBudgetMinor: null, lifetimeBudgetMinor: 90000 })],
});
const body = { metaCampaignId: "120210000000001", dailyBudgetCeiling: 15, agreed: true };

beforeEach(() => {
  db.workspaces = { ws1: { id: "ws1", name: "Joe", ownerId: "u1" } };
  db.members = [{ workspaceId: "ws1", userId: "u1", role: "owner", createdAt: 1 }];
  auth.cookieUser = user;
});

describe("only a signed-in human can delegate", () => {
  const agent: AgentContext = { user, keyId: "k1", via: "mcp", auth: "key" };
  it("an API key / assistant is refused by requireTeamAccess({ human: true })", async () => {
    const e = await runAsAgent(agent, () => requireTeamAccess({ human: true })).catch((x) => x);
    expect(e).toBeInstanceOf(AdsHttpError);
    expect(e).toMatchObject({ status: 403, code: "api_key_refused" });
  });
  it("a person with a session passes", async () => {
    expect((await requireTeamAccess({ human: true })).workspace.id).toBe("ws1");
  });
  it("the route sits under the bearer-key refusal in the middleware policy", () => {
    expect(isRefusedForApiKey("/api/ads/team/authorize/delegations")).toBe(true);
  });
  it("members who aren't the owner can't delegate or take back", async () => {
    const { db: d } = fakeDb();
    await expect(createDelegation(access("member"), body, deps(d))).rejects.toMatchObject({ status: 403, code: "owner_only" });
    await expect(changeDelegation(access("member"), "d1", { action: "revoke" }, deps(d))).rejects.toMatchObject({ status: 403 });
  });
});

describe("createDelegation", () => {
  it("stores the exact consent text, version, user, time, ceiling and the pause-on-cancel default", async () => {
    const f = fakeDb();
    const v = await createDelegation(access(), body, deps(f.db));
    expect(v).toMatchObject({ metaCampaignId: "120210000000001", status: "active", state: "pending", dailyBudgetCeilingMinor: 1500, keepRunningOnCancel: false });
    expect(f.rows[0]).toMatchObject({ workspaceId: "ws1", consentedByUserId: "u1", consentedAt: NOW, consentVersion: expect.any(String), adAccountId: "act_1" });
    expect(String(f.rows[0]!.consentText)).toContain("Spring promo");
    expect(f.actions[0]).toMatchObject({ kind: "delegated" });
  });
  it("refuses a campaign from another ad account, the team's own campaign, lifetime budgets and a ceiling above the monthly limit", async () => {
    const f = fakeDb();
    await expect(createDelegation(access(), body, deps(f.db, camp({ accountId: "2" })))).rejects.toMatchObject({ code: "wrong_account" });
    await expect(createDelegation(access(), { ...body, metaCampaignId: "99999" }, deps(f.db, camp({ id: "99999" })))).rejects.toMatchObject({ code: "not_eligible" });
    await expect(createDelegation(access(), body, deps(f.db, camp({ dailyBudgetMinor: null, lifetimeBudgetMinor: 5000 })))).rejects.toMatchObject({ code: "not_eligible" });
    await expect(createDelegation(access(), { ...body, dailyBudgetCeiling: 500 }, deps(f.db))).rejects.toMatchObject({ code: "ceiling_too_high" });
    expect(f.rows).toHaveLength(0);
  });
  it("needs a hired, active team, Growth Autopilot plan, an agreement, and unchanged consent text", async () => {
    await expect(createDelegation(access(), body, deps(fakeDb({ mandate: null }).db))).rejects.toMatchObject({ code: "not_hired" });
    await expect(createDelegation(access(), body, deps(fakeDb({ mandate: { status: "paused", monthlyLimitMinor: 60000, currency: "USD", adAccountId: "act_1", authorizationText: "" } }).db))).rejects.toMatchObject({ code: "not_active" });
    const agErr = await createDelegation({ user, workspace: { ...ws, adsPlan: "agency" } as AdsWorkspace, role: "owner" }, body, deps(fakeDb().db)).catch((e) => e);
    expect(agErr).toMatchObject({ status: 402, code: "needs_plan" });
    expect((agErr as Error).message).not.toMatch(/Agency/i);
    const f = fakeDb();
    await expect(createDelegation(access(), { ...body, agreed: false }, deps(f.db))).rejects.toMatchObject({ status: 400 });
    await expect(createDelegation(access(), { ...body, consentText: "something else" }, deps(f.db))).rejects.toMatchObject({ code: "text_changed" });
  });
  it("refuses a non-2-decimal account currency", async () => {
    const f = fakeDb({ mandate: { status: "active", monthlyLimitMinor: 600000, currency: "JPY", adAccountId: "act_1", campaignId: null, authorizationText: "" } });
    await expect(createDelegation(access(), body, deps(f.db))).rejects.toMatchObject({ code: "currency_unsupported" });
  });
  it("won't delegate the same campaign twice, but re-activates a revoked one", async () => {
    const f = fakeDb();
    await createDelegation(access(), body, deps(f.db));
    await expect(createDelegation(access(), body, deps(f.db))).rejects.toMatchObject({ code: "not_eligible" });
    Object.assign(f.rows[0]!, { status: "revoked", revokedAt: NOW });
    expect(await createDelegation(access(), { ...body, keepRunningOnCancel: true }, deps(f.db))).toMatchObject({ status: "active", keepRunningOnCancel: true, revokedAt: null });
    expect(f.rows).toHaveLength(1);
  });
});

describe("changeDelegation", () => {
  it("revoke only requests it: the engine pauses first, then marks it revoked", async () => {
    const f = fakeDb();
    await createDelegation(access(), body, deps(f.db));
    const v = await changeDelegation(access(), "d1", { action: "revoke" }, deps(f.db));
    expect(v.status).toBe("revoking");
    expect(f.rows[0]).toMatchObject({ status: "revoking", revokedByUserId: "u1" });
    expect(f.rows[0]!.revokedAt ?? null).toBeNull();
  });
  it("keep-running toggle stores a fresh consent text; unknown delegations 404", async () => {
    const f = fakeDb();
    await createDelegation(access(), body, deps(f.db));
    const before = f.rows[0]!.consentText;
    await changeDelegation(access(), "d1", { action: "keep_running", keepRunningOnCancel: true }, deps(f.db));
    expect(f.rows[0]).toMatchObject({ keepRunningOnCancel: true });
    expect(f.rows[0]!.consentText).not.toBe(before);
    await expect(changeDelegation(access(), "nope", { action: "revoke" }, deps(f.db))).rejects.toMatchObject({ status: 404 });
  });
});

describe("loadDelegations", () => {
  it("marks the team's own, lifetime-budget and already delegated campaigns as not eligible; members see no candidates", async () => {
    const f = fakeDb();
    await createDelegation(access(), body, deps(f.db));
    const r = await loadDelegations(access(), deps(f.db));
    expect(r.candidates!.map((c) => [c.id, c.eligible])).toEqual([["120210000000001", false], ["99999", false], ["777", false]]);
    expect((await loadDelegations(access("member"), deps(f.db))).candidates).toBeNull();
  });
});
