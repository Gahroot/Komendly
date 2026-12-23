// Captain: editing a still ad from chat, and Google Ads (status + create/start/pause cards). Engine side: no Google writes, no network.
import { describe, expect, it, vi } from "vitest";
import { CAPTAIN_AD_EDIT_EVENT, CAPTAIN_FLAG, CAPTAIN_LIMITS_EVENT, CAPTAIN_PROPOSAL_EVENT, CAPTAIN_TOOLS, captainProposalSchema, type CaptainToolArgs, type CaptainToolName } from "../../src/lib/captain/contracts";
import { CAPTAIN_GOOGLE_MAX_EVENT, combinedLimitProblem, googleBudgetPlan, googleCommitted } from "../../src/lib/captain/google-plan";
import type { GoogleLive } from "../../src/lib/ads/google/core/live";
import { readAccountInfo } from "../../src/lib/ads/google/core/ops";
import { briefIsOwn, siteFacts } from "../src/captain/own-business";
import { editAdTool } from "../src/captain/edit-ad";
import { captainFollowupTick } from "../src/captain/followup";
import type { GoogleCampaignRow } from "../src/captain/store";
import { jsonEqual, runTool, ToolRefusal, writeProposal, type ToolEnv } from "../src/captain/tools";
import { fakeStore, NOW } from "./helpers/captain-fakes";

type F = ReturnType<typeof fakeStore>;
function env(f: F): ToolEnv {
  let n = 0;
  return { store: f.store, ws: f.state.workspaces.get("ws1")!, session: f.state.sessions.get("sess1")!, userId: "owner1", assistantMessageId: "a1", now: NOW, nextBlockId: () => `b${++n}`, cache: new Map() };
}
const run = (f: F, tool: CaptainToolName, args: unknown) => runTool(env(f), tool, CAPTAIN_TOOLS[tool].parse(args) as never);
const proposals = (f: F) => f.state.adsEvents.filter((e) => e.name === CAPTAIN_PROPOSAL_EVENT).map((e) => captainProposalSchema.parse(e.props));

// ---------------------------------------------------------------- editing
const creative = { id: "ad1", runId: "run1", headline: "New words", body: null, kind: "static", status: "ready", createdAt: NOW, previewAssetId: "as1", version: "e1" };
function withAd(path: "template" | "composed" = "template", over: Record<string, unknown> = {}) {
  const f = fakeStore();
  f.state.editable.set("ad1", { id: "ad1", runId: "run1", kind: "static", status: "ready", visualBrief: { spec: { headline: "Old" }, render: { path } }, hasEdits: false, ...over });
  f.state.creatives.set("ad1", creative);
  return f;
}
const edit = (f: F, args: unknown, waitMs = 0) => editAdTool(env(f), CAPTAIN_TOOLS.edit_ad.parse(args) as CaptainToolArgs<"edit_ad">, { waitMs, pollMs: 1 });

describe("edit_ad", () => {
  it("changes a template ad right away, shows the new version, and never claims live ads changed", async () => {
    const f = withAd();
    const out = await edit(f, { adId: "ad1", headline: "New words" });
    expect(f.state.editJobs).toEqual([{ type: "edit", adId: "ad1", id: expect.any(String), patch: { headline: "New words" } }]);
    expect(out.blocks[0]).toMatchObject({ kind: "ads", items: [{ id: "ad1", headline: "New words" }] });
    expect(out.text).toMatch(/Done \(free\).*Copies already published to Meta or Google are not changed/s);
  });
  it("makes a flat picture editable first, then edits it, then posts the result once", async () => {
    const f = withAd("composed");
    f.state.flags.set("make_editable", true);
    f.state.flags.set(CAPTAIN_FLAG, true);
    const out = await edit(f, { adId: "ad1", headline: "New words" });
    expect(f.state.editJobs.map((j) => j.type)).toEqual(["convert"]);
    expect(out.text).toMatch(/NOT done yet/);
    f.state.sessions.get("sess1")!.status = "idle";
    f.state.jobProgress.set(f.state.editJobs[0]!.id, { state: "working" });
    expect(await captainFollowupTick(f.store, NOW)).toEqual([]);
    f.state.jobProgress.set(f.state.editJobs[0]!.id, { state: "done" });
    for (let i = 0; i < 4; i++) await captainFollowupTick(f.store, NOW);
    expect(f.state.editJobs.map((j) => j.type)).toEqual(["convert", "edit"]);
    expect(f.state.posted).toHaveLength(1);
  });
  it("a failed conversion is reported and never edited", async () => {
    const f = withAd("composed");
    f.state.flags.set("make_editable", true);
    f.state.flags.set(CAPTAIN_FLAG, true);
    await edit(f, { adId: "ad1", headline: "New words" });
    f.state.sessions.get("sess1")!.status = "idle";
    f.state.jobProgress.set(f.state.editJobs[0]!.id, { state: "failed", error: "We couldn't clean this one up. Nothing was changed." });
    await captainFollowupTick(f.store, NOW);
    expect(f.state.posted[0]!.content).toMatch(/couldn't make that change.*Nothing was changed/);
    expect(f.state.editJobs).toHaveLength(1);
  });
  it("a restarted turn follows the first edit instead of editing twice", async () => {
    const f = withAd();
    await edit(f, { adId: "ad1", headline: "New words" });
    await edit(f, { adId: "ad1", headline: "New words" });
    expect(f.state.editJobs).toHaveLength(1);
    expect(f.state.adsEvents.filter((e) => e.name === CAPTAIN_AD_EDIT_EVENT)).toHaveLength(1);
  });
  it("undo needs an earlier edit and goes alone", async () => {
    await expect(edit(withAd(), { adId: "ad1", undo: true })).rejects.toThrow(/nothing to undo/);
    await expect(edit(withAd("template", { hasEdits: true }), { adId: "ad1", undo: true, headline: "x" })).rejects.toThrow(/Undo goes alone/);
    const f = withAd("template", { hasEdits: true });
    await edit(f, { adId: "ad1", undo: true });
    expect(f.state.editJobs[0]).toMatchObject({ type: "edit", patch: null });
  });
  it("refuses videos, foreign ads, and flat pictures while the converter is off; queues nothing", async () => {
    await expect(edit(withAd("template", { kind: "motion" }), { adId: "ad1", headline: "x" })).rejects.toThrow(/Only still ads/);
    await expect(edit(withAd(), { adId: "nope", headline: "x" })).rejects.toBeInstanceOf(ToolRefusal);
    const f = withAd("composed");
    await expect(edit(f, { adId: "ad1", headline: "x" })).rejects.toThrow(/part of the picture/);
    expect(f.state.editJobs).toEqual([]);
  });
  it("without a paid plan or pass it links to plans and changes nothing", async () => {
    const f = withAd();
    Object.assign(f.state.workspaces.get("ws1")!, { adsPlan: "free", subscriptionStatus: "none" });
    const out = await edit(f, { adId: "ad1", headline: "x" });
    expect(out.blocks[0]).toMatchObject({ kind: "notice", tone: "blocked" });
    expect(f.state.editJobs).toEqual([]);
  });
});

// ---------------------------------------------------------------- Google
const RES = "customers/1234567890/campaigns/9";
const live = (over: Partial<GoogleLive> = {}): GoogleLive => ({ serving: "paused", name: "Komendly search", dailyBudgetMinor: 500, sharedBudget: false, spentTodayMinor: 0, ...over });
const row = (over: Partial<GoogleCampaignRow> = {}): GoogleCampaignRow => ({
  id: "gp1", runId: "run1", jobId: "j1", kind: "search", status: "published", error: null, customerId: "1234567890", campaignName: "Komendly search", campaignResource: RES, serving: "paused", policy: "approved", policyIssues: [], metrics: null, ...over,
});
function google(o: { live?: GoogleLive | null; rows?: GoogleCampaignRow[]; canPublish?: boolean; currency?: string; limits?: { dailyMaxMinor: number; monthlyMaxMinor: number } | null } = {}) {
  const liveFn = vi.fn(async () => { if (o.live === null) throw new Error("down"); return new Map([[RES, o.live ?? live()]]); });
  const f = fakeStore({
    googleRows: o.rows ?? [row()],
    google: {
      connected: true, customerId: "1234567890", accountName: "Joe", currency: o.currency ?? "USD",
      readiness: async () => ({ canPublish: o.canPublish ?? true, blockers: o.canPublish === false ? ["Add a payment method."] : [] }) as never,
      geo: async () => [{ kind: "location", id: "2840", name: "United States", type: "Country", countryCode: "US" } as never], live: liveFn,
    },
  });
  for (const k of ["google_publish", "sys_ozzy_captain_google"]) f.state.flags.set(k, true);
  if (o.limits !== null) void f.store.addEvent({ workspaceId: "ws1", userId: "owner1", name: CAPTAIN_LIMITS_EVENT, props: { ...(o.limits ?? { dailyMaxMinor: 1000, monthlyMaxMinor: 30000 }), currency: "USD", preapproved: [], setAt: NOW.toISOString(), setByUserId: "owner1" } });
  return f;
}
const SEARCH = {
  headlines: ["Plumbing done right", "Local plumbers", "Book a visit online"], descriptions: ["Friendly plumbers who turn up on time.", "Tell us the problem and book a visit."],
  keywords: [{ text: "plumber near me", match: "PHRASE" }], areas: ["United States"], dailyMaxMinor: 1000, why: "People search for this every day.",
};

describe("Google money rules", () => {
  it("budget is half the daily maximum, because Google may spend double in a day", () => {
    expect(googleBudgetPlan(1000, "USD")).toMatchObject({ ok: true, dailyBudgetMinor: 500, worstDayMinor: 1000, worstMonthMinor: 15200 });
    expect(googleBudgetPlan(1001, "USD").worstDayMinor).toBeLessThanOrEqual(1001);
    expect(googleBudgetPlan(1000, "JPY").ok).toBe(false);
  });
  it("counts running and just-started campaigns, not long-paused or removed ones; another currency is unknown", () => {
    const max = (id: string, at: string, currency = "USD") => ({ v: 1, publishId: id, dailyMaxMinor: 400, currency, proposalId: "p", setByUserId: "u", at });
    const old = new Date(NOW.getTime() - 86_400_000).toISOString();
    const rows = [{ id: "a", serving: "enabled" }, { id: "b", serving: "paused" }, { id: "c", serving: "removed" }, { id: "d", serving: "paused" }, { id: "e", serving: "unknown" }];
    expect(googleCommitted([max("a", old), max("b", old), max("c", old), max("d", NOW.toISOString()), max("e", old)], rows, "USD", NOW)).toEqual({ dailyMinor: 1200, mixed: false });
    expect(googleCommitted([max("a", old, "EUR")], rows, "USD", NOW).mixed).toBe(true);
  });
  it("Google and Meta together stay inside both the daily and the monthly maximum", () => {
    const o = { limits: { dailyMaxMinor: 1000, monthlyMaxMinor: 30000 }, currency: "USD", metaMonthlyLimitMinor: null };
    expect(combinedLimitProblem({ ...o, googleDailyMinor: 500, metaDailyMinor: 500 })).toBeNull();
    expect(combinedLimitProblem({ ...o, googleDailyMinor: 600, metaDailyMinor: 500 })).toMatch(/daily maximum/);
    expect(combinedLimitProblem({ ...o, limits: { dailyMaxMinor: 1000, monthlyMaxMinor: 10000 }, googleDailyMinor: 500, metaDailyMinor: 500 })).toMatch(/monthly maximum/);
  });
});

describe("Google tools", () => {
  it("not connected: says so and links to setup", async () => {
    const f = google();
    f.state.google = { connected: false, reason: "Google Ads isn't connected yet." };
    const out = await run(f, "google_status", {});
    expect(out.blocks[0]).toMatchObject({ kind: "notice", action: { href: "/ads/app/help/google-ads" } });
    await expect(run(f, "propose_google_search", SEARCH)).rejects.toThrow(/isn't connected/);
  });
  it("an unreadable Google answer is Unknown, never $0", async () => {
    const out = await run(google({ live: null }), "google_status", {});
    expect(out.blocks[0]).toMatchObject({ kind: "table", rows: [{ state: "Unknown", budget: "Unknown", today: "Unknown" }] });
  });
  it("prepares one PAUSED search campaign card with the full ad text and the worst day", async () => {
    const f = google({ rows: [] });
    const out = await run(f, "propose_google_search", SEARCH);
    const [p] = proposals(f);
    expect(p).toMatchObject({ action: "google_create", currency: "USD", args: { customerId: "1234567890", dailyBudgetMinor: 500, dailyMaxMinor: 1000, finalUrl: "https://joes.example" } });
    expect(p!.consentText).toMatch(/created PAUSED and spends nothing until I approve starting it separately.*twice a daily budget/s);
    expect(out.blocks.map((b) => b.kind)).toEqual(["table", "proposal"]);
  });
  it("refuses invented numbers, another website, amounts over the limits, no limits, and an account that isn't ready", async () => {
    await expect(run(google(), "propose_google_search", { ...SEARCH, headlines: ["Plumbing done right", "Local plumbers", "Only $49 a visit"] })).rejects.toThrow(/number or price/);
    await expect(run(google(), "propose_google_search", { ...SEARCH, landingUrl: "https://other.example" })).rejects.toThrow(/own site/);
    await expect(run(google(), "propose_google_search", { ...SEARCH, dailyMaxMinor: 2000 })).rejects.toThrow(/daily maximum/);
    await expect(run(google({ limits: null }), "propose_google_search", SEARCH)).rejects.toThrow(/propose_limits/);
    await expect(run(google({ canPublish: false }), "propose_google_search", SEARCH)).rejects.toThrow(/payment method/);
    const off = google();
    off.state.flags.set("sys_ozzy_captain_google", false);
    await expect(run(off, "propose_google_search", SEARCH)).rejects.toThrow(/switched off/);
  });
  it("start card: twice the live budget is the day's maximum; over the limits or a shared budget is refused", async () => {
    const f = google();
    await run(f, "propose_google_state", { publishId: "gp1", change: "start", why: "Start it now please." });
    expect(proposals(f)[0]).toMatchObject({ action: "google_start", args: { publishId: "gp1", dailyMaxMinor: 1000 } });
    expect(proposals(f)[0]!.consentText).toMatch(/up to \$10(\.00)? in one day/);
    await expect(run(google({ live: live({ dailyBudgetMinor: 3000 }) }), "propose_google_state", { publishId: "gp1", change: "start", why: "Start it now please." })).rejects.toThrow(/daily maximum/);
    await expect(run(google({ live: live({ sharedBudget: true }) }), "propose_google_state", { publishId: "gp1", change: "start", why: "Start it now please." })).rejects.toThrow(/plain daily budget/);
  });
  it("another running Google campaign uses up the limit", async () => {
    const f = google({ rows: [row(), row({ id: "gp2", serving: "enabled", campaignResource: "customers/1234567890/campaigns/10" })] });
    await f.store.addEvent({ workspaceId: "ws1", userId: "owner1", name: CAPTAIN_GOOGLE_MAX_EVENT, props: { v: 1, publishId: "gp2", dailyMaxMinor: 600, currency: "USD", proposalId: "p", setByUserId: "owner1", at: NOW.toISOString() } });
    await expect(run(f, "propose_google_state", { publishId: "gp1", change: "start", why: "Start it now please." })).rejects.toThrow(/daily maximum/);
  });
  it("pausing needs no limits and still works with the switch off", async () => {
    const f = google({ limits: null, live: live({ serving: "enabled" }) });
    f.state.flags.set("sys_ozzy_captain_google", false);
    await run(f, "propose_google_state", { publishId: "gp1", change: "pause", why: "Stop it now please." });
    expect(proposals(f)[0]).toMatchObject({ action: "google_pause" });
  });
});

describe("readAccountInfo", () => {
  const read = (customer: unknown) => readAccountInfo({ search: async () => [{ customer }] } as never, "1234567890");
  it("reads the currency a manager-linked account was saved without, and never guesses one", async () => {
    expect(await read({ currencyCode: "EUR", descriptiveName: "Shop", timeZone: "Europe/Paris" })).toEqual({ currency: "EUR", accountName: "Shop", timeZone: "Europe/Paris" });
    expect(await read({ descriptiveName: "Shop" })).toBeNull();
  });
});

describe("whose business the copy is about", () => {
  it("ignores a growth brief written for another business", () => {
    expect(briefIsOwn("blackmountain.example", { domain: "komendly.com" })).toBe(false);
    expect(briefIsOwn("www.Komendly.com", { domain: "komendly.com" })).toBe(true);
    expect(briefIsOwn(null, { domain: "komendly.com" })).toBe(true);
  });
  it("gives Ozzy what the owner's site says", async () => {
    expect(siteFacts([{ claim: "10 static ads free" }, { claim: 3 }, null])).toEqual(["10 static ads free"]);
    const f = fakeStore();
    const brand = f.store.brand;
    f.store.brand = async (w) => ({ ...(await brand(w))!, facts: ["10 static ads free"], readAt: NOW });
    expect((await run(f, "business_memory", {})).text).toMatch(/What their website says \(read \d{4}-\d\d-\d\d\): 10 static ads free\./);
  });
});

describe("proposal jsonb dedupe and abort listener cleanup", () => {
  it("reuses an existing proposal even when Postgres jsonb reorders object keys", async () => {
    expect(jsonEqual({ b: 1, a: { y: 2, x: undefined }, arr: [1, 2] }, { a: { y: 2 }, arr: [1, 2], b: 1 })).toBe(true);
    expect(jsonEqual({ arr: [1, 2] }, { arr: [2, 1] })).toBe(false);
    const f = fakeStore();
    const e = env(f);
    const out1 = await writeProposal(e, { currency: "USD", adAccountId: null }, {
      action: "google_start", title: "Start", summary: "s", consentText: "I approve.",
      args: { publishId: "gp1", dailyMaxMinor: 1000, nested: { b: 2, a: 1 } }, checks: {}, details: [],
    });
    // Simulate Postgres jsonb key reordering on the stored proposal event.
    const stored = f.state.adsEvents.find((ev) => ev.name === CAPTAIN_PROPOSAL_EVENT)!;
    const p = stored.props as { args: Record<string, unknown> };
    p.args = { nested: { a: 1, b: 2 }, publishId: "gp1", dailyMaxMinor: 1000 };
    const out2 = await writeProposal(e, { currency: "USD", adAccountId: null }, {
      action: "google_start", title: "Start", summary: "s", consentText: "I approve.",
      args: { publishId: "gp1", dailyMaxMinor: 1000, nested: { b: 2, a: 1 } }, checks: {}, details: [],
    });
    expect(out2.blocks[0]).toMatchObject({ kind: "proposal", proposalId: (out1.blocks[0] as { proposalId: string }).proposalId });
    expect(f.state.adsEvents.filter((ev) => ev.name === CAPTAIN_PROPOSAL_EVENT)).toHaveLength(1);
  });

  it("removes abort listeners after each editAdTool poll timeout", async () => {
    const f = withAd();
    const ac = new AbortController();
    const addSpy = vi.spyOn(ac.signal, "addEventListener");
    const remSpy = vi.spyOn(ac.signal, "removeEventListener");
    f.store.editState = async () => ({ state: "working" });
    await editAdTool({ ...env(f), signal: ac.signal }, CAPTAIN_TOOLS.edit_ad.parse({ adId: "ad1", headline: "Updated headline" }) as CaptainToolArgs<"edit_ad">, { waitMs: 12, pollMs: 2 });
    expect(addSpy.mock.calls.length).toBeGreaterThan(0);
    expect(remSpy).toHaveBeenCalledTimes(addSpy.mock.calls.length);
  });
});
