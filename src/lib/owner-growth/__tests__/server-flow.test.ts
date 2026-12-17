// End-to-end of the web glue against an in-memory Prisma stand-in (no real database is touched).
import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown> & { id: string };
const tables: Record<string, Row[]> = {};
const sent: Array<{ to: string; subject: string; text: string; headers?: Record<string, string> }> = [];
let seq = 0;
const UNIQUE: Record<string, string[][]> = {
  growthService: [["workspaceId"]], growthOpportunity: [["workspaceId", "source", "sourceObjectId"]], growthActionAttempt: [["idempotencyKey"]],
  marketingAction: [["dedupeKey"]], growthPolicy: [["workspaceId", "workflow", "scope", "version"]],
  growthPayment: [["workspaceId", "provider", "providerPaymentId"]], growthConnection: [["workspaceId", "provider"]],
  growthReport: [["workspaceId", "kind", "periodKey"]],
};

function match(row: Row, where: Record<string, unknown> = {}, table = ""): boolean {
  return Object.entries(where).every(([k, cond]) => {
    const v = row[k];
    if (k === "workspaceId_source_sourceObjectId" || k === "workspaceId_domain" || k === "workspaceId_provider_providerPaymentId" || k === "workspaceId_provider" || k === "workspaceId_kind_periodKey") return match(row, cond as Record<string, unknown>);
    if (k === "OR") return (cond as Record<string, unknown>[]).some((c) => match(row, c));
    if (k === "attempts" && cond && typeof cond === "object" && "none" in cond) return !(tables.growthActionAttempt ?? []).some((a) => a.opportunityId === row.id);
    if (cond && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
      const c = cond as Record<string, unknown>;
      const t = (x: unknown) => (x as Date).getTime();
      if ("in" in c && !(c.in as unknown[]).includes(v)) return false;
      if ("notIn" in c && (c.notIn as unknown[]).includes(v)) return false;
      if ("not" in c && v === c.not) return false;
      if ("gte" in c && !(v instanceof Date && v.getTime() >= t(c.gte))) return false;
      if ("lt" in c && !(v instanceof Date && v.getTime() < t(c.lt))) return false;
      return true;
    }
    void table;
    return v === cond;
  });
}
const DEFAULTS: Record<string, () => Record<string, unknown>> = {
  growthService: () => ({ status: "active", inboundKeyVersion: 1, brief: {}, notifyEmail: null, pausedAt: null, siteUrl: null, brandProfileId: null, briefConfirmedAt: null, firstTestActionAt: null, firstLiveActionAt: null, firstVerifiedResultAt: null }),
  brandProfile: () => ({ name: null, audience: null, mainOffer: null, landingPage: null, facts: [], proof: [], userEdited: {} }),
  growthOpportunity: () => ({ mergedIntoId: null, mergedAt: null, stage: "new", consent: "inquiry", mode: "live", details: {}, outcome: null, outcomeEvidence: null, outcomeValueMinor: null, receivedAt: new Date(), contactName: null, contactPhone: null, zip: null, service: null, message: null }),
  growthActionAttempt: () => ({ state: "drafted", mode: "dry_run", decisionReasons: [], sendCount: 0, costMinor: 0, providerRef: null, editedByOwner: false, sentAt: null, policyId: null, policyVersion: null }),
  growthPolicy: () => ({ status: "active", channel: "email", recipientsRule: {}, messageRules: {}, spendLimitMinor: 0, maxAgeMinutes: 1440, quietHours: null, stopTriggers: {}, exactKey: null, payloadHash: null, expiresAt: null }),
  marketingAction: () => ({ outcome: "done", dedupeKey: null }),
  growthPayment: () => ({ status: "paid", refundedMinor: 0, refundIds: [], opportunityId: null, link: null, paymentIntentId: null, reference: null }),
};
function applyData(row: Row, data: Record<string, unknown>) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && "increment" in (v as object)) row[k] = (row[k] as number) + (v as { increment: number }).increment;
    else row[k] = v === Prisma.DbNull ? null : v;
  }
  row.updatedAt = new Date();
}
function model(name: string) {
  const t = () => (tables[name] ??= []);
  const create = ({ data }: { data: Record<string, unknown> }) => {
    const row = { id: `${name}_${++seq}`, createdAt: new Date(), updatedAt: new Date(), ...DEFAULTS[name]?.(), ...data } as Row;
    for (const k of Object.keys(row)) if (row[k] === Prisma.DbNull) row[k] = null;
    for (const keys of UNIQUE[name] ?? []) if (keys.every((k) => row[k] != null) && t().some((r) => keys.every((k) => r[k] === row[k]))) throw new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "x" });
    t().push(row);
    return row;
  };
  const withInclude = (r: Row | undefined, include?: Record<string, unknown>) => {
    if (!r || !include) return r ?? null;
    const out: Row = { ...r };
    if (include.opportunity) out.opportunity = (tables.growthOpportunity ?? []).find((o) => o.id === r.opportunityId) ?? null;
    if (include.attempts) out.attempts = (tables.growthActionAttempt ?? []).filter((a) => a.opportunityId === r.id);
    return out;
  };
  const sorted = (orderBy?: Record<string, string>) => {
    const rows = [...t()];
    if (orderBy) { const [k, dir] = Object.entries(orderBy)[0]; rows.sort((a, b) => (a[k]! > b[k]! ? 1 : -1) * (dir === "desc" ? -1 : 1)); }
    return rows;
  };
  return {
    create: async (a: { data: Record<string, unknown> }) => create(a),
    findUnique: async ({ where, include }: { where: Record<string, unknown>; include?: Record<string, unknown> }) => {
      const r = t().find((x) => match(x, where));
      if (r && name === "adsWorkspace") return { ...r, growthService: (tables.growthService ?? []).find((s) => s.workspaceId === r.id) ?? null };
      return withInclude(r, include);
    },
    findFirst: async ({ where, orderBy, include }: { where?: Record<string, unknown>; orderBy?: Record<string, string>; include?: Record<string, unknown> } = {}) => withInclude(sorted(orderBy).find((x) => match(x, where)), include),
    findMany: async ({ where, orderBy, include }: { where?: Record<string, unknown>; orderBy?: Record<string, string>; include?: Record<string, unknown> } = {}) => sorted(orderBy).filter((x) => match(x, where)).map((r) => withInclude(r, include)),
    count: async ({ where }: { where?: Record<string, unknown> } = {}) => t().filter((x) => match(x, where)).length,
    update: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => { const r = t().find((x) => match(x, where))!; applyData(r, data); return r; },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => { const rs = t().filter((x) => match(x, where)); rs.forEach((r) => applyData(r, data)); return { count: rs.length }; },
    upsert: async ({ where, create: c, update }: { where: Record<string, unknown>; create: Record<string, unknown>; update: Record<string, unknown> }) => { const r = t().find((x) => match(x, where)); if (r) { applyData(r, update); return r; } return create({ data: c }); },
    delete: async ({ where }: { where: Record<string, unknown> }) => { const i = t().findIndex((x) => match(x, where)); if (i < 0) throw new Error("not found"); return t().splice(i, 1)[0]; },
    aggregate: async ({ where }: { where?: Record<string, unknown> }) => ({ _sum: { costMinor: t().filter((x) => match(x, where)).reduce((s, r) => s + ((r.costMinor as number) ?? 0), 0) } }),
  };
}
const fakeDb: Record<string, unknown> = new Proxy({}, {
  get(target: Record<string, unknown>, prop: string) {
    if (prop === "$transaction") return async (fn: (tx: unknown) => unknown) => fn(fakeDb);
    if (prop === "$executeRaw") return async () => 0;
    return (target[prop] ??= model(prop));
  },
});

vi.mock("@/lib/prisma", () => ({ prisma: fakeDb }));
vi.mock("@/lib/ads/mailer", () => ({ appBaseUrl: (o: string) => o, sendAdsMail: async (m: { to: string; subject: string; text: string }) => { sent.push(m); return "sent"; } }));
vi.mock("@/lib/ads/team/server", () => ({ businessNameFor: async () => "Acme Plumbing" }));
const refreshCalls: string[] = [];
let refreshState: { state: string; result?: unknown } = { state: "none" };
vi.mock("@/lib/ads/brand-refresh-server", () => ({
  ensureBrandRefresh: async (i: { brand: { id: string } }) => { refreshCalls.push(i.brand.id); refreshState = { state: "pending" }; return { ...refreshState, lastReadAt: null }; },
  brandRefreshView: async () => ({ ...refreshState, lastReadAt: null }),
}));

const S = await import("../server");
const R = await import("../results-server");

const WS = "ws_1";
const access = (role = "owner") => ({ user: { id: "u1", email: "owner@acme.test" }, workspace: tables.adsWorkspace[0], role }) as unknown as Parameters<typeof S.approveAttempt>[0];
const goodDraft = async () => ({ text: "", json: { handoff: false, handoffReason: "", subject: "Thanks for reaching out", text: "Hi Jane, thanks! Is the slow drain in the kitchen or a bathroom? We call back within one business day.\n\nSam, Acme", factsUsed: [] } });

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  sent.length = 0;
  process.env.GROWTH_INBOUND_SECRET = "test-secret";
  tables.adsWorkspace = [{ id: WS, ownerId: "u1", suspendedAt: null, adsPlan: "starter", subscriptionStatus: "active", name: "Acme", createdAt: new Date(Date.now() - 90 * 86_400_000) }];
  tables.user = [{ id: "u1", email: "owner@acme.test", createdAt: new Date(Date.now() - 10 * 60_000) }];
  refreshCalls.length = 0;
  refreshState = { state: "none" };
  tables.adsFeatureFlag = [];
});
const token = () => S.inboundToken(WS, 1)!;
const ingest = (body: Record<string, unknown>) => S.ingestInbound(WS, token(), { email: "jane@example.com", name: "Jane", zip: "10001", message: "Slow drain", ...body });
const attempts = () => tables.growthActionAttempt ?? [];

describe("owner growth flow", () => {
  it("rejects a bad token and accepts a good one; replays are duplicates", async () => {
    await expect(S.ingestInbound(WS, "x".repeat(32), { email: "a@b.co", message: "hi" })).rejects.toMatchObject({ status: 401 });
    await expect(S.ingestInbound("ws_other", token(), { email: "a@b.co", message: "hi" })).rejects.toMatchObject({ status: 401 });
    const a = await ingest({ id: "f1" });
    const b = await ingest({ id: "f1" });
    expect(a.status).toBe("accepted");
    expect(b).toMatchObject({ status: "duplicate", opportunityId: a.opportunityId });
    expect(tables.growthOpportunity).toHaveLength(1);
  });

  it("no policy: draft waits for approval and the owner is told once; approve in dry run sends nothing", async () => {
    const r = await ingest({ id: "f2" });
    const at = await S.processOpportunity(r.opportunityId, { text: goodDraft as never });
    expect(at).toMatchObject({ state: "needs_approval", decision: "needs_approval", decisionReasons: ["no_policy"] });
    await S.processOpportunity(r.opportunityId, { text: goodDraft as never }); // replay: no second attempt, no second alert
    expect(attempts()).toHaveLength(1);
    expect(sent.map((m) => m.to)).toEqual(["owner@acme.test"]);
    const done = await S.approveAttempt(access(), at!.id, { text: "Hi Jane, edited by me." });
    expect(done).toMatchObject({ state: "approved", mode: "dry_run", providerRef: "dry_run", editedByOwner: true });
    expect(sent).toHaveLength(1); // flag off = dry run, nothing to Jane
    expect(tables.growthPolicy).toMatchObject([{ scope: "exact", status: "used", exactKey: at!.idempotencyKey }]);
  });

  it("standing policy + flag on: replies within policy for real, once", async () => {
    tables.adsFeatureFlag.push({ id: "f", key: "sys_inquiry_reply", enabled: true });
    await S.setStandingPolicy(access(), { autoSend: true, zips: ["10001"], maxSendsPerDay: 5, agreed: true });
    const r = await ingest({ id: "f3" });
    const at = await S.processOpportunity(r.opportunityId, { text: goodDraft as never });
    expect(at?.decisionReasons).toEqual([]);
    expect(at).toMatchObject({ state: "sent", mode: "live", providerRef: expect.stringContaining("<growth-") });
    expect(sent.map((m) => m.to)).toEqual(["jane@example.com"]);
    expect((tables.growthOpportunity[0] as Row).stage).toBe("responded");
    await S.dispatchAttempt(at!.id);
    expect(sent).toHaveLength(1);
  });

  it("out-of-area inquiries are handed to the owner even with a standing policy", async () => {
    tables.adsFeatureFlag.push({ id: "f", key: "sys_inquiry_reply", enabled: true });
    await S.saveBrief(access(), { brief: { serviceZips: ["10001"] } });
    await S.setStandingPolicy(access(), { autoSend: true, zips: ["10001"], agreed: true });
    const r = await ingest({ id: "f4", zip: "94110" });
    const at = await S.processOpportunity(r.opportunityId, { text: goodDraft as never });
    expect(at?.state).toBe("needs_approval");
    expect(at?.decisionReasons).toEqual(expect.arrayContaining(["out_of_area", "ai_flagged_handoff"]));
    expect((tables.growthOpportunity[0] as Row).stage).toBe("handed_off");
    expect(sent.map((m) => m.to)).toEqual(["owner@acme.test"]);
  });

  it("AI down: fallback draft always waits for the owner", async () => {
    tables.adsFeatureFlag.push({ id: "f", key: "sys_inquiry_reply", enabled: true });
    await S.setStandingPolicy(access(), { autoSend: true, agreed: true });
    const r = await ingest({ id: "f5" });
    const at = await S.processOpportunity(r.opportunityId, { text: (async () => { throw new Error("gateway off"); }) as never });
    expect(at?.state).toBe("needs_approval");
    expect((at?.evidence as { draftedBy: string }).draftedBy).toMatch(/fallback/);
  });

  it("AI asking to cc someone is denied outright", async () => {
    const r = await ingest({ id: "f6" });
    const bad = async () => ({ text: "", json: { ...(await goodDraft()).json, cc: "friend@evil.test" } });
    const at = await S.processOpportunity(r.opportunityId, { text: bad as never });
    expect(at).toMatchObject({ state: "denied", decisionReasons: ["ai_requested_out_of_policy"] });
  });

  it("pause holds queued work; resume sends it through the gate", async () => {
    tables.adsFeatureFlag.push({ id: "f", key: "sys_inquiry_reply", enabled: true });
    await S.setStandingPolicy(access(), { autoSend: true, agreed: true });
    await S.setPaused(access("member"), true);
    const r = await ingest({ id: "f7" });
    const at = await S.processOpportunity(r.opportunityId, { text: goodDraft as never });
    expect(at).toMatchObject({ state: "drafted", decision: "deny", decisionReasons: ["paused"] });
    expect(sent).toHaveLength(0);
    await expect(S.setPaused(access("member"), false)).rejects.toMatchObject({ status: 403 });
    await S.setPaused(access(), false);
    expect(attempts()[0]).toMatchObject({ state: "sent" });
    expect(sent.map((m) => m.to)).toEqual(["jane@example.com"]);
  });

  it("test inquiries never send for real and don't count as results", async () => {
    tables.adsFeatureFlag.push({ id: "f", key: "sys_inquiry_reply", enabled: true });
    await S.setStandingPolicy(access(), { autoSend: true, agreed: true });
    const r = await ingest({ id: "f8", test: true });
    const at = await S.processOpportunity(r.opportunityId, { text: goodDraft as never });
    expect(at).toMatchObject({ state: "approved", mode: "test" });
    expect(sent).toHaveLength(0);
    const view = await S.loadGrowthView(access(), "https://app.test");
    expect(view.results).toMatchObject({ inquiries: 0, testInquiries: 1 });
    expect(view.inboundUrl).toBe(`https://app.test/api/ads/inbound/${WS}/${token()}`);
  });

  it("reject + do-not-contact suppresses the next inquiry from that person", async () => {
    const r1 = await ingest({ id: "f9" });
    const a1 = await S.processOpportunity(r1.opportunityId, { text: goodDraft as never });
    await S.rejectAttempt(access(), a1!.id, { suppress: true });
    const r2 = await ingest({ id: "f10" });
    const a2 = await S.processOpportunity(r2.opportunityId, { text: goodDraft as never });
    expect(a2).toMatchObject({ state: "denied", decisionReasons: ["suppressed"] });
  });

  it("owner-entered results stay separate from verified ones", async () => {
    const r = await ingest({ id: "f11" });
    await S.recordOwnerOutcome(access(), r.opportunityId, { outcome: "won", value: "1,250" });
    const v = await S.loadGrowthView(access(), "https://app.test");
    expect(v.results.ownerEntered).toEqual({ won: 1, lost: 0, valueMinor: 125000 });
    expect(v.results.verified).toEqual({ won: 0, valueMinor: 0 });
  });

  it("members can't approve; unpaid workspaces can't send", async () => {
    const r = await ingest({ id: "f12" });
    const at = await S.processOpportunity(r.opportunityId, { text: goodDraft as never });
    await expect(S.approveAttempt(access("member"), at!.id)).rejects.toMatchObject({ status: 403 });
    tables.adsWorkspace[0].adsPlan = "trial";
    await expect(S.approveAttempt(access(), at!.id)).rejects.toMatchObject({ status: 402 });
  });
});

const P = await import("../pipeline");

describe("opt-out link", () => {
  it("every live reply carries an opt-out link + one-click headers; the link marks do-not-contact", async () => {
    tables.adsFeatureFlag.push({ id: "f", key: "sys_inquiry_reply", enabled: true });
    await S.setStandingPolicy(access(), { autoSend: true, agreed: true });
    const r = await ingest({ id: "o1" });
    const at = await S.processOpportunity(r.opportunityId, { text: goodDraft as never });
    expect(at?.state).toBe("sent");
    const mail = sent.find((m) => m.to === "jane@example.com")!;
    const url = mail.text.match(/https?:\/\/\S+opt-out\?t=\S+/)![0];
    expect(mail.headers?.["List-Unsubscribe"]).toBe(`<${url}>`);
    expect(mail.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect((at!.payload as { text: string }).text).not.toContain("opt-out"); // the approved text stays as approved
    const t = decodeURIComponent(new URL(url).searchParams.get("t")!);
    expect(await S.optOutByToken(t.slice(0, -1) + (t.endsWith("a") ? "b" : "a"))).toBe(false);
    expect(await S.optOutByToken(t)).toBe(true);
    expect((tables.growthOpportunity[0] as Row).consent).toBe("opted_out");
    // Same person writes again: suppressed, nothing sent.
    const again = await ingest({ id: "o2", message: "Me again" });
    const at2 = await S.processOpportunity(again.opportunityId, { text: goodDraft as never });
    expect(at2).toMatchObject({ state: "denied", decisionReasons: ["suppressed"] });
    expect(sent.filter((m) => m.to === "jane@example.com")).toHaveLength(1);
  });

  it("no signing secret = no opt-out link = nothing sent for real (dry run)", async () => {
    tables.adsFeatureFlag.push({ id: "f", key: "sys_inquiry_reply", enabled: true });
    await S.setStandingPolicy(access(), { autoSend: true, agreed: true });
    const r = await ingest({ id: "o3" });
    delete process.env.GROWTH_INBOUND_SECRET;
    const prev = process.env.LIFECYCLE_EMAIL_SECRET; delete process.env.LIFECYCLE_EMAIL_SECRET;
    try {
      const at = await S.processOpportunity(r.opportunityId, { text: goodDraft as never });
      expect(at).toMatchObject({ state: "approved", mode: "dry_run" });
      expect(sent).toHaveLength(0);
    } finally { if (prev) process.env.LIFECYCLE_EMAIL_SECRET = prev; }
  });
});

describe("onboarding", () => {
  it("URL -> reuses a fresh website read, or queues one brand_refresh job (no HTTP to the engine)", async () => {
    await expect(S.startBriefFromUrl(access(), "not a url")).rejects.toMatchObject({ status: 400 });
    await S.startBriefFromUrl(access(), "acmeplumbing.com");
    expect(tables.brandProfile).toMatchObject([{ workspaceId: WS, domain: "acmeplumbing.com", url: "https://acmeplumbing.com" }]);
    expect(refreshCalls).toHaveLength(1);
    let v = await S.loadGrowthView(access(), "https://app.test");
    expect(v.onboarding.status).toBe("reading");
    // The engine job fills the profile.
    Object.assign(tables.brandProfile[0], { name: "Acme Plumbing", mainOffer: "Drain cleaning", audience: "Homeowners", facts: [{ claim: "Serving 78701 and 78702 since 1998", sourceUrl: "https://acmeplumbing.com/about" }], updatedAt: new Date() });
    refreshState = { state: "done" };
    v = await S.loadGrowthView(access(), "https://app.test");
    expect(v.onboarding.status).toBe("ready");
    expect(v.onboarding.proposal).toMatchObject({ offers: [{ text: "Drain cleaning", assumed: true }], zips: ["78701", "78702"] });
    // Pasting again with a fresh read: no new job.
    await S.startBriefFromUrl(access(), "https://www.acmeplumbing.com/");
    expect(refreshCalls).toHaveLength(1);
  });

  it("confirming the brief needs an offer and a success definition (no service area for online/global); stamps the milestone once", async () => {
    // Prod bug 10 Dec: a long website offer + no service area must confirm fine for a global professional service.
    const longOffer = "Tech consulting, private AI systems, business automation, websites, business development, and fund administration that remove operational bottlenecks and help businesses grow and scale.";
    await expect(S.saveBrief(access(), { brief: { offer: longOffer, services: [longOffer], successDefinition: "booked_consult", reach: "online" }, confirm: false })).resolves.toBeTruthy();
    await expect(S.saveBrief(access(), { brief: { offer: "Drain cleaning" }, confirm: true })).rejects.toMatchObject({ status: 400 });
    await S.saveBrief(access(), { brief: { offer: "Drain cleaning", successDefinition: "booked_estimate", serviceZips: ["78701"], sources: [{ text: "x", url: "https://a.test" }] }, confirm: true });
    const first = (tables.growthService[0] as Row).briefConfirmedAt as Date;
    expect(first).toBeInstanceOf(Date);
    await S.saveBrief(access(), { brief: { offer: "Drain cleaning", successDefinition: "booked_estimate", serviceZips: ["78701"] }, confirm: true });
    expect((tables.growthService[0] as Row).briefConfirmedAt).toBe(first);
    await expect(S.saveBrief(access("member"), { brief: {} })).rejects.toMatchObject({ status: 403 });
  });

  it("'Send a test inquiry' lands a labelled draft in Needs your approval and records time to first action", async () => {
    await S.saveBrief(access(), { brief: { offer: "Drain cleaning", successDefinition: "booked_estimate", serviceZips: ["78701"] }, confirm: true });
    const at = await S.sendTestInquiry(access(), "https://app.test", { text: goodDraft as never });
    expect(at).toMatchObject({ state: "needs_approval" });
    expect(tables.growthOpportunity[0]).toMatchObject({ mode: "test", zip: "78701", contactEmail: "owner@acme.test" });
    const v = await S.loadGrowthView(access(), "https://app.test");
    expect(v.needsApproval.map((i) => i.opportunity?.mode)).toEqual(["test"]);
    expect(v.onboarding.hasTestAction).toBe(true);
    expect(v.onboarding.minutes.toFirstTest).toBeGreaterThanOrEqual(10);
    expect(v.onboarding.minutes.firstActionWithin30).toBe(true);
    // Approving a test never sends to anyone.
    const done = await S.approveAttempt(access(), at!.id);
    expect(done).toMatchObject({ state: "approved", mode: "test" });
    expect(sent.every((m) => m.subject.startsWith("[TEST]"))).toBe(true);
  });
});

describe("sweep (engine): finishes what a crash left behind", () => {
  const deps = (now: number) => ({ ...S.webDeps("https://app.test", { text: goodDraft as never }), now: () => now });
  it("drafts orphaned opportunities after the grace period, once; skips paused workspaces; dispatches stuck drafts", async () => {
    const r = await ingest({ id: "s1" }); // saved, never processed (crash)
    const now = Date.now();
    expect(await P.sweepOwnerGrowth(deps(now))).toMatchObject({ drafted: 0 }); // inside grace: the web may still be on it
    const later = now + 3 * 60_000;
    expect(await P.sweepOwnerGrowth(deps(later))).toMatchObject({ drafted: 1 });
    expect(await P.sweepOwnerGrowth(deps(later))).toMatchObject({ drafted: 0 });
    expect(attempts()).toHaveLength(1);
    expect(attempts()[0]).toMatchObject({ opportunityId: r.opportunityId, state: "needs_approval" });

    await S.setPaused(access(), true);
    await ingest({ id: "s2" });
    expect(await P.sweepOwnerGrowth(deps(later))).toMatchObject({ drafted: 0, skippedPaused: 1 });
    await S.setPaused(access(), false);
    expect(await P.sweepOwnerGrowth(deps(later))).toMatchObject({ drafted: 1 });

    // A draft written but never dispatched (crash between create and dispatch).
    const r3 = await ingest({ id: "s3" });
    tables.growthActionAttempt.push({ id: "stuck", workspaceId: WS, opportunityId: r3.opportunityId, workflow: "inquiry_first_response", channel: "email", recipient: "jane@example.com", state: "drafted", mode: "dry_run", decisionReasons: [], sendCount: 0, costMinor: 0, payload: { subject: "Hi", text: "Hello" }, payloadHash: "h", idempotencyKey: `inquiry_first_response:${r3.opportunityId}`, evidence: {}, providerRef: null, policyId: null, policyVersion: null, createdAt: new Date(now), updatedAt: new Date(now) });
    expect(await P.sweepOwnerGrowth(deps(later))).toMatchObject({ dispatched: 1 });
    expect(tables.growthActionAttempt.find((a) => a.id === "stuck")).toMatchObject({ state: "needs_approval" });
  });
});

describe("verified results (batch 2)", () => {
  const pay = (over: Record<string, unknown> = {}) => ({ provider: "stripe" as const, providerPaymentId: "in_1", kind: "invoice" as const, mode: "live" as const, amountMinor: 45000, currency: "USD", customerEmail: "jane@example.com", paymentIntentId: "pi_1", reference: null, occurredAt: Date.now(), ...over });

  it("Stripe payment by explicit reference: verified once, refund tracked, first verified result stamped", async () => {
    tables.growthService = [{ id: "svc", workspaceId: WS, status: "active", firstVerifiedResultAt: null, brief: {} }];
    const r = await ingest({ id: "p1" });
    const first = await R.recordPayment(WS, pay({ reference: r.opportunityId }));
    expect(first).toEqual({ status: "new", opportunityId: r.opportunityId });
    expect((await R.recordPayment(WS, pay({ reference: r.opportunityId }))).status).toBe("same"); // replay: counted once
    expect(tables.growthPayment).toHaveLength(1);
    const o = tables.growthOpportunity[0] as Row;
    expect(o).toMatchObject({ outcome: "won", outcomeEvidence: "provider", outcomeLink: "reference", outcomeValueMinor: 45000, currency: "USD", stage: "won" });
    expect((tables.growthService[0] as Row).firstVerifiedResultAt).toBeInstanceOf(Date);
    await R.applyStripeRefunds(WS, [{ id: "re_1", amount: 5000, currency: "usd", payment_intent: "pi_1" }]);
    await R.applyStripeRefunds(WS, [{ id: "re_1", amount: 5000, currency: "usd", payment_intent: "pi_1" }]);
    expect(tables.growthPayment[0]).toMatchObject({ refundedMinor: 5000, status: "partially_refunded" });
    expect((tables.growthOpportunity[0] as Row).outcomeValueMinor).toBe(40000);
  });

  it("same email only = association; test payments never touch live inquiries", async () => {
    const r = await ingest({ id: "p2" });
    (tables.growthOpportunity[0] as Row).receivedAt = new Date(Date.now() - 60_000);
    await R.recordPayment(WS, pay({ providerPaymentId: "in_t", mode: "test" }));
    expect((tables.growthOpportunity[0] as Row).outcome).toBeNull();
    await R.recordPayment(WS, pay());
    expect(tables.growthPayment.find((p) => p.providerPaymentId === "in_1")).toMatchObject({ opportunityId: r.opportunityId, link: "association" });
    expect((tables.growthOpportunity[0] as Row).outcomeLink).toBe("association");
  });

  it("Meta leads mirror into the inbox once, only for workspaces using the service", async () => {
    const lead = { workspaceId: WS, leadgenId: "L1", pageId: "P", name: "Al", email: "al@x.co", phone: null, zip: null, answers: [], receivedAt: new Date() };
    expect(await R.mirrorMetaLead(lead, { process: false })).toBeNull(); // no GrowthService yet
    tables.growthService = [{ id: "svc", workspaceId: WS, status: "active", digestOptIn: false, digestSentAt: null, brief: {} }];
    expect(await R.mirrorMetaLead(lead, { process: false })).toMatchObject({ source: "meta_lead", sourceObjectId: "L1" });
    expect(await R.mirrorMetaLead(lead, { process: false })).toBeNull();
    expect(tables.growthOpportunity).toHaveLength(1);
  });

  it("weekly digest: flag off sends nothing; on sends once a week to opted-in owners", async () => {
    tables.growthService = [{ id: "svc", workspaceId: WS, status: "active", digestOptIn: true, digestSentAt: null, brief: {} }];
    const mails: Array<{ to: string; subject: string }> = [];
    const send = (async (m: { to: string; subject: string }) => { mails.push(m); return "sent"; }) as never;
    expect(await R.sendDueDigests("https://x", new Date(), { send })).toMatchObject({ sent: 0, skipped: expect.stringContaining("sys_growth_digest") });
    tables.adsFeatureFlag.push({ id: "f2", key: "sys_growth_digest", enabled: true });
    expect((await R.sendDueDigests("https://x", new Date(), { send })).sent).toBe(1);
    expect((await R.sendDueDigests("https://x", new Date(), { send })).sent).toBe(0);
    expect(mails).toEqual([expect.objectContaining({ to: "owner@acme.test", subject: "Acme: your week with Ozzy", text: expect.stringContaining("not enough data") })]);
  });
});

describe("providers: Cal.com, QuickBooks, owner-confirmed payment", async () => {
  const P = await import("../providers-server");
  const { createHmac } = await import("node:crypto");
  const { encryptToken, tokenKey } = await import("@/lib/ads/meta/core/crypto");
  const KEY = Buffer.alloc(32, 7).toString("base64");
  const sealed = (s: string) => encryptToken(s, tokenKey(KEY));
  beforeEach(() => { vi.stubEnv("ADS_TOKEN_KEY", KEY); });
  const booking = (trigger: string, email = "jane@example.com") => JSON.stringify({ triggerEvent: trigger, createdAt: new Date().toISOString(), payload: { title: "Consult", startTime: "2026-12-20T15:00:00Z", organizer: { email: "owner@acme.test" }, attendees: [{ email, name: "Jane" }], uid: "BK1" } });
  const sign = (b: string, s = "whsec") => createHmac("sha256", s).update(b).digest("hex");

  it("Cal.com: bad signature refused; booking links by email, replay ignored, cancel moves the stage; unknown email creates a calcom inquiry", async () => {
    tables.growthConnection = [{ id: "c1", workspaceId: WS, provider: "calcom", status: "connected", mode: "live", authKind: "webhook_secret", webhookSecretEnc: sealed("whsec"), lastEventAt: null, meta: {} }];
    const r = await ingest({ id: "cal1" });
    Object.assign(tables.growthOpportunity[0]!, { stage: "responded", stageAt: new Date(Date.now() - 60_000) });
    const b = booking("BOOKING_CREATED");
    expect(await P.ingestCalcomWebhook(WS, b, sign(b, "wrong"))).toMatchObject({ status: 401 });
    expect(await P.ingestCalcomWebhook("ws_none", b, sign(b))).toMatchObject({ status: 404 });
    expect(await P.ingestCalcomWebhook(WS, b, sign(b))).toMatchObject({ status: 200, result: "updated" });
    expect(tables.growthOpportunity[0]).toMatchObject({ id: r.opportunityId, stage: "booked" });
    expect(await P.ingestCalcomWebhook(WS, b, sign(b))).toMatchObject({ result: "no_change" }); // redelivery: nothing moves, no second feed line
    expect((tables.marketingAction ?? []).filter((m) => m.kind === "stage_updated")).toHaveLength(1);
    const c = booking("BOOKING_CANCELLED");
    expect(await P.ingestCalcomWebhook(WS, c, sign(c))).toMatchObject({ result: "updated" });
    expect(tables.growthOpportunity[0]!.stage).toBe("cancelled");
    const n = booking("BOOKING_CREATED", "new@lead.co");
    expect(await P.ingestCalcomWebhook(WS, n, sign(n))).toMatchObject({ result: "created" });
    expect(tables.growthOpportunity.find((o) => o.contactEmail === "new@lead.co")).toMatchObject({ source: "calcom", stage: "booked", mode: "live" });
    expect(tables.growthConnection[0]!.lastEventAt).toBeInstanceOf(Date);
  });

  it("Cal.com connect without a key generates a webhook secret; the owner view shows URL + secret", async () => {
    tables.growthService = [{ id: "svc", workspaceId: WS, status: "active", inboundKeyVersion: 1, brief: {}, digestOptIn: false }];
    await P.connectCalcom(access(), {}, "https://www.komendly.com");
    const row = tables.growthConnection[0]!;
    expect(row).toMatchObject({ provider: "calcom", authKind: "webhook_secret", status: "connected" });
    const v = P.providerConnectionsView({ calcom: row as never, quickbooks: null }, { origin: "https://www.komendly.com", workspaceId: WS, canDecide: true });
    expect(v.calcom).toMatchObject({ webhookUrl: `https://www.komendly.com/api/integrations/calcom/webhook/${WS}` });
    expect(v.calcom!.webhookSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(P.providerConnectionsView({ calcom: row as never, quickbooks: null }, { origin: "https://x", workspaceId: WS, canDecide: false }).calcom!.webhookSecret).toBeNull();
    await expect(P.connectCalcom(access("member"), {}, "https://x")).rejects.toMatchObject({ status: 403 });
  });

  it("QuickBooks: payment on an invoice created after the inquiry = verified reference; replay deduped; void reverses", async () => {
    vi.stubEnv("INTUIT_CLIENT_ID", "cid"); vi.stubEnv("INTUIT_CLIENT_SECRET", "csec"); vi.stubEnv("INTUIT_ENV", "production");
    const r = await ingest({ id: "q1" });
    (tables.growthOpportunity[0] as Row).receivedAt = new Date(Date.now() - 5 * 86_400_000);
    tables.growthConnection = [{ id: "qc", workspaceId: WS, provider: "quickbooks", status: "connected", mode: "live", authKind: "oauth", externalAccountId: "310687", secretEnc: sealed("at"), refreshTokenEnc: sealed("rt"), tokenExpiresAt: new Date(Date.now() + 3_600_000), refreshingUntil: null, lastEventAt: null, meta: {} }];
    let voided = false;
    const f = (async (url: string) => {
      const u = String(url);
      const body = u.includes("/payment/") ? { Payment: voided ? { Id: "77", TotalAmt: 0, PrivateNote: "Voided" } : { Id: "77", TotalAmt: 30000, TxnDate: new Date().toISOString().slice(0, 10), CurrencyRef: { value: "USD" }, Line: [{ LinkedTxn: [{ TxnId: "130", TxnType: "Invoice" }] }] } }
        : u.includes("/invoice/") ? { Invoice: { Id: "130", BillEmail: { Address: "jane@example.com" }, MetaData: { CreateTime: new Date(Date.now() - 2 * 86_400_000).toISOString() } } } : {};
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const ch = [{ realmId: "310687", entity: "Payment", id: "77", operation: "Create", at: Date.now() }];
    expect(await P.ingestQboChanges(ch, { fetch: f })).toEqual({ payment: 1 });
    expect(tables.growthPayment[0]).toMatchObject({ provider: "quickbooks", providerPaymentId: "77", amountMinor: 3_000_000, opportunityId: r.opportunityId, link: "reference", mode: "live" });
    expect(tables.growthOpportunity[0]).toMatchObject({ outcome: "won", outcomeEvidence: "provider", outcomeLink: "reference" });
    expect(await P.ingestQboChanges(ch, { fetch: f })).toEqual({ duplicate: 1 });
    voided = true;
    expect(await P.ingestQboChanges([{ ...ch[0]!, operation: "Void" }], { fetch: f })).toEqual({ voided: 1 });
    expect(tables.growthPayment[0]).toMatchObject({ status: "refunded", refundedMinor: 3_000_000 });
    expect(tables.growthPayment).toHaveLength(1);
  });

  it("owner marks paid with a bank record: owner-entered (not verified), proof kept for later matching", async () => {
    const r = await ingest({ id: "own1" });
    await S.recordOwnerOutcome(access(), r.opportunityId, { outcome: "paid", value: "30,000", paidOn: "2026-12-01", bankReference: "FEDWIRE 20261201 IMAD 123", accountLast4: "4321", note: "Wire from client" });
    expect(tables.growthOpportunity[0]).toMatchObject({ outcome: "won", outcomeEvidence: "owner", outcomeValueMinor: 3_000_000, outcomeProof: expect.objectContaining({ type: "bank_record", bankReference: "FEDWIRE 20261201 IMAD 123", accountLast4: "4321", paidOn: "2026-12-01" }) });
    const v = await S.loadGrowthView(access(), "https://app.test");
    expect(v.results.verified).toEqual({ won: 0, valueMinor: 0 });
    expect(v.results.ownerEntered).toEqual({ won: 1, lost: 0, valueMinor: 3_000_000 });
    expect(v.results.ownerBankRecord).toEqual({ won: 1, valueMinor: 3_000_000 });
    await expect(S.recordOwnerOutcome(access(), r.opportunityId, { outcome: "paid" })).rejects.toMatchObject({ status: 400 });
  });
});

describe('repeat service without a session (mock mail and invoices)', () => {
  it.each([
    ['local service','Slow drain','Is the slow drain in a bathroom or the kitchen?'],
    ['professional service','Proposal consultation','What would you like to discuss in the consultation?'],
    ['Komendly','Ad pack question','Which ad format are you looking for?'],
  ])('%s: one approval, two independent inquiries, replay and payment reconciliation', async (business,message,question) => {
    tables.adsWorkspace[0].name = business;
    tables.adsFeatureFlag.push({ id: 'f', key: 'sys_inquiry_reply', enabled: true });
    await S.setStandingPolicy(access(), { autoSend:true, zips:['10001'], maxSendsPerDay:2, agreed:true });
    // From here on, only inbound and engine calls: no session or owner decisions.
    const at = Date.now() + 3 * 60_000;
    const deps = S.webDeps('https://app.test',{now:()=>at,text:async()=>({text:'',json:{handoff:false,handoffReason:'',subject:'Thanks for reaching out',text:`Hi Jane, thanks for reaching out. ${question}\n\n${business}`,factsUsed:[]}})});
    for (const n of [1,2]) {
      const email = `contact${n}@example.com`;
      const body = {id:`fresh-${n}`,email,message};
      const {opportunityId} = await ingest(body);
      await P.sweepOwnerGrowth(deps);
      expect(attempts().find(a=>a.opportunityId===opportunityId)?.decisionReasons).toEqual([]);
      expect(attempts().find(a=>a.opportunityId===opportunityId)).toMatchObject({state:'sent',sendCount:1,providerRef:expect.stringContaining('<growth-')});
      expect(sent.filter(m=>m.to===email)).toHaveLength(1);
      const receipt = { provider:'stripe' as const, providerPaymentId:`in_${n}`, kind:'invoice' as const, mode:'live' as const, amountMinor:900, currency:'USD', customerEmail:email, paymentIntentId:`pi_${n}`, reference:opportunityId, occurredAt:at+1000 };
      expect((await R.recordPayment(WS,receipt)).status).toBe('new');
      expect((await R.recordPayment(WS,receipt)).status).toBe('same');
      expect((await ingest(body)).status).toBe('duplicate');
      await P.sweepOwnerGrowth(deps);
      expect(tables.growthOpportunity.find(o=>o.id===opportunityId)).toMatchObject({outcome:'won',outcomeLink:'reference',outcomeValueMinor:900});
      expect(sent).toHaveLength(n);
    }
    expect(tables.growthPayment).toHaveLength(2);
    expect(tables.growthPolicy).toHaveLength(1);
    await ingest({id:'over-limit',email:'third@example.com',message});
    await P.sweepOwnerGrowth(deps);
    expect(sent.some(m=>m.to==='third@example.com')).toBe(false);
  });
});

it('an exact approval cannot expand a lower standing daily cap', async () => {
  tables.adsFeatureFlag.push({ id: 'f', key: 'sys_inquiry_reply', enabled: true });
  await S.setStandingPolicy(access(), {autoSend:true, zips:['10001'], maxSendsPerDay:1, agreed:true});
  const outside = await ingest({id:'outside',zip:'90001',email:'outside@example.com'});
  const held = await S.processOpportunity(outside.opportunityId, {text:goodDraft});
  expect(held?.state).toBe('needs_approval');
  const inside = await ingest({id:'inside'});
  expect((await S.processOpportunity(inside.opportunityId, {text:goodDraft}))?.state).toBe('sent');
  const reviewed = await S.approveAttempt(access(),held!.id,{});
  expect(reviewed?.decisionReasons).toContain('stop_trigger_daily_cap');
  expect(sent.some(m=>m.to==='outside@example.com')).toBe(false);
});

import { createHmac } from 'node:crypto';

describe('Komendly website pilot (fake transport only)', () => {
  it.each(['signed', 'missing', 'expired', 'tampered', 'forwarded', 'inferred email', 'other site', 'wrong workspace', 'plan ended', 'approval predates brief', 'duplicate', 'paused', 'kill switch'])('%s', async scenario => {
    const secret = 'fixture-only-test-credential-32-characters';
    vi.stubEnv('KOMENDLY_SITE_SIGNING_SECRET', secret);
    vi.stubEnv('KOMENDLY_INQUIRY_WORKSPACE_ID', WS);
    try {
      tables.adsFeatureFlag.push({ id: 'f', key: 'sys_inquiry_reply', enabled: scenario !== 'kill switch' });
      await S.setStandingPolicy(access(), {autoSend:true, zips:[], maxSendsPerDay:1, agreed:true});
      const now = Date.now();
      tables.growthService[0].siteUrl = scenario==='other site' ? 'https://komendly.com.example.net' : 'https://www.komendly.com';
      tables.growthService[0].briefConfirmedAt = new Date(now + (scenario==='approval predates brief'?1000:-1000));
      if(scenario==='paused') await S.setPaused(access(), true);
      if(scenario==='plan ended') tables.adsWorkspace[0].subscriptionStatus='canceled';
      const data = {id:'pilot-1',source:scenario==='forwarded'?'email_forward':'web_form',sourceAccountId:'komendly.com:first-party:v1',
        email:scenario==='inferred email'?undefined:'jane@example.com',message:'Question about my pack. jane@example.com'};
      const timestamp = String(scenario==='expired'?now-360000:now);
      const mac = createHmac('sha256', secret).update(JSON.stringify(['site-v1',WS,timestamp,data])).digest('hex');
      if(scenario==='tampered') data.email='different@example.com';
      const signature = scenario==='missing' ? undefined : `${timestamp}.${mac}`;
      const r = await S.ingestInbound(WS,token(),data,now,signature);
      if(scenario==='wrong workspace') vi.stubEnv('KOMENDLY_INQUIRY_WORKSPACE_ID','other');
      const deps = S.webDeps('https://www.komendly.com',{text:goodDraft});
      const attempt = await P.processOpportunity(deps,r.opportunityId);
      if(scenario==='duplicate') {
        const replay = await S.ingestInbound(WS,token(),data,now,signature);
        expect(replay.status).toBe('duplicate');
        await P.processOpportunity(deps,replay.opportunityId);
      }
      if(['signed','duplicate'].includes(scenario)) {
        expect(attempt?.state).toBe('sent');
        expect(sent.map(m=>m.to)).toEqual(['jane@example.com']);
      } else {
        expect(sent).toHaveLength(0);
        if(scenario!=='paused' && scenario!=='kill switch') expect(attempt?.decisionReasons).toContain('outside_site_pilot');
      }
    } finally {vi.unstubAllEnvs()}
  });
});

import { pilotApprovalText } from '../contracts';
import { pilotEligible,validPilotRule } from '../internal-pilot';

describe('internal first-reply pilot, no paid entitlement',()=>{
  it.each(['approved','no signature','different owner','other desk','ordinary trial','no approval','switch off','missing verification','over cap','revoke','paused','expired','nonpricing','other site'])('dispatch: %s',async scenario=>{
    const key = 'a-local-fixture-never-for-live-mail-000';
    const ws = tables.adsWorkspace[0];
    Object.assign(ws,{adsPlan:'trial',subscriptionStatus:'none'});
    vi.stubEnv('KOMENDLY_INQUIRY_WORKSPACE_ID',WS);
    vi.stubEnv('KOMENDLY_SITE_SIGNING_SECRET',key);
    vi.stubEnv('KOMENDLY_PRICING_INQUIRIES','practice');
    vi.stubEnv('DATABASE_URL','postgresql://testowner:dummy@127.0.0.1:49781/postgres');
    vi.stubEnv('KOMENDLY_TEST_DESK_BINDING',P.sha256(`site-pilot:v1:${WS}:u1`));
    try {
      const service=await S.ensureService(WS);
      Object.assign(tables.growthService[0],{siteUrl:'https://www.komendly.com',briefConfirmedAt:new Date(Date.now()-60000),status:'active'});
      const input = {...service,siteUrl:'https://www.komendly.com',briefConfirmedAt:new Date()};
      const workspace=access().workspace;
      expect(pilotEligible(WS,workspace,input)).toBe(true);
      expect(pilotEligible(WS+'copy',workspace,input)).toBe(false);
      expect(pilotEligible(WS,{...workspace,ownerId:'stranger'},input)).toBe(false);
      expect(pilotEligible(WS,{...workspace,suspendedAt:new Date()},input)).toBe(false);
      expect(pilotEligible(WS,workspace,{...input,siteUrl:'https://komendly.com.example.com'})).toBe(false);
      const rule={autoSend:true,maxSendsPerDay:2,agreed:true,approvalText:pilotApprovalText(2,new Date(Date.now()+90*86400000).toISOString().slice(0,10),null)};
      await expect(S.setStandingPolicy(access('member'),rule)).rejects.toMatchObject({status:403});
      await expect(S.setStandingPolicy(access(),{...rule,approvalText:undefined})).rejects.toMatchObject({status:409});
      await expect(S.setStandingPolicy(access(),{...rule,maxSendsPerDay:6})).rejects.toMatchObject({status:403});
      await expect(S.setStandingPolicy(access(),{...rule,allowPrices:true})).rejects.toMatchObject({status:403});
      if(scenario==='ordinary trial'){
        vi.stubEnv('KOMENDLY_TEST_DESK_BINDING','');
        await expect(S.setStandingPolicy(access(),rule)).rejects.toMatchObject({status:402});return;
      }
      if(scenario!=='no approval'){
        const p=await S.setStandingPolicy(access(),rule);
        expect(validPilotRule(p!)).toBe(true);
      }
      expect(ws).toMatchObject({adsPlan:'trial',subscriptionStatus:'none'});
      // With only the global switch on, no pilot mail. With only the pilot on, no general send permission.
      tables.adsFeatureFlag.push({id:'switch',key:'sys_inquiry_reply',enabled:scenario==='switch off'},
        {id:'internal',key:'sys_komendly_website_first_reply',enabled:scenario!=='switch off'});
      if(scenario==='other desk') vi.stubEnv('KOMENDLY_INQUIRY_WORKSPACE_ID','other');
      if(scenario==='different owner') ws.ownerId='other';
      if(scenario==='over cap') tables.growthPolicy[0].stopTriggers={maxSendsPerDay:20,maxRecentFailures:3};
      if(scenario==='expired') tables.growthPolicy[0].expiresAt=new Date(Date.now()-1000);
      if(scenario==='revoke') await S.setStandingPolicy(access(),{autoSend:false,agreed:true});
      if(scenario==='paused') await S.setPaused(access(),true);
      if(scenario==='other site') tables.growthService[0].siteUrl='https://example.org';
      const now=Date.now();
      const body={id:scenario==='nonpricing'?'other':'pricing-123',source:'web_form',email:'shopper@example.com',message:'Which pack can I use for a seasonal sale?',fields:{page:'/pricing',verified_visitor:scenario==='missing verification'?'no':'yes'}};
      const mac=createHmac('sha256',key).update(JSON.stringify(['site-v1',WS,String(now),body])).digest('hex');
      const {opportunityId}=await S.ingestInbound(WS,token(),body,now,scenario==='no signature'?undefined:`${now}.${mac}`);
      const deps=S.webDeps('https://www.komendly.com',{text:goodDraft});
      const attempt=await P.processOpportunity(deps,opportunityId);
      await P.processOpportunity(deps,opportunityId);
      if(scenario==='approved') {
        expect(tables.growthOpportunity[0]).toMatchObject({sourceAccountId:'komendly.com:first-party:v1',details:{verified_visitor:'yes'}});
        expect(attempt?.decisionReasons).toEqual([]);
        expect(attempt).toMatchObject({state:'sent',sendCount:1});
      }
      expect(sent.filter(m=>m.to==='shopper@example.com')).toHaveLength(scenario==='approved'?1:0);
      expect(sent.every(m=>m.to==='owner@acme.test'||m.to==='shopper@example.com')).toBe(true);
      expect(ws).toMatchObject({adsPlan:'trial',subscriptionStatus:'none'});
    } finally {vi.unstubAllEnvs()}
  });
});
