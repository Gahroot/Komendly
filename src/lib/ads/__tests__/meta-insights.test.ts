import { afterEach, describe, expect, it, vi } from "vitest";
import { loadMetaCampaignSpend, resolveMetaNames } from "../meta-insights";
import { sanitizeFirstTouch, parseFirstTouch, serializeFirstTouch } from "@/lib/analytics/first-touch";

describe("meta-insights", () => {
  const origEnv = { ...process.env };
  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...origEnv };
  });

  it("cancels unread bodies on non-OK resolveMetaNames responses and fetches chunks concurrently", async () => {
    process.env.META_ADS_TOKEN = "test-token";
    const cancel = vi.fn().mockResolvedValue(undefined);
    let inFlight = 0;
    let maxInFlight = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      const ids = new URL(String(url)).searchParams.get("ids")!.split(",");
      if (ids[0] === "100000") {
        return { ok: false, status: 500, body: { cancel } } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => Object.fromEntries(ids.map((id) => [id, { name: `Name ${id}` }])),
      } as unknown as Response;
    }));

    const ids = Array.from({ length: 100 }, (_, i) => String(100000 + i));
    const names = await resolveMetaNames(ids, Date.now());
    expect(maxInFlight).toBe(2);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(names.get("100000")).toBeUndefined();
    expect(names.get("100050")).toBe("Name 100050");
  });

  it("runs insights and active campaign list concurrently in loadMetaCampaignSpend", async () => {
    process.env.META_ADS_TOKEN = "test-token";
    process.env.META_AD_ACCOUNT_ID = "123";
    let inFlight = 0;
    let maxInFlight = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      if (String(url).includes("/insights")) {
        return { ok: true, json: async () => ({ data: [{ campaign_id: "1", campaign_name: "Komendly Main", spend: "12.50", clicks: "5", impressions: "100" }] }) } as unknown as Response;
      }
      return { ok: true, json: async () => ({ data: [{ id: "1", name: "Komendly Main" }, { id: "2", name: "Komendly Idle" }] }) } as unknown as Response;
    }));

    const res = await loadMetaCampaignSpend("2026-12-01", "2026-12-07");
    expect(maxInFlight).toBe(2);
    expect(res.status).toBe("ok");
    expect(res.campaigns.map((c) => c.campaignId)).toEqual(["1", "2"]);
  });
});

describe("sanitizeFirstTouch parity", () => {
  it("matches parseFirstTouch(serializeFirstTouch(t))", () => {
    const sample = { utm_source: "facebook", utm_campaign: "c1", fbclid: "abc_123", landing: "/ads", at: "2026-12-20T00:00:00Z", extra: "drop" };
    expect(sanitizeFirstTouch(sample)).toEqual(parseFirstTouch(serializeFirstTouch(sample)));
    expect(sanitizeFirstTouch({ extra: "only" })).toBeNull();
  });
});
