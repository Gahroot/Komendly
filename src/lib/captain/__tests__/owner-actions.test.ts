// Captain owner actions on Approve (src/lib/captain/server.ts): credit-paid ad pack, pause, turn existing ads on.
// Meta is a writable in-memory fake Graph (every POST recorded); Prisma is an in-memory fake. No network, no database.
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  APP_PAGES, CAPTAIN_ACTIONS_FLAG, CAPTAIN_DECISION_EVENT, CAPTAIN_FOLLOWUP_EVENT, CAPTAIN_LIMITS_EVENT, CAPTAIN_PROPOSAL_EVENT, pickOwnBusiness, type CaptainProposal,
} from "../contracts";
import { CAPTAIN_DAILY_MAX_EVENT, CAPTAIN_MONITOR_TERMS, isSalesOnlyMandate } from "@/lib/ads/team/captain-max";
import { GraphClient } from "@/lib/ads/meta/core/graph-publisher";
import { readCampaignTree } from "@/lib/ads/meta/core/live";
import { planTurnOn, turnOnFingerprint } from "@/lib/ads/team/turn-on";
import { AdsHttpError } from "@/lib/ads/workspace";

const m = vi.hoisted(() => ({ delegate: vi.fn(), startRun: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ getCookieUser: vi.fn(), getCurrentUser: vi.fn() }));
vi.mock("@/lib/agent-keys/context", () => ({ currentAgent: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/ads/meta/connection", () => ({ loadMetaToken: vi.fn() }));
vi.mock("@/lib/ads/team/server", () => ({ authorizeTeam: vi.fn() }));
vi.mock("@/lib/ads/team/delegation-server", () => ({ createDelegation: m.delegate }));
vi.mock("@/lib/ads/run-start", () => ({ startRun: m.startRun }));

import { decideProposal, type CaptainDeps } from "../server";

const NOW = new Date("2026-12-17T15:00:00Z");
type Row = { id: string; seq: number; workspaceId: string | null; userId?: string | null; name: string; props: Record<string, unknown>; createdAt: Date; runId?: string };

// ---------- fake Meta Graph (reads + writes) ----------
type Obj = Record<string, string | undefined> & { id: string };
function fakeMeta(objs: Obj[], o: { failPost?: (id: string, params: URLSearchParams) => boolean; ignorePost?: (id: string) => boolean } = {}) {
  const byId = new Map(objs.map((x) => [x.id, { ...x }]));
  const posts: Array<{ id: string; params: Record<string, string> }> = [];
  const fetch = async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const p = url.pathname.replace(/^\/v\d+\.\d+\/?/, "");
    if (init?.method === "POST") {
      const params = new URLSearchParams(String(init.body));
      posts.push({ id: p, params: Object.fromEntries(params) });
      if (o.failPost?.(p, params)) return Response.json({ error: { message: "Meta says no" } }, { status: 400 });
      const x = byId.get(p);
      if (!x) return Response.json({ error: { message: "unknown object" } }, { status: 400 });
      if (!o.ignorePost?.(p)) {
        if (params.get("status")) { x.status = params.get("status")!; x.effective_status = params.get("status")!; }
        if (params.get("daily_budget")) x.daily_budget = params.get("daily_budget")!;
      }
      return Response.json({ success: true });
    }
    const [a, b] = p.split("/");
    if (b === "adsets") return Response.json({ data: [...byId.values()].filter((x) => x.kind === "adset" && x.campaign_id === a) });
    if (b === "ads") return Response.json({ data: [...byId.values()].filter((x) => x.kind === "ad" && x.campaign_id === a) });
    if (a!.startsWith("act_")) return Response.json({ id: a, currency: "USD", name: "Acct", timezone_name: "UTC" });
    const x = byId.get(a!);
    return x ? Response.json(x) : Response.json({ error: { message: "unknown object" } }, { status: 400 });
  };
  return { graph: new GraphClient({ accessToken: "t", fetch }), posts, byId };
}
const objs = (): Obj[] => [
  { id: "500", kind: "campaign", name: "Sales - testimonials", status: "PAUSED", effective_status: "PAUSED", objective: "OUTCOME_SALES", account_id: "1", daily_budget: "5000" },
  { id: "510", kind: "adset", name: "Broad", campaign_id: "500", account_id: "1", status: "PAUSED", effective_status: "PAUSED" },
  { id: "520", kind: "adset", name: "Old test", campaign_id: "500", account_id: "1", status: "ACTIVE", effective_status: "CAMPAIGN_PAUSED" },
  { id: "511", kind: "ad", name: "Max A tall", adset_id: "510", campaign_id: "500", account_id: "1", status: "PAUSED", effective_status: "PAUSED" },
  { id: "512", kind: "ad", name: "Max B tall", adset_id: "510", campaign_id: "500", account_id: "1", status: "PAUSED", effective_status: "PAUSED" },
  { id: "513", kind: "ad", name: "Old static", adset_id: "510", campaign_id: "500", account_id: "1", status: "ACTIVE", effective_status: "CAMPAIGN_PAUSED" },
  { id: "521", kind: "ad", name: "Old test ad", adset_id: "520", campaign_id: "500", account_id: "1", status: "ACTIVE", effective_status: "CAMPAIGN_PAUSED" },
  { id: "900", kind: "campaign", name: "Elsewhere", status: "ACTIVE", effective_status: "ACTIVE", account_id: "2" },
];

// ---------- fake Prisma ----------
function fakeDb() {
  const events: Row[] = [];
  let seq = 0;
  const state = {
    mandate: null as Record<string, unknown> | null,
    conn: { adAccountId: "act_1", pageId: "555" } as { adAccountId: string | null; pageId: string | null } | null,
    delegations: [] as Array<{ id: string; metaCampaignId: string; status: string }>,
    actions: [] as Array<Record<string, unknown>>,
  };
  const match = (e: Row, w: Record<string, unknown>) => (w.id === undefined || e.id === w.id) && (w.workspaceId === undefined || e.workspaceId === w.workspaceId) && (w.name === undefined || e.name === w.name);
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
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { state.actions.push(data); return data; }),
      upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => create),
    },
    marketingMandate: {
      findUnique: vi.fn(async () => state.mandate),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { state.mandate = data; return data; }),
    },
    metaConnection: { findUnique: vi.fn(async () => state.conn) },
    marketingDelegation: { findFirst: vi.fn(async ({ where }: { where: { metaCampaignId: string; status: string } }) => state.delegations.find((d) => d.metaCampaignId === where.metaCampaignId && d.status === where.status) ?? null) },
  };
  return { db, events, state, named: (n: string) => events.filter((e) => e.name === n) };
}

let f: ReturnType<typeof fakeDb>;
let meta: ReturnType<typeof fakeMeta>;
let flags: Record<string, boolean>;
const workspace = (over: Record<string, unknown> = {}) => ({ id: "w1", ownerId: "u1", adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null, unlimitedUntil: null, creditBalance: 99_000, ...over });
const access = (over: Record<string, unknown> = {}) => ({ user: { id: "u1", email: "o@komendly.com" }, workspace: workspace(over), role: "owner" }) as never;
const FP = { ip: "1.2.3.4", deviceId: "dev", userAgent: "ua" };
const deps = (): Partial<CaptainDeps> => ({
  db: f.db as never, now: () => NOW, flag: async (k) => !!flags[k],
  accountCurrency: async () => "USD", graph: async () => meta.graph, delegate: m.delegate, startRun: m.startRun, fp: FP,
});
async function propose(action: CaptainProposal["action"], args: Record<string, unknown>, over: Partial<CaptainProposal> = {}, consentText = "I approve exactly this."): Promise<string> {
  const p: CaptainProposal = {
    v: 1, action, sessionId: "s1", messageId: "msg1", createdByUserId: "u1", createdAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 72 * 3_600_000).toISOString(),
    title: `Do ${action}`, summary: "summary", consentText, args, checks: {}, currency: "USD", adAccountId: "act_1", ...over,
  };
  return (await f.db.adsEvent.create({ data: { workspaceId: "w1", userId: "u1", name: CAPTAIN_PROPOSAL_EVENT, props: p as never } })).id;
}
const approve = (id: string, a = access()) => decideProposal(a, id, { decision: "approve", consentText: "I approve exactly this." }, deps());
const setLimits = (dailyMaxMinor = 1000) =>
  f.db.adsEvent.create({ data: { workspaceId: "w1", userId: "u1", name: CAPTAIN_LIMITS_EVENT, props: { dailyMaxMinor, monthlyMaxMinor: 30000, currency: "USD", preapproved: [], setAt: NOW.toISOString(), setByUserId: "u1" } } });

beforeEach(() => {
  vi.clearAllMocks();
  f = fakeDb();
  meta = fakeMeta(objs());
  flags = { [CAPTAIN_ACTIONS_FLAG]: true, sys_team_ops: true };
  m.delegate.mockImplementation(async (_a: unknown, body: { metaCampaignId: string }) => { f.state.delegations.push({ id: "del1", metaCampaignId: body.metaCampaignId, status: "active" }); return { id: "del1", dailyBudgetCeilingMinor: 571, state: "pending" }; });
  m.startRun.mockResolvedValue({ runId: "run42", resumed: false });
});

// ---------- ads pack ----------
const PACK = { url: "https://komendly.com", domain: "komendly.com", count: 10, ratios: ["4:5"], motion: false, credits: 10, unlimited: false, seed: { angle: "Build on what worked in aon-s03", sourceAdId: "ad9" } };

describe("ads_pack approve", () => {
  it("calls startRun with the owner's user + workspace, the request fingerprint and the winner seed; posts the run link and an ads_ready follow-up", async () => {
    const r = await approve(await propose("ads_pack", PACK, { adAccountId: null }));
    expect(r.status).toBe("executed");
    expect(r.note).toContain("/ads/runs/run42");
    expect(m.startRun).toHaveBeenCalledWith(
      { url: "https://komendly.com", count: 10, ratios: ["4:5"], motion: false, seed: { angle: "Build on what worked in aon-s03", sourceAdId: "ad9" } },
      { user: expect.objectContaining({ id: "u1" }), workspace: expect.objectContaining({ id: "w1" }), fp: FP },
    );
    expect(f.named(CAPTAIN_FOLLOWUP_EVENT).map((e) => e.props)).toContainEqual(expect.objectContaining({ kind: "ads_ready", ref: "run42", sessionId: "s1" }));
  });
  it("insufficient credits: fails with a Get credits link, nothing charged", async () => {
    m.startRun.mockRejectedValue(new AdsHttpError(402, "insufficient_credits", "This needs 10 credits and you have 3. Top up or upgrade to continue."));
    const r = await approve(await propose("ads_pack", PACK, { adAccountId: null }));
    expect(r).toMatchObject({ status: "failed" });
    expect(r.note).toMatch(/needs 10 credits .* Nothing was charged\. Get credits: \/ads\/billing$/);
    expect(f.named(CAPTAIN_FOLLOWUP_EVENT).map((e) => e.props.kind)).toEqual(["proposal_done"]);
  });
  it("refuses when the price changed since the card (never charges more than shown), and works without the self-manage plan", async () => {
    const r = await approve(await propose("ads_pack", { ...PACK, credits: 5 }, { adAccountId: null }));
    expect(r.note).toMatch(/price changed/);
    expect(m.startRun).not.toHaveBeenCalled();
    const ok = await approve(await propose("ads_pack", PACK, { adAccountId: null }), access({ adsPlan: "starter" }));
    expect(ok.status).toBe("executed");
  });
});

// ---------- pause ----------
describe("pause approve", () => {
  it("pauses each object and reads it back from Meta", async () => {
    meta = fakeMeta(objs().map((o) => (o.id === "511" ? { ...o, status: "ACTIVE", effective_status: "ACTIVE" } : o)));
    const r = await approve(await propose("pause", { campaignIds: [], adSetIds: [], adIds: ["511"], why: "Stop this ad now please." }));
    expect(r.status).toBe("executed");
    expect(r.note).toMatch(/Paused on Meta \(read back to confirm\): ad "Max A tall"/);
    expect(meta.posts).toEqual([{ id: "511", params: { status: "PAUSED" } }]);
  });
  it("says plainly when Meta doesn't confirm the pause (may still spend)", async () => {
    meta = fakeMeta(objs().map((o) => (o.id === "511" ? { ...o, status: "ACTIVE" } : o)), { ignorePost: () => true });
    const r = await approve(await propose("pause", { campaignIds: [], adSetIds: [], adIds: ["511"], why: "Stop this ad now please." }));
    expect(r.status).toBe("failed");
    expect(r.note).toMatch(/NOT for ad "Max A tall".*may still spend/);
  });
  it("refuses an object outside the connected account before writing anything", async () => {
    const r = await approve(await propose("pause", { campaignIds: ["900", "500"], adSetIds: [], adIds: [], why: "Stop both of these now." }));
    expect(r.note).toMatch(/isn't in your connected ad account\. Nothing changed/);
    expect(meta.posts).toEqual([]);
  });
});

// ---------- turn on ----------
const TURN = { campaigns: [{ metaCampaignId: "500", adIds: ["511", "512"] }], dailyMaxMinor: 1000, why: "Run the tall testimonial videos." };
async function turnOnProposal(over: Partial<CaptainProposal> = {}, args = TURN) {
  const trees = await Promise.all(args.campaigns.map((c) => readCampaignTree(meta.graph, c.metaCampaignId)));
  const plan = planTurnOn(trees, args.campaigns, args.dailyMaxMinor, "act_1");
  if (!plan.ok) throw new Error(plan.reason);
  return propose("turn_on", args, { checks: { fingerprint: turnOnFingerprint(plan) }, ...over });
}

describe("turn_on approve", () => {
  it("pauses the other ads, sets floor(max / 1.75) on the campaign, turns on ads -> ad set -> campaign, hands it over and verifies", async () => {
    await setLimits();
    const id = await turnOnProposal();
    const r = await approve(id);
    expect(r.status).toBe("executed");
    expect(r.note).toMatch(/Running now, confirmed on Meta: "Sales - testimonials" \(2 ads, \$5\.71 a day\)/);
    expect(meta.posts.map((p) => [p.id, p.params.status ?? `budget ${p.params.daily_budget}`])).toEqual([
      ["513", "PAUSED"], ["520", "PAUSED"], ["500", "budget 571"], ["511", "ACTIVE"], ["512", "ACTIVE"], ["510", "ACTIVE"], ["500", "ACTIVE"],
    ]);
    expect(f.named(CAPTAIN_DAILY_MAX_EVENT)[0]!.props).toMatchObject({ scope: "campaign", metaCampaignId: "500", dailyMaxMinor: 1000, currency: "USD" });
    expect(f.state.mandate).toMatchObject({ termsVersion: CAPTAIN_MONITOR_TERMS, monthlyLimitMinor: 30000, status: "active", adAccountId: "act_1", campaignId: null });
    // A no-lead mandate (captain-max.ts isSalesOnlyMandate): the engine never launches a lead campaign for it.
    expect(isSalesOnlyMandate(f.state.mandate as { launchedAt: Date | null; campaignId: string | null })).toBe(true);
    expect(m.delegate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ metaCampaignId: "500", dailyBudgetCeiling: 5.71 }), {}, { consentText: "I approve exactly this." });
  });
  it("refuses when Meta changed since the card (fingerprint mismatch), writing nothing", async () => {
    await setLimits();
    const id = await turnOnProposal();
    // A new active ad appeared in the chosen ad set: the plan would now pause it too, so the card no longer matches.
    meta.byId.set("514", { id: "514", kind: "ad", name: "New", adset_id: "510", campaign_id: "500", status: "ACTIVE", effective_status: "CAMPAIGN_PAUSED" });
    const r = await approve(id);
    expect(r.note).toMatch(/Something changed on Meta since Ozzy prepared this card/);
    expect(meta.posts).toEqual([]);
    expect(m.delegate).not.toHaveBeenCalled();
  });
  it("refuses above the owner's daily max, next to other Captain maximums, and while the monitor is off", async () => {
    await setLimits(800);
    expect((await approve(await turnOnProposal())).note).toMatch(/above your approved daily maximum/);
    await setLimits(1500);
    await f.db.adsEvent.create({ data: { workspaceId: "w1", userId: "u1", name: CAPTAIN_DAILY_MAX_EVENT, props: { v: 1, scope: "campaign", adAccountId: "act_1", metaCampaignId: "777", dailyMaxMinor: 800, currency: "USD", totalCapMinor: null, proposalId: "x", setByUserId: "u1", at: NOW.toISOString() } } });
    expect((await approve(await turnOnProposal())).note).toMatch(/With what Ozzy already runs/);
    await setLimits(5000);
    flags.sys_team_ops = false;
    expect((await approve(await turnOnProposal())).note).toMatch(/monitor is switched off/);
    expect(meta.posts).toEqual([]);
  });
  it("Meta refuses a write: pauses the campaign again and says so", async () => {
    await setLimits();
    meta = fakeMeta(objs(), { failPost: (id, p) => id === "511" && p.get("status") === "ACTIVE" });
    const r = await approve(await turnOnProposal());
    expect(r.status).toBe("failed");
    expect(r.note).toMatch(/Meta refused part of this, so I paused the campaign again to be safe/);
    expect(meta.posts.at(-1)).toEqual({ id: "500", params: { status: "PAUSED" } });
    expect(meta.byId.get("500")!.status).toBe("PAUSED");
  });
  it("read-back mismatch (Meta silently ignored the budget): pauses again (fail closed)", async () => {
    await setLimits();
    meta = fakeMeta(objs(), { ignorePost: (id) => id === "500" && meta.posts.at(-1)?.params.daily_budget !== undefined });
    const r = await approve(await turnOnProposal());
    expect(r.status).toBe("failed");
    expect(r.note).toMatch(/Meta didn't confirm everything \(budget of "Sales - testimonials" reads 5000 instead of 571/);
    expect(meta.byId.get("500")!.status).toBe("PAUSED");
  });
  it("refuses a different currency and a stopped team", async () => {
    await setLimits();
    f.state.mandate = { status: "stopped", adAccountId: "act_1", currency: "USD" };
    expect((await approve(await turnOnProposal())).note).toMatch(/Ozzy's team is stopped/);
    f.state.mandate = null;
    const r = await decideProposal(access(), await turnOnProposal(), { decision: "approve", consentText: "I approve exactly this." }, { ...deps(), accountCurrency: async () => "EUR" });
    expect(r.note).toMatch(/bills in EUR/);
    expect(meta.posts).toEqual([]);
    expect(f.named(CAPTAIN_DECISION_EVENT).length).toBeGreaterThan(0);
  });
});

// ---------- own business + page map ----------
describe("pickOwnBusiness", () => {
  const d = (s: string) => new Date(s);
  const brands = [
    { id: "whiskey", domain: "whiskeyshop.example", ownRuns: 1, lastOwnRunAt: d("2026-12-16"), updatedAt: d("2026-12-16") },
    { id: "komendly", domain: "www.komendly.com", ownRuns: 6, lastOwnRunAt: d("2026-12-10"), updatedAt: d("2026-12-01") },
    { id: "gift", domain: "prospect.example", ownRuns: 0, lastOwnRunAt: null, updatedAt: d("2026-12-17") },
  ];
  it("owner-told website > confirmed brief > most own (non-gift) packs > newest", () => {
    expect(pickOwnBusiness({ memoryDomain: "Komendly.com", briefBrandProfileId: "whiskey", brands })).toEqual({ brandId: "komendly", domain: "komendly.com", source: "owner_memory" });
    expect(pickOwnBusiness({ memoryDomain: null, briefBrandProfileId: "whiskey", brands })).toMatchObject({ brandId: "whiskey", source: "growth_brief" });
    expect(pickOwnBusiness({ memoryDomain: null, briefBrandProfileId: null, brands })).toMatchObject({ brandId: "komendly", domain: "komendly.com", source: "own_runs" });
    expect(pickOwnBusiness({ memoryDomain: null, briefBrandProfileId: null, brands: [brands[2]!] })).toMatchObject({ brandId: "gift", source: "newest" });
    expect(pickOwnBusiness({ memoryDomain: null, briefBrandProfileId: null, brands: [] })).toBeNull();
  });
});

describe("APP_PAGES", () => {
  it("every href resolves to a real page under src/app", () => {
    const root = path.resolve(__dirname, "../../../app");
    const exists = (segs: string[], dir = root): boolean => {
      const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory());
      if (!segs.length) return fs.existsSync(path.join(dir, "page.tsx")) || entries.some((e) => /^\(.+\)$/.test(e.name) && exists([], path.join(dir, e.name)));
      const [h, ...rest] = segs;
      return entries.some((e) => (e.name === h || /^\[[^.\]]+\]$/.test(e.name) && h!.startsWith("{")) && exists(rest, path.join(dir, e.name)))
        || entries.some((e) => /^\(.+\)$/.test(e.name) && exists(segs, path.join(dir, e.name)));
    };
    for (const [key, p] of Object.entries(APP_PAGES)) {
      const segs = p.href.split("?")[0]!.split("/").filter(Boolean);
      expect(exists(segs), `${key} -> ${p.href}`).toBe(true);
    }
  });
});
