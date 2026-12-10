// Hits the dev DB from .env.local (creates and deletes its own users + workspaces).
// Proves: workspace scoping for keys (multi-workspace), no PII in growth tool output, no self-approval, plan blockers, pause.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));

import { prisma } from "@/lib/prisma";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { findPii } from "@/lib/growth-workspace/redact";
import { handleMcp } from "../mcp-handler";
import { runAsAgent } from "../context";
import { generateApiKey, hashApiKey, keyPrefix } from "../keys";

// The shared dev DB can lag the Prisma schema (columns other work added but nobody has pushed yet). Then the team loaders can't
// read a mandate at all, so this suite has nothing to run against: skip loudly instead of failing on someone else's schema.
const dbReady = await prisma.marketingMandate.findFirst().then(() => true, () => false);
if (!dbReady) console.warn("[growth-tools.test] SKIPPED: dev DB schema is behind prisma/schema.prisma (push needed)");
const tag = `growthtools-test-${Date.now()}`;
const PII = { name: "Pia Lead", email: "pia.lead@example.com", phone: "(555) 010-4242", msg: "Water heater burst in my garage, please call tonight" };
const NEEDLES = [PII.name, PII.email, PII.phone, "Water heater burst", "555"];

const ids = { owner: "", other: "", wsA: "", wsB: "", wsFree: "", wsOther: "" };
const keys = { a: "", b: "", free: "", foreign: "" };
const userIds: string[] = [];
let hasOwnerGrowth = false;

const team = { adsPlan: "autopilot", subscriptionStatus: "active" };
async function mkKey(userId: string, workspaceId: string, name: string) {
  const k = generateApiKey();
  await prisma.agentApiKey.create({ data: { userId, workspaceId, name, prefix: keyPrefix(k), keyHash: hashApiKey(k) } });
  return k;
}
function rpc(key: string, body: unknown) {
  return new Request("http://localhost:3000/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
}
/* eslint-disable @typescript-eslint/no-explicit-any */
type Res = { isError?: boolean; structuredContent: Record<string, any>; content: { text: string }[] };
async function call(key: string, name: string, args: Record<string, unknown> = {}): Promise<Res> {
  const res = await handleMcp(rpc(key, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }), null);
  return ((await res.json()) as { result: Res }).result;
}

beforeAll(async () => {
  if (!dbReady) return;
  const owner = await prisma.user.create({ data: { email: `${tag}-owner@example.com`, passwordHash: "x", name: "Owner" } });
  const other = await prisma.user.create({ data: { email: `${tag}-other@example.com`, passwordHash: "x", name: "Other" } });
  userIds.push(owner.id, other.id);
  ids.owner = owner.id;
  ids.other = other.id;
  // Workspace A is the owner's OLDEST (what getOrCreateWorkspace returns); B is a second workspace they also belong to.
  const wsA = await getOrCreateWorkspace(owner);
  await prisma.adsWorkspace.update({ where: { id: wsA.id }, data: team });
  const wsB = await prisma.adsWorkspace.create({ data: { name: "Beta Bakery ws", ownerId: owner.id, ...team, members: { create: { userId: owner.id, role: "owner" } } } });
  const wsFree = await prisma.adsWorkspace.create({ data: { name: "Free ws", ownerId: owner.id, members: { create: { userId: owner.id, role: "owner" } } } });
  const wsOther = await getOrCreateWorkspace(other);
  ids.wsA = wsA.id; ids.wsB = wsB.id; ids.wsFree = wsFree.id; ids.wsOther = wsOther.id;
  await prisma.brandProfile.create({ data: { workspaceId: wsA.id, domain: `alpha-${tag}.example.com`, url: `https://alpha-${tag}.example.com`, name: "Alpha Plumbing" } });
  await prisma.brandProfile.create({ data: { workspaceId: wsB.id, domain: `beta-${tag}.example.com`, url: `https://beta-${tag}.example.com`, name: "Beta Bakery" } });

  // Workspace A has a live mandate and real personal data in every place the loaders read.
  await prisma.marketingMandate.create({ data: { workspaceId: wsA.id, status: "active", state: "live", monthlyLimitMinor: 60_000, currency: "USD", zips: ["78701"], leadEmail: `${tag}-leads@example.com`, adAccountId: "act_1", pageId: "p1", authorizedAt: new Date(), authorizedByUserId: owner.id, authorizationText: `I authorize in my ad account "Acme". Ad spend`, termsVersion: "t" } });
  await prisma.metaLead.create({ data: { workspaceId: wsA.id, leadgenId: `${tag}-lg`, name: PII.name, email: PII.email, phone: PII.phone, zip: "78701", answers: [{ label: "Problem", text: PII.msg }] } });
  await prisma.marketingAction.create({ data: { workspaceId: wsA.id, role: "leads", kind: "lead_received", summary: `New lead: ${PII.name} (${PII.email})` } });
  await prisma.marketingAction.create({ data: { workspaceId: wsA.id, role: "analyst", kind: "ad_paused", summary: "Paused an ad with no leads." } });
  // The owner-growth tables may not exist in every database yet (the tools then answer from the ads side only).
  hasOwnerGrowth = await prisma.growthOpportunity.count().then(() => true, () => false);
  if (hasOwnerGrowth) {
    const opp = await prisma.growthOpportunity.create({ data: { workspaceId: wsA.id, source: "web_form", sourceObjectId: `${tag}-o1`, contactName: PII.name, contactEmail: PII.email, contactPhone: PII.phone, message: PII.msg, occurredAt: new Date() } });
    await prisma.growthActionAttempt.create({ data: { workspaceId: wsA.id, opportunityId: opp.id, workflow: "inquiry_reply", recipient: PII.email, state: "needs_approval", mode: "live", decision: "needs_approval", decisionReasons: [], payload: { subject: "Re: your request", text: `Hi ${PII.name}, ${PII.msg}` }, payloadHash: "h", idempotencyKey: `${tag}-idem` } });
  }

  keys.a = await mkKey(owner.id, wsA.id, "a");
  keys.b = await mkKey(owner.id, wsB.id, "b");
  keys.free = await mkKey(owner.id, wsFree.id, "free");
  keys.foreign = await mkKey(other.id, wsA.id, "foreign"); // `other` is NOT a member of A
});

afterAll(async () => {
  if (!dbReady) return;
  const wsIds = [ids.wsA, ids.wsB, ids.wsFree, ids.wsOther];
  await prisma.adJob.deleteMany({ where: { workspaceId: { in: wsIds } } });
  await prisma.adsEvent.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.adsWorkspace.deleteMany({ where: { id: { in: wsIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe.skipIf(!dbReady)("workspace scoping for keys", () => {
  it("a key bound to workspace B reads B and never A (user is a member of both; A is their oldest)", async () => {
    const b = await call(keys.b, "growth_status");
    expect(b.isError).toBeFalsy();
    expect(b.structuredContent.workspace_id).toBe(ids.wsB);
    expect(b.structuredContent.business.business_name).toBe("Beta Bakery");
    expect(b.content[0]!.text).not.toContain("Alpha");
    expect(b.structuredContent.authority.ads).toBeNull();
    const a = await call(keys.a, "growth_status");
    expect(a.structuredContent.workspace_id).toBe(ids.wsA);
    expect(a.structuredContent.business.business_name).toBe("Alpha Plumbing");
    expect(a.structuredContent.authority.ads.monthly_limit_minor).toBe(60_000);
  });

  it("a key bound to B cannot pause A's ads", async () => {
    const r = await call(keys.b, "growth_pause", { scope: "ads" });
    expect(r.isError).toBeFalsy();
    expect((await prisma.marketingMandate.findUnique({ where: { workspaceId: ids.wsA } }))?.status).toBe("active");
  });

  it("getOrCreateWorkspace follows the key inside an agent context, and the web session keeps the oldest", async () => {
    const user = (await prisma.user.findUnique({ where: { id: ids.owner } }))!;
    expect((await getOrCreateWorkspace(user)).id).toBe(ids.wsA);
    const bound = await runAsAgent({ user, keyId: "k", via: "mcp", auth: "key", workspaceId: ids.wsB }, () => getOrCreateWorkspace(user));
    expect(bound.id).toBe(ids.wsB);
  });

  it("fails closed when the key's workspace isn't one the user belongs to", async () => {
    const r = await call(keys.foreign, "growth_status");
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ blocker_type: "permission", code: "workspace_forbidden" });
    expect(JSON.stringify(r)).not.toContain("Alpha");
    const user = (await prisma.user.findUnique({ where: { id: ids.other } }))!;
    await expect(runAsAgent({ user, keyId: "k", via: "mcp", auth: "key", workspaceId: ids.wsA }, () => requireTeamAccess())).rejects.toMatchObject({ code: "workspace_forbidden" });
    await expect(runAsAgent({ user, keyId: "k", via: "mcp", auth: "key" }, () => requireTeamAccess())).rejects.toMatchObject({ code: "workspace_unbound" });
  });
});

describe.skipIf(!dbReady)("no personal data in model-facing output", () => {
  it("growth_status / results / activity / pending / preview contain no name, email, phone or message", async () => {
    const outputs: Res[] = [];
    for (const [name, args] of [["growth_status", {}], ["growth_results", {}], ["growth_activity", { limit: 50 }], ["growth_pending", {}], ["growth_preview_action", { kind: "pause_ads" }]] as const) {
      const r = await call(keys.a, name, { ...args });
      expect(r.isError, name).toBeFalsy();
      outputs.push(r);
    }
    for (const r of outputs) {
      expect(findPii(r.structuredContent, [...NEEDLES, `${tag}-leads@example.com`, `${tag}-owner@example.com`])).toEqual([]);
      for (const n of NEEDLES) expect(r.content[0]!.text).not.toContain(n);
    }
    // ...but the useful, non-personal facts are there.
    const activity = outputs[2]!.structuredContent.activity as { kind: string; label: string }[];
    expect(activity.map((x) => x.kind)).toEqual(expect.arrayContaining(["lead_received", "ad_paused"]));
    const pending = outputs[3]!.structuredContent.pending as { type: string; state: string }[];
    if (hasOwnerGrowth) expect(pending).toEqual(expect.arrayContaining([expect.objectContaining({ type: "reply_approval", state: "needs_approval", needs: "owner" })]));
    const metrics = outputs[1]!.structuredContent.metrics as { key: string; evidence: string }[];
    expect(metrics.find((m) => m.key === "inquiries")?.evidence).toBe("system_recorded");
    expect(metrics.find((m) => m.key === "ads_leads_received")?.evidence).toBe("system_recorded");
    expect(metrics.find((m) => m.key === "verified_cash")?.evidence).toBe("verified");
  });
});

describe.skipIf(!dbReady)("no self-approval", () => {
  it("exposes no tool that approves, authorizes, resumes or sets a limit", async () => {
    const res = await handleMcp(rpc(keys.a, { jsonrpc: "2.0", id: 2, method: "tools/list" }), null);
    const names = ((await res.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["growth_status", "growth_results", "growth_activity", "growth_pending", "growth_pause", "growth_request_authorization", "growth_preview_action"]));
    expect(names.filter((n) => /approve|resume|set_limit|authorize_spend|grant/.test(n))).toEqual([]);
  });

  it("a request creates a pending decision and changes nothing; the owner's human-only gate refuses the agent", async () => {
    const before = await prisma.marketingMandate.findUnique({ where: { workspaceId: ids.wsA } });
    const r = await call(keys.a, "growth_request_authorization", { kind: "spend_limit", monthly_limit_usd: 5000, reason: `Please raise it, contact ${PII.email}` });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ status: "pending", created: true, needs: "owner" });
    expect(String(r.structuredContent.self_service_url)).toContain("/ads/team?decision=");
    const again = await call(keys.a, "growth_request_authorization", { kind: "spend_limit", monthly_limit_usd: 5000 });
    expect(again.structuredContent).toMatchObject({ created: false, decision_id: r.structuredContent.decision_id });
    const after = await prisma.marketingMandate.findUnique({ where: { workspaceId: ids.wsA } });
    expect(after?.monthlyLimitMinor).toBe(before?.monthlyLimitMinor);
    expect(after?.status).toBe(before?.status);
    const pending = await call(keys.a, "growth_pending");
    expect((pending.structuredContent.pending as { type: string }[]).some((p) => p.type === "authorization_request")).toBe(true);
    expect(findPii(pending.structuredContent, NEEDLES)).toEqual([]);
    const user = (await prisma.user.findUnique({ where: { id: ids.owner } }))!;
    await expect(runAsAgent({ user, keyId: "k", via: "mcp", auth: "key", workspaceId: ids.wsA }, () => requireTeamAccess({ human: true }))).rejects.toMatchObject({ status: 403, code: "api_key_refused" });
  });

  it("previewing a spend change never runs it", async () => {
    const before = await prisma.marketingAction.count({ where: { workspaceId: ids.wsA } });
    const r = await call(keys.a, "growth_preview_action", { kind: "set_monthly_limit", monthly_limit: 9000 });
    const action = r.structuredContent.action;
    expect(action).toMatchObject({ status: "blocked", side_effects: false, reversible: true });
    expect(action.required_approvals[0]).toMatchObject({ by: "owner", how: "web_authorization" });
    expect(await prisma.marketingAction.count({ where: { workspaceId: ids.wsA } })).toBe(before);
    expect((await prisma.marketingMandate.findUnique({ where: { workspaceId: ids.wsA } }))?.monthlyLimitMinor).toBe(60_000);
  });
});

describe.skipIf(!dbReady)("plan blockers", () => {
  it("a workspace without a plan gets a structured plan blocker from every growth tool", async () => {
    for (const [name, args] of [["growth_status", {}], ["growth_results", {}], ["growth_activity", {}], ["growth_pending", {}], ["growth_pause", {}], ["growth_request_authorization", { kind: "resume" }], ["growth_preview_action", { kind: "set_monthly_limit", monthly_limit: 500 }]] as const) {
      const r = await call(keys.free, name, { ...args });
      expect(r.isError, name).toBe(true);
      expect(r.structuredContent, name).toMatchObject({ blocker_type: "plan", code: "needs_plan", self_service_url: expect.stringContaining("/pricing") });
    }
  });
});

describe.skipIf(!dbReady)("growth_pause", () => {
  it("pauses ads and inquiry replies, is idempotent, and leaves resuming to the owner", async () => {
    const r = await call(keys.a, "growth_pause");
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ paused: true, ads_paused: true, inquiry_replies_paused: true, resume_by: "owner_on_web" });
    expect((await prisma.marketingMandate.findUnique({ where: { workspaceId: ids.wsA } }))?.status).toBe("paused");
    if (hasOwnerGrowth) expect((await prisma.growthService.findUnique({ where: { workspaceId: ids.wsA } }))?.status).toBe("paused");
    const again = await call(keys.a, "growth_pause");
    expect(again.structuredContent.changed).toEqual([]);
    const s = await call(keys.a, "growth_status");
    expect(s.structuredContent.pause).toMatchObject({ paused: true, resume_by: "owner_on_web" });
  });
});
