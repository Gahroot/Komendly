import { describe, expect, it } from "vitest";
import { GraphClient } from "@/lib/ads/meta/core/graph-publisher";
import { MetaApiError } from "@/lib/ads/meta/core/types";
import { enforceWorkspaceLimit, type ActionRecord, type EnforceDeps, type OurCampaign } from "../enforce";

const NOW = new Date("2026-12-10T15:00:00Z");
const ours = (id: string): OurCampaign => ({
  campaignId: id, adAccountId: "act_9", jobId: null, headline: "Summer", adSets: 1,
  rows: [{ campaignId: id, adSetId: `${id}1`, metaAdId: `${id}11`, status: "published" }],
});

/** A fake Meta: statuses by campaign, month spend by campaign; records every write. */
function fakeMeta(o: { status: Record<string, string>; spend: Record<string, string>; currency?: string; failPost?: boolean; authFail?: boolean }) {
  const posts: Array<{ path: string; body: string }> = [];
  const f = async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (o.authFail) return json({ error: { message: "Error validating access token", code: 190 } }, 400);
    if (init?.method === "POST") {
      posts.push({ path: url.pathname.split("/").pop()!, body: String(init.body) });
      return o.failPost ? json({ error: { message: "Something went wrong", code: 1 } }, 500) : json({ success: true });
    }
    if (url.pathname.endsWith("/insights")) return json({ data: Object.entries(o.spend).map(([campaign_id, spend]) => ({ campaign_id, spend })) });
    if (url.searchParams.get("ids")) return json(Object.fromEntries(Object.entries(o.status).map(([id, s]) => [id, { id, name: `Campaign ${id}`, effective_status: s }])));
    return json({ id: "act_9", currency: o.currency ?? "USD" });
  };
  return { graph: new GraphClient({ accessToken: "t", fetch: f as never }), posts };
}

function deps(over: Partial<Omit<EnforceDeps, "campaigns">> & { campaigns?: OurCampaign[]; meta: ReturnType<typeof fakeMeta> }): { d: EnforceDeps; recorded: ActionRecord[] } {
  const { campaigns, meta, ...rest } = over;
  const recorded: ActionRecord[] = [];
  const d: EnforceDeps = {
    killed: async () => false,
    limit: async () => ({ monthlyLimitMinor: 10000, currency: "USD", restartNextMonth: true }),
    campaigns: async () => campaigns ?? [ours("1")],
    last: async () => new Map(),
    graph: async () => meta.graph,
    record: async (_w, a) => { recorded.push(a); },
    ...rest,
  };
  return { d, recorded };
}

describe("enforceWorkspaceLimit", () => {
  it("pauses a running campaign once the month's spend reaches the limit, and logs it in plain words", async () => {
    const meta = fakeMeta({ status: { "1": "ACTIVE" }, spend: { "1": "100.00" } });
    const { d, recorded } = deps({ meta });
    const r = await enforceWorkspaceLimit("ws", d, NOW);
    expect(r.paused).toEqual(["1"]);
    expect(meta.posts).toEqual([{ path: "1", body: "status=PAUSED" }]);
    expect(recorded[0]).toMatchObject({ kind: "capped", campaignId: "1", outcome: "done", evidence: { month: "2026-12", spentMinor: 10000, limitMinor: 10000 } });
    expect((recorded[0] as { summary: string }).summary).toContain("you reached your $100 limit");
  });

  it("does nothing under the limit", async () => {
    const meta = fakeMeta({ status: { "1": "ACTIVE" }, spend: { "1": "99.99" } });
    const { d, recorded } = deps({ meta });
    expect(await enforceWorkspaceLimit("ws", d, NOW)).toMatchObject({ paused: [], resumed: [], monthSpentMinor: 9999 });
    expect(meta.posts).toEqual([]);
    expect(recorded).toEqual([]);
  });

  it("adds spend across campaigns before comparing", async () => {
    const meta = fakeMeta({ status: { "1": "ACTIVE", "2": "ACTIVE" }, spend: { "1": "60", "2": "45" } });
    const { d } = deps({ meta, campaigns: [ours("1"), ours("2")] });
    expect((await enforceWorkspaceLimit("ws", d, NOW)).paused.sort()).toEqual(["1", "2"]);
  });

  it("turns ads back on (ads, ad sets, then the campaign) when a limit stop from an earlier month meets a new month", async () => {
    const meta = fakeMeta({ status: { "1": "PAUSED" }, spend: {} });
    const { d, recorded } = deps({ meta, last: async () => new Map([["1", { kind: "capped" as const, month: "2026-11" }]]) });
    const r = await enforceWorkspaceLimit("ws", d, NOW);
    expect(r.resumed).toEqual(["1"]);
    expect(meta.posts.map((p) => p.path)).toEqual(["111", "11", "1"]);
    expect(meta.posts.every((p) => p.body === "status=ACTIVE")).toBe(true);
    expect(recorded[0]).toMatchObject({ kind: "uncapped", outcome: "done" });
  });

  it("a restart leaves ads the owner said OK to pause switched off", async () => {
    const meta = fakeMeta({ status: { "1": "PAUSED" }, spend: { "1": "1.00" } });
    const two: OurCampaign = { ...ours("1"), rows: [
      { campaignId: "1", adSetId: "11", metaAdId: "111", status: "published" },
      { campaignId: "1", adSetId: "11", metaAdId: "112", status: "published" },
    ] };
    const { d, recorded } = deps({ meta, campaigns: [two], last: async () => new Map([["1", { kind: "capped", month: "2026-11" }]]), pausedAds: async () => new Set(["112"]) });
    const r = await enforceWorkspaceLimit("ws", d, NOW);
    expect(r.resumed).toEqual(["1"]);
    expect(meta.posts.map((p) => p.path)).toEqual(["111", "11", "1"]); // not 112
    expect(recorded[0]).toMatchObject({ kind: "uncapped", outcome: "done" });
  });
  it("a campaign whose every ad the owner paused is not restarted (and says so)", async () => {
    const meta = fakeMeta({ status: { "1": "PAUSED" }, spend: { "1": "1.00" } });
    const { d, recorded } = deps({ meta, last: async () => new Map([["1", { kind: "capped", month: "2026-11" }]]), pausedAds: async () => new Set(["111"]) });
    const r = await enforceWorkspaceLimit("ws", d, NOW);
    expect(r.resumed).toEqual([]);
    expect(r.failed).toEqual(["1"]);
    expect(meta.posts).toEqual([]);
    expect(recorded[0]).toMatchObject({ kind: "uncapped", outcome: "failed" });
  });
  it("leaves a campaign the owner paused alone, even in a new month", async () => {
    const meta = fakeMeta({ status: { "1": "PAUSED" }, spend: {} });
    const { d } = deps({ meta, last: async () => new Map([["1", { kind: "owner" as const }]]) });
    expect((await enforceWorkspaceLimit("ws", d, NOW)).resumed).toEqual([]);
    expect(meta.posts).toEqual([]);
  });

  it("skips (acts on nothing) when killed, when there is no limit, and when there are no campaigns", async () => {
    const meta = fakeMeta({ status: { "1": "ACTIVE" }, spend: { "1": "500" } });
    expect((await enforceWorkspaceLimit("ws", deps({ meta, killed: async () => true }).d, NOW)).skipped).toBe("killed");
    expect((await enforceWorkspaceLimit("ws", deps({ meta, limit: async () => null }).d, NOW)).skipped).toBe("no_limit");
    expect((await enforceWorkspaceLimit("ws", deps({ meta, campaigns: [] }).d, NOW)).skipped).toBe("no_campaigns");
    expect(meta.posts).toEqual([]);
  });

  it("never acts when it cannot read Meta", async () => {
    const meta = fakeMeta({ status: { "1": "ACTIVE" }, spend: { "1": "500" }, currency: "EUR" });
    const r = await enforceWorkspaceLimit("ws", deps({ meta }).d, NOW);
    expect(r.skipped).toBe("read_failed");
    expect(meta.posts).toEqual([]);
  });

  it("asks the owner to reconnect, once a day, when the Facebook login is gone", async () => {
    const meta = fakeMeta({ status: {}, spend: {}, authFail: true });
    const { d, recorded } = deps({ meta });
    expect((await enforceWorkspaceLimit("ws", d, NOW)).skipped).toBe("needs_reconnect");
    expect(recorded[0]).toMatchObject({ kind: "needs_reconnect", dedupeKey: "reconnect:ws:2026-12-10" });
    const gone = deps({ meta, graph: async () => { throw new MetaApiError("expired", 401); } });
    expect((await enforceWorkspaceLimit("ws", gone.d, NOW)).skipped).toBe("needs_reconnect");
  });

  it("when a pause fails it says so (once an hour) and the campaign is not treated as stopped", async () => {
    const meta = fakeMeta({ status: { "1": "ACTIVE" }, spend: { "1": "150" }, failPost: true });
    const { d, recorded } = deps({ meta });
    const r = await enforceWorkspaceLimit("ws", d, NOW);
    expect(r).toMatchObject({ paused: [], failed: ["1"] });
    expect(recorded[0]).toMatchObject({ kind: "capped", outcome: "failed", dedupeKey: "fail:pause:1:2026-12-10T15" });
    expect((recorded[0] as { summary: string }).summary).toContain("Pause it in Ads Manager");
  });
});
