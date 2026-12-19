import { describe, expect, it } from "vitest";
import { GraphClient } from "../core/graph-publisher";
import { goalFromObjective, previousWindow, purchaseCount, readAdDetail, readMetaReport, resolveRange } from "../core/reporting";

type Route = (url: URL) => unknown;
/** Fake Graph: answers by path (+ optional `since` of time_range). Records every call; fails on any POST. */
function fakeGraph(routes: Record<string, unknown | unknown[] | Route>) {
  const calls: URL[] = [];
  const queues = new Map<string, unknown[]>();
  const fetch = async (input: string | URL, init?: RequestInit) => {
    expect(init?.method).toBe("GET");
    const url = new URL(String(input));
    calls.push(url);
    const path = url.pathname.replace(/^\/v\d+\.\d+\/?/, "");
    const since = url.searchParams.get("time_range") ? (JSON.parse(url.searchParams.get("time_range")!) as { since: string }).since : null;
    const key = since && routes[`${path}@${since}`] !== undefined ? `${path}@${since}` : path;
    const r = routes[key];
    if (r === undefined) return Response.json({ error: { message: `no fixture for ${key}` } }, { status: 400 });
    if (typeof r === "function") return Response.json((r as Route)(url));
    if (Array.isArray(r)) {
      if (!queues.has(key)) queues.set(key, [...r]);
      return Response.json(queues.get(key)!.shift() ?? { data: [] });
    }
    return Response.json(r);
  };
  return { graph: new GraphClient({ accessToken: "t", fetch }), calls };
}

const ACCOUNT = { name: "Joe's Plumbing", currency: "USD", timezone_name: "America/Los_Angeles" };
// 17 Dec 2026 06:00 UTC is still 16 Dec in Los Angeles.
const NOW = new Date("2026-12-17T06:00:00Z");
const leadCampaign = { campaign_id: "111", campaign_name: "Leads", objective: "OUTCOME_LEADS", spend: "100.50", impressions: "10000", inline_link_clicks: "200", actions: [{ action_type: "lead", value: "10" }, { action_type: "offsite_conversion.fb_pixel_purchase", value: "1" }] };
const salesCampaign = {
  campaign_id: "222", campaign_name: "Shop", objective: "OUTCOME_SALES", spend: "50", impressions: "5000", inline_link_clicks: "100",
  actions: [{ action_type: "omni_purchase", value: "4" }, { action_type: "offsite_conversion.fb_pixel_purchase", value: "4" }],
  action_values: [{ action_type: "omni_purchase", value: "400.00" }, { action_type: "offsite_conversion.fb_pixel_purchase", value: "400.00" }],
};

describe("ranges", () => {
  it("resolves presets in the account time zone", () => {
    expect(resolveRange({ preset: "today" }, "America/Los_Angeles", NOW)).toMatchObject({ since: "2026-12-16", until: "2026-12-16" });
    expect(resolveRange({ preset: "this_month" }, "America/Los_Angeles", NOW)).toMatchObject({ since: "2026-12-01", until: "2026-12-16" });
    expect(resolveRange({ preset: "last_month" }, "Europe/Berlin", NOW)).toMatchObject({ since: "2026-11-01", until: "2026-11-30" });
    expect(resolveRange({ preset: "last_7d" }, "UTC", NOW)).toMatchObject({ since: "2026-12-10", until: "2026-12-16" });
    expect(resolveRange({ preset: "last_month" }, "UTC", new Date("2027-01-05T12:00:00Z"))).toMatchObject({ since: "2026-12-01", until: "2026-12-31" });
    expect(resolveRange({ since: "2026-12-01", until: "2027-02-01" }, "UTC", NOW).until).toBe("2026-12-17");
  });
  it("compares with the immediately preceding window of the same length", () => {
    expect(previousWindow("2026-12-01", "2026-12-16")).toEqual({ since: "2026-11-15", until: "2026-11-30" });
    expect(previousWindow("2026-12-10", "2026-12-10")).toEqual({ since: "2026-12-09", until: "2026-12-09" });
  });
});

describe("goals and purchases", () => {
  it("maps objectives, not actions, to goals", () => {
    expect(goalFromObjective("LEAD_GENERATION")).toBe("leads");
    expect(goalFromObjective("PRODUCT_CATALOG_SALES")).toBe("purchases");
    expect(goalFromObjective("LINK_CLICKS")).toBe("traffic");
    expect(goalFromObjective("BRAND_AWARENESS")).toBe("awareness");
    expect(goalFromObjective("VIDEO_VIEWS")).toBe("engagement");
    expect(goalFromObjective("APP_INSTALLS")).toBe("other");
    expect(goalFromObjective(undefined)).toBe("other");
  });
  it("never adds omni and pixel purchases together", () => {
    expect(purchaseCount(salesCampaign.actions)).toEqual({ count: 4, type: "omni_purchase" });
    expect(purchaseCount([{ action_type: "offsite_conversion.fb_pixel_purchase", value: "2" }])).toEqual({ count: 2, type: "offsite_conversion.fb_pixel_purchase" });
  });
});

describe("readMetaReport", () => {
  it("reads campaign rows with per-goal results, minor-unit money and a previous-period comparison", async () => {
    const { graph, calls } = fakeGraph({
      act_77: ACCOUNT,
      "act_77/insights@2026-12-01": [{ data: [leadCampaign], paging: { next: "https://x", cursors: { after: "c1" } } }, { data: [salesCampaign] }],
      "act_77/insights@2026-11-15": { data: [{ ...leadCampaign, spend: "80", actions: [{ action_type: "lead", value: "8" }] }] },
      "": { 111: { effective_status: "ACTIVE" }, 222: { effective_status: "PAUSED" } },
    });
    const r = await readMetaReport(graph, { adAccountId: "77", range: { preset: "this_month" }, level: "campaign", compareToPrevious: true, now: NOW });
    expect(r).toMatchObject({ accountName: "Joe's Plumbing", currency: "USD", timezone: "America/Los_Angeles", since: "2026-12-01", until: "2026-12-16", complete: true });
    const [leads, sales] = r.rows;
    // One stray pixel purchase does not make the lead campaign a purchases campaign.
    expect(leads).toMatchObject({ id: "111", goal: "leads", spendMinor: 10050, leads: 10, purchases: 1, results: 10, costPerResultMinor: 1005, ctr: 0.02, status: "ACTIVE" });
    expect(leads!.purchaseValueMinor).toBeNull();
    expect(sales).toMatchObject({ id: "222", goal: "purchases", purchases: 4, purchaseValueMinor: 40000, results: 4, costPerResultMinor: 1250, status: "PAUSED" });
    expect(r.totals).toEqual({ spendMinor: 15050, impressions: 15000, clicks: 300, leads: 10, purchases: 5, purchaseValueMinor: null });
    expect(r.previous).toEqual({ since: "2026-11-15", until: "2026-11-30", totals: { spendMinor: 8000, impressions: 10000, clicks: 200, leads: 8, purchases: 0, purchaseValueMinor: 0 }, complete: true });
    // The cursor came from paging.cursors.after, never from the provider's next URL.
    expect(calls.some((u) => u.searchParams.get("after") === "c1")).toBe(true);
    expect(JSON.parse(calls[1]!.searchParams.get("time_range")!)).toEqual({ since: "2026-12-01", until: "2026-12-16" });
  });

  it("drops malformed rows and says the totals are a minimum instead of counting missing spend as zero", async () => {
    const { graph } = fakeGraph({
      act_77: ACCOUNT,
      "act_77/insights": { data: [leadCampaign, { ...salesCampaign, spend: undefined }, { ...salesCampaign, campaign_id: "333", impressions: "lots" }] },
      "": {},
    });
    const r = await readMetaReport(graph, { adAccountId: "act_77", range: { preset: "last_7d" }, level: "campaign", now: NOW });
    expect(r.complete).toBe(false);
    expect(r.rows.map((x) => x.id)).toEqual(["111"]);
    expect(r.notes.join(" ")).toMatch(/2 rows .*left out/);
  });

  it("marks a report cut off by the page cap as incomplete", async () => {
    const page = (n: number) => ({ data: [{ ...leadCampaign, campaign_id: String(n) }], paging: { next: "more", cursors: { after: `c${n}` } } });
    const { graph } = fakeGraph({ act_77: ACCOUNT, "act_77/insights": [page(1), page(2), page(3)], "": {} });
    const r = await readMetaReport(graph, { adAccountId: "77", range: { preset: "last_30d" }, level: "campaign", now: NOW, maxPages: 2 });
    expect(r.complete).toBe(false);
    expect(r.rows).toHaveLength(2);
  });

  it("builds the account row from campaigns and refuses to crown one goal when goals are mixed", async () => {
    const { graph } = fakeGraph({ act_77: ACCOUNT, "act_77/insights": { data: [leadCampaign, salesCampaign] } });
    const r = await readMetaReport(graph, { adAccountId: "77", range: { preset: "last_30d" }, level: "account", now: NOW });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ level: "account", goal: "other", results: 0, costPerResultMinor: null, leads: 10, purchases: 5, spendMinor: 15050 });
    expect(r.notes.join(" ")).toMatch(/different goals/);
  });

  it("reads ad creatives (thumbnail, headline, body) for ad rows", async () => {
    const adRow = { ad_id: "901", ad_name: "Spring", campaign_id: "111", campaign_name: "Leads", objective: "LEAD_GENERATION", spend: "20", impressions: "1000", actions: [{ action_type: "lead", value: "4" }] };
    const { graph } = fakeGraph({
      act_77: ACCOUNT,
      "act_77/insights": { data: [adRow] },
      "": { 901: { effective_status: "ACTIVE", creative: { thumbnail_url: "https://cdn.example/t.jpg", object_story_spec: { link_data: { name: "Fix it today", message: "Same-day plumbing." } } } } },
    });
    const r = await readMetaReport(graph, { adAccountId: "77", range: { preset: "last_7d" }, level: "ad", now: NOW });
    expect(r.rows[0]).toMatchObject({ id: "901", campaignId: "111", goal: "leads", clicks: 0, results: 4, costPerResultMinor: 500, thumbnailUrl: "https://cdn.example/t.jpg", headline: "Fix it today", body: "Same-day plumbing." });
  });

  it("refuses an account without a currency", async () => {
    const { graph } = fakeGraph({ act_77: { name: "x" } });
    await expect(readMetaReport(graph, { adAccountId: "77", range: { preset: "today" }, level: "account", now: NOW })).rejects.toThrow(/currency/);
  });

  it("fetches previous-period insights concurrently with status/creative enrichment", async () => {
    const order: string[] = [];
    let releaseObj!: () => void;
    const objGate = new Promise<void>((res) => { releaseObj = res; });
    const fetch = async (input: string | URL) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\/v\d+\.\d+\/?/, "");
      if (path === "act_77") return Response.json(ACCOUNT);
      if (path === "act_77/insights") {
        const since = (JSON.parse(url.searchParams.get("time_range")!) as { since: string }).since;
        if (since === "2026-12-01") return Response.json({ data: [leadCampaign] });
        order.push("prev:start");
        releaseObj();
        order.push("prev:end");
        return Response.json({ data: [{ ...leadCampaign, spend: "80" }] });
      }
      if (path === "") {
        order.push("obj:start");
        await objGate;
        order.push("obj:end");
        return Response.json({ 111: { effective_status: "ACTIVE" } });
      }
      return Response.json({ error: { message: `unexpected ${path}` } }, { status: 400 });
    };
    const r = await readMetaReport(new GraphClient({ accessToken: "t", fetch }), {
      adAccountId: "77", range: { preset: "this_month" }, level: "campaign", compareToPrevious: true, now: NOW,
    });
    expect(r.previous?.totals.spendMinor).toBe(8000);
    expect(r.rows[0]?.status).toBe("ACTIVE");
    expect(order.indexOf("prev:start")).toBeLessThan(order.indexOf("obj:end"));
  });
});

describe("readAdDetail", () => {
  it("reads one ad with its campaign goal and creative", async () => {
    const { graph } = fakeGraph({
      901: { id: "901", name: "Spring", effective_status: "ACTIVE", account_id: "77", campaign: { id: "222", name: "Shop", objective: "CONVERSIONS" }, creative: { title: "Sale", body: "20% off", image_url: "https://cdn.example/i.png" } },
      act_77: ACCOUNT,
      "901/insights": { data: [{ ad_id: "901", ad_name: "Spring", spend: "30", impressions: "3000", inline_link_clicks: "30", actions: [{ action_type: "offsite_conversion.fb_pixel_purchase", value: "3" }], action_values: [{ action_type: "offsite_conversion.fb_pixel_purchase", value: "90" }] }] },
    });
    const d = await readAdDetail(graph, "901", { now: NOW });
    expect(d.ad).toMatchObject({ name: "Spring", goal: "purchases", campaignName: "Shop", headline: "Sale", body: "20% off", thumbnailUrl: "https://cdn.example/i.png" });
    expect(d.row).toMatchObject({ goal: "purchases", results: 3, costPerResultMinor: 1000, purchaseValueMinor: 9000 });
    expect(d.complete).toBe(true);
  });

  it("keeps no-delivery as no row (unknown), not a zero row", async () => {
    const { graph } = fakeGraph({ 901: { id: "901", account_id: "77", campaign: { objective: "OUTCOME_LEADS" } }, act_77: ACCOUNT, "901/insights": { data: [] } });
    const d = await readAdDetail(graph, "901", { now: NOW });
    expect(d.row).toBeNull();
    expect(d.notes.join(" ")).toMatch(/no delivery/);
  });
});

describe("readCampaigns", () => {
  it("lists live campaigns with their goal and skips deleted ones", async () => {
    const { readCampaigns } = await import("../core/reporting");
    const { graph } = fakeGraph({ "act_77/campaigns": { data: [
      { id: "111", name: "Leads", effective_status: "ACTIVE", objective: "OUTCOME_LEADS", daily_budget: "2000" },
      { id: "222", name: "Old", effective_status: "DELETED", objective: "OUTCOME_SALES" },
      { id: "bad" },
    ] } });
    const r = await readCampaigns(graph, "77", { currency: "USD" });
    expect(r.campaigns).toEqual([{ id: "111", name: "Leads", status: "ACTIVE", objective: "OUTCOME_LEADS", goal: "leads", dailyBudgetMinor: 2000 }]);
    expect(r.complete).toBe(false);
  });
});
