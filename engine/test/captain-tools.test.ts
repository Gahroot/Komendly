import { describe, expect, it } from "vitest";
import {
  CAPTAIN_ACTIONS_FLAG, CAPTAIN_FLAG, CAPTAIN_FOLLOWUP_EVENT, CAPTAIN_LIMITS_EVENT, CAPTAIN_PROPOSAL_EVENT, CAPTAIN_PROPOSAL_TTL_HOURS,
  captainProposalSchema, type CaptainToolName,
} from "../../src/lib/captain/contracts";
import { runTool, ToolRefusal, type ToolEnv } from "../src/captain/tools";
import { captainFollowupTick } from "../src/captain/followup";
import { fakeGraph, fakeStore, metaRoutes, NOW } from "./helpers/captain-fakes";

function env(f: ReturnType<typeof fakeStore>): ToolEnv {
  let n = 0;
  return {
    store: f.store, ws: f.state.workspaces.get("ws1")!, session: f.state.sessions.get("sess1")!, userId: "owner1", assistantMessageId: "a1",
    now: NOW, nextBlockId: () => `b${++n}`, cache: new Map(),
  };
}
const run = (f: ReturnType<typeof fakeStore>, tool: CaptainToolName, args: unknown) => runTool(env(f), tool, args as never);
const limits = { dailyMaxMinor: 10_000, monthlyMaxMinor: 300_000, currency: "USD", preapproved: [], setAt: NOW.toISOString(), setByUserId: "owner1" };
const withLimits = (f: ReturnType<typeof fakeStore>) => f.store.addEvent({ workspaceId: "ws1", userId: "owner1", name: CAPTAIN_LIMITS_EVENT, props: limits });

describe("Captain action tools", () => {
  it.each([["explicitly off", new Map([[CAPTAIN_ACTIONS_FLAG, false]])], ["missing", new Map<string, boolean>()]])("refuse proposals and delegated work when the actions flag is %s", async (_label, flags) => {
    const f = fakeStore({ flags });
    f.state.workspaces.get("ws1")!.creditBalance = 500;
    await withLimits(f);
    for (const [tool, args] of [
      ["propose_limits", { dailyMaxMinor: 5000, monthlyMaxMinor: 100000, why: "Keep spend safe while testing." }],
      ["propose_change", { metaCampaignId: "111", change: "pause", why: "Costs went up too much." }],
      ["make_video", { brief: "A 15 second video about leak repair." }],
      ["make_ads", { brief: "Fresh ads for emergency plumbing.", count: 3 }],
    ] as const) {
      await expect(run(f, tool, args)).rejects.toBeInstanceOf(ToolRefusal);
    }
    expect(f.state.adsEvents.filter((e) => e.name !== CAPTAIN_LIMITS_EVENT)).toEqual([]);
    expect(f.state.videos).toEqual([]);
    expect(f.state.drops).toEqual([]);
    // Reads still answer.
    await expect(run(f, "business_memory", {})).resolves.toMatchObject({ text: expect.any(String) });
  });

  it("writes a launch proposal whose consent names the account, daily max, floor(max/1.75) budget, cap and days", async () => {
    const f = fakeStore({ readyAds: ["ad1", "ad2"] });
    await withLimits(f);
    const { graph, posts } = fakeGraph(metaRoutes());
    f.state.meta = { connected: true, adAccountId: "77", graph };
    const out = await run(f, "propose_launch", {
      title: "Emergency plumbing leads", goal: "leads", adIds: ["ad1", "ad2"], dailyMaxMinor: 5000, days: 10, area: "94110 94112",
      why: "Lead ads cost less than search for you.", stopRule: "Stop if a lead costs over $60 after 5 days.",
    });
    const block = out.blocks[0]!;
    if (block.kind !== "proposal") throw new Error("proposal block");
    // $50 max: budget floor(5000/1.75) = 2857 -> $28.57; cap 5000 x 10 = $500.
    expect(block.consentText).toContain("Joe's Plumbing");
    expect(block.consentText).toContain("$50");
    expect(block.consentText).toContain("$28.57");
    expect(block.consentText).toContain("$500");
    expect(block.consentText).toMatch(/10 days/);
    expect(block.consentText).toMatch(/Meta can still deliver differently/);
    expect(block.consentText).toMatch(/I authorize Komendly[\s\S]*Results are not guaranteed\./);
    const row = f.state.adsEvents.find((e) => e.name === CAPTAIN_PROPOSAL_EVENT)!;
    expect(block.proposalId).toBe(row.id);
    const p = captainProposalSchema.parse(row.props);
    expect(p).toMatchObject({ action: "launch", currency: "USD", adAccountId: "77", messageId: "a1", consentText: block.consentText });
    expect(Date.parse(p.expiresAt) - NOW.getTime()).toBe(CAPTAIN_PROPOSAL_TTL_HOURS * 3_600_000);
    expect(p.checks).toMatchObject({ dailyBudgetMinor: 2857, campaignSpendCapMinor: 50000 });
    expect(posts).toEqual([]);
  });

  it("refuses a launch above the owner's limits, and a change to a campaign that isn't live or handed over", async () => {
    const f = fakeStore({ readyAds: ["ad1"] });
    await withLimits(f);
    await expect(run(f, "propose_launch", { title: "Too big", goal: "leads", adIds: ["ad1"], dailyMaxMinor: 20_000, days: 5, area: "94110", why: "Go big or go home now.", stopRule: "Stop if nothing works." }))
      .rejects.toThrow(/above the owner's approved daily maximum/);
    await expect(run(f, "propose_change", { metaCampaignId: "111", change: "set_daily_max", dailyMaxMinor: 3000, why: "Keep it under control." })).rejects.toThrow(/isn't handed to Ozzy/);
    f.state.delegations = [{ metaCampaignId: "999", status: "active" }];
    await expect(run(f, "propose_change", { metaCampaignId: "999", change: "pause", why: "It burns money with no leads." })).rejects.toThrow(/isn't a live campaign/);
  });

  it("make_video respects the Studio credit gate and is restart-safe", async () => {
    const f = fakeStore();
    const blocked = await run(f, "make_video", { brief: "A 15 second video about leak repair." });
    expect(blocked.blocks[0]).toMatchObject({ kind: "notice", tone: "blocked" });
    expect(f.state.videos).toEqual([]);

    f.state.workspaces.get("ws1")!.creditBalance = 500;
    const ok = await run(f, "make_video", { brief: "A 15 second video about leak repair." });
    expect(ok.blocks[0]).toMatchObject({ kind: "work", target: "video", status: "queued" });
    expect(f.state.videos).toHaveLength(1);
    expect(f.state.adsEvents.filter((e) => e.name === CAPTAIN_FOLLOWUP_EVENT)).toHaveLength(1);
    // The same reply runs again (job restart): no second video.
    await run(f, "make_video", { brief: "A 15 second video about leak repair." });
    expect(f.state.videos).toHaveLength(1);
  });

  it("make_ads starts only the plan-included weekly pack; otherwise steers to a credit-paid pack card", async () => {
    const f = fakeStore();
    f.state.workspaces.get("ws1")!.adsPlan = "starter";
    const out = await run(f, "make_ads", { brief: "Fresh ads for emergency plumbing.", count: 3 });
    expect(out.blocks).toEqual([]);
    expect(out.text).toMatch(/propose_ads_pack/);
    expect(f.state.drops).toEqual([]);

    const g = fakeStore();
    const started = await run(g, "make_ads", { brief: "Fresh ads for emergency plumbing.", count: 3 });
    expect(started.blocks[0]).toMatchObject({ kind: "work", target: "ads", status: "working" });
    expect(g.state.drops).toHaveLength(1);
  });
});

describe("Captain follow-up loop", () => {
  it("posts once when the delegated ad pack is ready", async () => {
    const f = fakeStore({ flags: new Map([[CAPTAIN_FLAG, true]]) });
    f.state.sessions.get("sess1")!.status = "idle";
    await f.store.addEvent({ workspaceId: "ws1", userId: "owner1", name: CAPTAIN_FOLLOWUP_EVENT, props: { kind: "ads_ready", sessionId: "sess1", ref: "run9", postedMessageId: null, at: NOW.toISOString() } });
    f.state.runs.set("run9", { status: "generating", workspaceId: "ws1", ads: [] });
    expect(await captainFollowupTick(f.store, NOW)).toEqual([]);
    f.state.runs.set("run9", { status: "completed", workspaceId: "ws1", ads: [{ id: "ad1", runId: "run9", headline: "Leak fixed today", body: null, kind: "static", status: "ready", createdAt: NOW, previewAssetId: null }] });
    const first = await captainFollowupTick(f.store, NOW);
    expect(first).toHaveLength(1);
    expect(await captainFollowupTick(f.store, NOW)).toEqual([]);
    expect(f.state.posted).toHaveLength(1);
    expect(f.state.posted[0]!.content).toMatch(/new ads are ready/);
  });

  it("says a video failed only when it did: not after a Stop, nor once it was tried again", async () => {
    const at = (min: number) => new Date(NOW.getTime() + min * 60_000);
    const go = async (status: string, later: boolean) => {
      const f = fakeStore({ flags: new Map([[CAPTAIN_FLAG, true]]) });
      f.state.sessions.get("sess1")!.status = "idle";
      f.state.messages.set("v1", { id: "v1", sessionId: "sess1", role: "assistant", content: "", status, createdAt: at(1) });
      if (later) f.state.messages.set("v2", { id: "v2", sessionId: "sess1", role: "assistant", content: "Here it is.", status: "done", createdAt: at(2) });
      await f.store.addEvent({ workspaceId: "ws1", userId: "owner1", name: CAPTAIN_FOLLOWUP_EVENT, props: { kind: "video_ready", sessionId: "sess1", ref: "v1", postedMessageId: null, at: NOW.toISOString() } });
      await captainFollowupTick(f.store, NOW);
      return f.state.posted.map((p) => p.content).join();
    };
    expect(await go("cancelled", false)).toBe("");
    expect(await go("cancelled", true)).toBe("");
    expect(await go("error", true)).toBe("");
    expect(await go("error", false)).toMatch(/didn't finish/);
    expect(await go("done", false)).toMatch(/video is done/);
  });

  it("does nothing while the Captain flag is off", async () => {
    const f = fakeStore();
    await f.store.addEvent({ workspaceId: "ws1", userId: "owner1", name: CAPTAIN_FOLLOWUP_EVENT, props: { kind: "video_ready", sessionId: "sess1", ref: "a1", postedMessageId: null, at: NOW.toISOString() } });
    expect(await captainFollowupTick(f.store, NOW)).toEqual([]);
  });
});
