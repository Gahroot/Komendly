// Captain: credit-paid ad packs, live "what's running", links, pause and turn-on cards (engine side: proposals only, no writes).
import { describe, expect, it } from "vitest";
import { CAPTAIN_LIMITS_EVENT, CAPTAIN_TOOLS, CAPTAIN_PROPOSAL_EVENT, captainProposalSchema, type CaptainToolName } from "../../src/lib/captain/contracts";
import { runTool, ToolRefusal, type ToolEnv } from "../src/captain/tools";
import { fakeGraph, fakeStore, metaRoutes, NOW } from "./helpers/captain-fakes";
import { planTurnOn } from "../../src/lib/ads/team/turn-on";
import type { CampaignTree } from "../../src/lib/ads/meta/core/live";

function env(f: ReturnType<typeof fakeStore>): ToolEnv {
  let n = 0;
  return { store: f.store, ws: f.state.workspaces.get("ws1")!, session: f.state.sessions.get("sess1")!, userId: "owner1", assistantMessageId: "a1", now: NOW, nextBlockId: () => `b${++n}`, cache: new Map() };
}
// Tool args arrive parsed by the turn loop (zod defaults applied).
const run = (f: ReturnType<typeof fakeStore>, tool: CaptainToolName, args: unknown) => runTool(env(f), tool, CAPTAIN_TOOLS[tool].parse(args) as never);
const limits = { dailyMaxMinor: 1_000, monthlyMaxMinor: 30_000, currency: "USD", preapproved: [], setAt: NOW.toISOString(), setByUserId: "owner1" };
const withLimits = (f: ReturnType<typeof fakeStore>) => f.store.addEvent({ workspaceId: "ws1", userId: "owner1", name: CAPTAIN_LIMITS_EVENT, props: limits });
const proposals = (f: ReturnType<typeof fakeStore>) => f.state.adsEvents.filter((e) => e.name === CAPTAIN_PROPOSAL_EVENT).map((e) => captainProposalSchema.parse(e.props));

/** Two sales campaigns: 500 with a campaign budget (CBO), 600 with ad-set budgets. */
const turnOnRoutes = (over: Record<string, unknown> = {}) => ({
  ...metaRoutes(),
  500: { id: "500", name: "Sales - testimonials", status: "PAUSED", effective_status: "PAUSED", objective: "OUTCOME_SALES", account_id: "77", daily_budget: "5000" },
  "500/adsets": { data: [
    { id: "510", name: "Broad", campaign_id: "500", status: "PAUSED", effective_status: "PAUSED" },
    { id: "520", name: "Old test", campaign_id: "500", status: "ACTIVE", effective_status: "CAMPAIGN_PAUSED" },
  ] },
  "500/ads": { data: [
    { id: "511", name: "Max A tall", adset_id: "510", campaign_id: "500", status: "PAUSED", effective_status: "PAUSED" },
    { id: "512", name: "Max B tall", adset_id: "510", campaign_id: "500", status: "PAUSED", effective_status: "PAUSED" },
    { id: "513", name: "Old static", adset_id: "510", campaign_id: "500", status: "ACTIVE", effective_status: "CAMPAIGN_PAUSED" },
    { id: "521", name: "Old test ad", adset_id: "520", campaign_id: "500", status: "ACTIVE", effective_status: "CAMPAIGN_PAUSED" },
  ] },
  600: { id: "600", name: "Statics", status: "PAUSED", effective_status: "PAUSED", objective: "OUTCOME_SALES", account_id: "77" },
  "600/adsets": { data: [{ id: "610", name: "Statics set", campaign_id: "600", status: "PAUSED", effective_status: "PAUSED", daily_budget: "2000" }] },
  "600/ads": { data: [{ id: "611", name: "Best static", adset_id: "610", campaign_id: "600", status: "PAUSED", effective_status: "PAUSED" }] },
  ...over,
});

describe("propose_ads_pack (credit-paid ad pack card)", () => {
  it("prepares a card with the exact credits for the owner's own site; nothing is started or charged", async () => {
    const f = fakeStore();
    f.state.workspaces.get("ws1")!.creditBalance = 99_000;
    const out = await run(f, "propose_ads_pack", { brief: "More static ads based on my winners.", count: 10, ratios: ["4:5"] });
    const [p] = proposals(f);
    expect(p).toMatchObject({ action: "ads_pack", args: { url: "https://joes.example", domain: "joes.example", count: 10, credits: 10, unlimited: false } });
    expect(p!.title).toBe("Make 10 static ads for joes.example (4:5)");
    expect(p!.consentText).toBe("I approve making 10 static ads for joes.example, in 4:5. Uses 10 credits; you have 99,000. The credits are taken from my balance when the pack starts.");
    expect(out.blocks[0]).toMatchObject({ kind: "proposal", action: "ads_pack" });
    expect(f.state.drops).toEqual([]);
  });

  it("shows 0 credits on an unlimited plan, and a Get credits link instead of a card when the balance is short", async () => {
    const f = fakeStore();
    f.state.workspaces.get("ws1")!.unlimitedUntil = new Date(NOW.getTime() + 86_400_000);
    await run(f, "propose_ads_pack", { brief: "More static ads based on my winners.", count: 10, ratios: ["4:5", "9:16"] });
    expect(proposals(f)[0]!.consentText).toMatch(/Uses 0 credits \(your plan includes Ad Packs\)/);

    const g = fakeStore();
    g.state.workspaces.get("ws1")!.creditBalance = 5;
    const out = await run(g, "propose_ads_pack", { brief: "More static ads based on my winners.", count: 10 });
    expect(proposals(g)).toEqual([]);
    expect(out.blocks[0]).toMatchObject({ kind: "notice", tone: "blocked", action: { label: "Get credits", href: "/ads/billing" } });
  });

  it("uses the site the owner named over the own business", async () => {
    const f = fakeStore();
    f.state.workspaces.get("ws1")!.creditBalance = 100;
    await run(f, "propose_ads_pack", { brief: "Ads for my second shop please.", count: 3, url: "www.Komendly.com/pricing" });
    expect(proposals(f)[0]!.args).toMatchObject({ domain: "komendly.com", url: "https://www.Komendly.com/pricing", credits: 3 });
    await expect(run(f, "propose_ads_pack", { brief: "Ads for something odd here.", count: 3, url: "not a site" })).rejects.toBeInstanceOf(ToolRefusal);
  });
});

describe("meta_live (what's running now)", () => {
  it("lists Meta delivery status, budgets and today's measured spend", async () => {
    const f = fakeStore();
    const out = await run(f, "meta_live", {});
    expect(out.blocks[0]).toMatchObject({ kind: "table", title: "What's running now", rows: [{ name: "Leads", status: "active", budget: "$30/day", today: "$100.50" }] });
    expect(out.text).toMatch(/1 of 1 campaigns .* delivering \(ACTIVE\) right now/);
  });

  it("says unknown (never zero) when Meta doesn't return today's spend", async () => {
    const routes = metaRoutes();
    delete routes["act_77/insights"];
    const f = fakeStore();
    f.state.meta = { connected: true, adAccountId: "77", graph: fakeGraph(routes).graph };
    const out = await run(f, "meta_live", {});
    expect(out.blocks[0]).toMatchObject({ rows: [{ today: "unknown" }] });
    expect(out.text).toMatch(/spend unknown/);
  });
});

describe("app_link", () => {
  it("links to the real page, and needs ids for one ad", async () => {
    const f = fakeStore();
    const out = await run(f, "app_link", { page: "billing", text: "Top up credits here." });
    expect(out.blocks[0]).toMatchObject({ kind: "notice", action: { label: "Get credits", href: "/ads/billing" } });
    const edit = await run(f, "app_link", { page: "edit_ad", runId: "run1", adId: "ad9", text: "Change the headline here." });
    expect(edit.blocks[0]).toMatchObject({ action: { href: "/ads/runs/run1?ad=ad9" } });
    await expect(run(f, "app_link", { page: "edit_ad", text: "Change the headline here." })).rejects.toBeInstanceOf(ToolRefusal);
  });
});

describe("propose_pause", () => {
  it("prepares a pause card for any ads in the account (no limits or hand-over needed) and never writes", async () => {
    const { graph, posts } = fakeGraph(turnOnRoutes({ 511: { id: "511", name: "Max A tall", account_id: "77", status: "ACTIVE", effective_status: "ACTIVE" } }));
    const f = fakeStore();
    f.state.meta = { connected: true, adAccountId: "77", graph };
    await run(f, "propose_pause", { adIds: ["511"], why: "Owner wants this ad stopped now." });
    const [p] = proposals(f);
    expect(p).toMatchObject({ action: "pause", args: { adIds: ["511"] } });
    expect(p!.consentText).toMatch(/^I approve pausing ad "Max A tall" in my Meta ad account "Joe's Plumbing" \(act_77\)\. Pausing only stops spend/);
    expect(posts).toEqual([]);
  });

  it("refuses ids outside the connected account", async () => {
    const { graph } = fakeGraph(turnOnRoutes({ 900: { id: "900", name: "Elsewhere", account_id: "99", status: "ACTIVE" } }));
    const f = fakeStore();
    f.state.meta = { connected: true, adAccountId: "77", graph };
    await expect(run(f, "propose_pause", { campaignIds: ["900"], why: "Stop that other one too." })).rejects.toThrow(/Not found in the connected ad account/);
  });
});

const monitorOn = (f: ReturnType<typeof fakeStore>) => f.state.flags.set("sys_team_ops", true);

describe("propose_turn_on", () => {
  it("refuses while the team's daily-max monitor is switched off", async () => {
    const f = fakeStore();
    f.state.meta = { connected: true, adAccountId: "77", graph: fakeGraph(turnOnRoutes()).graph };
    await withLimits(f);
    await expect(run(f, "propose_turn_on", { campaigns: [{ metaCampaignId: "500", adIds: ["511"] }], dailyMaxMinor: 1_000, why: "Run it at ten a day please." })).rejects.toThrow(/monitor is switched off/);
    monitorOn(f);
    f.state.flags.set("team_ops_kill", true);
    await expect(run(f, "propose_turn_on", { campaigns: [{ metaCampaignId: "500", adIds: ["511"] }], dailyMaxMinor: 1_000, why: "Run it at ten a day please." })).rejects.toThrow(/monitor is switched off/);
  });

  it("turns on exactly the named ads with budget floor(max / 1.75) at the campaign level, and hands it to the team", async () => {
    const { graph, posts } = fakeGraph(turnOnRoutes());
    const f = fakeStore();
    f.state.meta = { connected: true, adAccountId: "77", graph };
    await withLimits(f);
    monitorOn(f);
    await run(f, "propose_turn_on", { campaigns: [{ metaCampaignId: "500", adIds: ["511", "512"] }], dailyMaxMinor: 1_000, why: "Owner asked to run the tall testimonial videos." });
    const [p] = proposals(f);
    expect(p!.action).toBe("turn_on");
    expect(p!.consentText).toContain('campaign "Sales - testimonials": run "Max A tall", "Max B tall"; 1 other ad in that ad set stays paused; 1 other ad set paused; budget $5.71 a day on the campaign');
    expect(p!.consentText).toContain("hard daily maximum of $10 in total");
    expect(p!.consentText).toContain("monitoring only");
    expect(p!.consentText).toMatch(/Meta/);
    expect(posts).toEqual([]);
  });

  it("splits the daily maximum over several campaigns and shows each share", async () => {
    const { graph } = fakeGraph(turnOnRoutes());
    const f = fakeStore();
    f.state.meta = { connected: true, adAccountId: "77", graph };
    await withLimits(f);
    monitorOn(f);
    await run(f, "propose_turn_on", { campaigns: [{ metaCampaignId: "500", adIds: ["511"] }, { metaCampaignId: "600", adIds: ["611"] }], dailyMaxMinor: 1_000, why: "Videos plus the best static, as asked." });
    const [p] = proposals(f);
    expect(p!.consentText).toContain("budget $2.85 a day on the campaign (its share of the maximum: $5)");
    expect(p!.consentText).toContain('budget $2.85 a day on ad set "Statics set" (its share of the maximum: $5)');
  });

  it("refuses above the owner's limits, lifetime budgets and disapproved ads", async () => {
    const f = fakeStore();
    f.state.meta = { connected: true, adAccountId: "77", graph: fakeGraph(turnOnRoutes()).graph };
    await withLimits(f);
    monitorOn(f);
    await expect(run(f, "propose_turn_on", { campaigns: [{ metaCampaignId: "500", adIds: ["511"] }], dailyMaxMinor: 2_000, why: "Run it at twenty a day please." })).rejects.toThrow(/above the owner's approved daily maximum/);
    const life = fakeStore();
    life.state.meta = { connected: true, adAccountId: "77", graph: fakeGraph(turnOnRoutes({ 500: { id: "500", name: "S", status: "PAUSED", objective: "OUTCOME_SALES", account_id: "77", lifetime_budget: "90000" } })).graph };
    await withLimits(life);
    monitorOn(life);
    await expect(run(life, "propose_turn_on", { campaigns: [{ metaCampaignId: "500", adIds: ["511"] }], dailyMaxMinor: 1_000, why: "Run it at ten a day please." })).rejects.toThrow(/lifetime budget/);
    const bad = fakeStore();
    bad.state.meta = { connected: true, adAccountId: "77", graph: fakeGraph(turnOnRoutes({ "500/ads": { data: [{ id: "511", name: "Max A tall", adset_id: "510", campaign_id: "500", status: "PAUSED", effective_status: "DISAPPROVED" }] } })).graph };
    await withLimits(bad);
    monitorOn(bad);
    await expect(run(bad, "propose_turn_on", { campaigns: [{ metaCampaignId: "500", adIds: ["511"] }], dailyMaxMinor: 1_000, why: "Run it at ten a day please." })).rejects.toThrow(/disapproved/);
    expect([...proposals(f), ...proposals(life), ...proposals(bad)]).toEqual([]);
  });

  it("needs approved limits first", async () => {
    const f = fakeStore();
    f.state.meta = { connected: true, adAccountId: "77", graph: fakeGraph(turnOnRoutes()).graph };
    monitorOn(f);
    await expect(run(f, "propose_turn_on", { campaigns: [{ metaCampaignId: "500", adIds: ["511"] }], dailyMaxMinor: 1_000, why: "Run it at ten a day please." })).rejects.toThrow(/No spending limits/);
  });
});

describe("planTurnOn", () => {
  const tree = (over: Partial<CampaignTree["campaign"]> = {}): CampaignTree => ({
    campaign: { id: "1", name: "C", status: "PAUSED", effectiveStatus: "PAUSED", objective: "OUTCOME_SALES", accountId: "77", dailyBudgetMinor: null, lifetimeBudgetMinor: null, spendCapMinor: null, createdTime: null, ...over },
    adSets: [{ id: "11", name: "A", campaignId: "1", status: "PAUSED", effectiveStatus: "PAUSED", dailyBudgetMinor: 3000, lifetimeBudgetMinor: 0 }, { id: "12", name: "B", campaignId: "1", status: "PAUSED", effectiveStatus: "PAUSED", dailyBudgetMinor: 0, lifetimeBudgetMinor: 0 }],
    ads: [{ id: "111", name: "a", adSetId: "11", campaignId: "1", status: "PAUSED", effectiveStatus: "PAUSED", createdTime: null }, { id: "121", name: "b", adSetId: "12", campaignId: "1", status: "PAUSED", effectiveStatus: "PAUSED", createdTime: null }],
  });
  it("refuses an ad set budget it can't read, a wrong account and a max too small to split", () => {
    expect(planTurnOn([tree()], [{ metaCampaignId: "1", adIds: ["121"] }], 1_000, "77")).toMatchObject({ ok: false, reason: expect.stringMatching(/no daily budget I can read/) });
    expect(planTurnOn([tree({ accountId: "88" })], [{ metaCampaignId: "1", adIds: ["111"] }], 1_000, "77")).toMatchObject({ ok: false, reason: expect.stringMatching(/isn't in the connected ad account/) });
    expect(planTurnOn([tree(), { ...tree(), campaign: { ...tree().campaign, id: "2" } }], [{ metaCampaignId: "1", adIds: ["111"] }, { metaCampaignId: "2", adIds: ["111"] }], 300, "77")).toMatchObject({ ok: false });
    expect(planTurnOn([tree()], [{ metaCampaignId: "1", adIds: ["111"] }], 1_000, "act_77")).toMatchObject({ ok: true, campaigns: [{ budgetLevel: "adset", budgets: [{ id: "11", toMinor: 571 }] }] });
  });
});
