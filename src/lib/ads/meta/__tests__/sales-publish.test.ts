// Sales campaigns through the publish path: OUTCOME_SALES optimized for the pixel's PURCHASE event, a Captain-created campaign
// filled instead of a new one, and the owner's total daily budget split over the ad sets. Fake publisher: no network.
import { describe, expect, it } from "vitest";
import { adSetPayload, campaignPayload } from "../core/mapping";
import { parsePublishPayload, publishToMeta, type PublishStore } from "../core/publish";
import type { MetaPublisher } from "../core/types";

describe("sales mapping", () => {
  it("a sales ad set with a pixel optimizes for website purchases; without one (or for leads) nothing changes", () => {
    const base = { name: "s", campaignId: "c", group: "feed" as const, dailyBudgetMinor: 1000, countries: ["US"] };
    const sales = adSetPayload({ ...base, objective: "OUTCOME_SALES", pixelId: "123456789" });
    expect(sales).toMatchObject({ status: "PAUSED", optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: { pixel_id: "123456789", custom_event_type: "PURCHASE" } });
    expect(adSetPayload({ ...base, objective: "OUTCOME_SALES" })).not.toHaveProperty("promoted_object");
    expect(adSetPayload({ ...base, objective: "OUTCOME_LEADS", pixelId: "123456789" })).not.toHaveProperty("promoted_object");
  });

  it("a campaign gets a spend cap only when asked, and is always created PAUSED", () => {
    expect(campaignPayload({ name: "c", objective: "OUTCOME_SALES", spendCapMinor: 105000 })).toMatchObject({ objective: "OUTCOME_SALES", status: "PAUSED", spend_cap: 105000 });
    expect(campaignPayload({ name: "c", objective: "OUTCOME_SALES" })).not.toHaveProperty("spend_cap");
  });
});

describe("publishToMeta into a Captain campaign", () => {
  const store = (ratios: string[]): PublishStore => ({
    loadRun: async () => ({ goal: "sales", landingPage: "https://shop.com", brandName: "Shop" }),
    loadAds: async () => [{ id: "a1", headline: "H", body: null, cta: null, eligible: true, assets: ratios.map((ratio) => ({ ratio, storageKey: `k${ratio}`, mime: "image/png" })) }],
    media: async () => ({ kind: "image" as const, bytes: Buffer.from([1]), mime: "image/png", filename: "a.png" }),
    setResult: async () => undefined,
  }) as PublishStore;
  const publisher = (log: { campaigns: unknown[]; adSets: Array<Record<string, unknown>> }): MetaPublisher => ({
    mode: "graph", listAdAccounts: async () => [], listPages: async () => [],
    uploadMedia: async () => ({ kind: "image", imageHash: "h" }),
    createCampaign: async (_a, i) => { log.campaigns.push(i); return "new-campaign"; },
    createAdSet: async (_a, i) => { log.adSets.push(i); return `s-${i.group}`; },
    createAd: async () => ({ adId: "ad1", creativeId: "cr" }),
    activate: async () => { throw new Error("publishing must never activate"); },
  });

  it("fills the given campaign (no new one), splits the total daily budget and passes the pixel", async () => {
    const log = { campaigns: [] as unknown[], adSets: [] as Array<Record<string, unknown>> };
    const payload = parsePublishPayload({ adIds: ["a1"], adAccountId: "act_1", pageId: "9", ratios: ["1:1", "9:16"], goal: "sales", totalDailyBudgetMinor: 2001, pixelId: "123456789", campaignId: "777000111", spendCapMinor: 105000 });
    const r = await publishToMeta({ publisher: publisher(log), store: store(["1:1", "9:16"]), payload, now: () => new Date() });
    expect(r.campaignId).toBe("777000111");
    expect(log.campaigns).toEqual([]);
    expect(log.adSets).toHaveLength(2);
    for (const s of log.adSets) expect(s).toMatchObject({ campaignId: "777000111", objective: "OUTCOME_SALES", pixelId: "123456789", dailyBudgetMinor: 1000 });
  });

  it("refuses a budget too small to split, and a campaign id without a total daily budget", async () => {
    const log = { campaigns: [] as unknown[], adSets: [] as Array<Record<string, unknown>> };
    const payload = parsePublishPayload({ adIds: ["a1"], adAccountId: "act_1", pageId: "9", ratios: ["1:1", "9:16"], goal: "sales", totalDailyBudgetMinor: 150, campaignId: "777000111" });
    const r = await publishToMeta({ publisher: publisher(log), store: store(["1:1", "9:16"]), payload, now: () => new Date() });
    expect(r).toMatchObject({ campaignId: null, published: 0 });
    expect(log.adSets).toEqual([]);
    expect(() => parsePublishPayload({ adIds: ["a1"], adAccountId: "act_1", pageId: "9", ratios: ["1:1"], goal: "sales", campaignId: "777000111" })).toThrow(/campaignId/);
  });

  it("the regular publish dialog is unchanged: a new campaign, the per-ad-set budget, no pixel", async () => {
    const log = { campaigns: [] as unknown[], adSets: [] as Array<Record<string, unknown>> };
    const payload = parsePublishPayload({ adIds: ["a1"], adAccountId: "act_1", pageId: "9", ratios: ["1:1"], goal: "sales", budget: 1500 });
    await publishToMeta({ publisher: publisher(log), store: store(["1:1"]), payload, now: () => new Date() });
    expect(log.campaigns).toEqual([expect.objectContaining({ objective: "OUTCOME_SALES" })]);
    expect(log.campaigns[0]).not.toHaveProperty("spendCapMinor");
    expect(log.adSets[0]).toMatchObject({ dailyBudgetMinor: 1500 });
    expect(log.adSets[0]).not.toHaveProperty("pixelId");
  });
});
