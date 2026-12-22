import { describe, expect, it } from "vitest";
import { ownBusiness } from "../src/captain/own-business";
import { createAdlibFetcher, MISS_CACHE_MS, scanPageDetailed, type AdlibDb } from "../src/growth/adlib-scan";
import { syncStripeCheckouts } from "../src/growth/checkout-recovery";

describe("ownBusiness groupBy aggregation", () => {
  it("picks the brand with the most own runs via adRun.groupBy without nested run rows", async () => {
    let groupByCalls = 0;
    let sawRunsSelect = false;
    const d1 = new Date("2026-12-10T00:00:00Z");
    const d2 = new Date("2026-12-20T00:00:00Z");
    const db = {
      adsEvent: { findMany: async () => [] },
      growthService: { findUnique: async () => null },
      brandProfile: {
        findMany: async (args: { select?: Record<string, unknown> }) => {
          if (args.select && "runs" in args.select) sawRunsSelect = true;
          return [
            { id: "b1", name: "Prospect", url: "https://prospect.com", domain: "prospect.com", landingPage: null, mainOffer: null, audience: null, voice: null, updatedAt: d2 },
            { id: "b2", name: "Owner", url: "https://owner.com", domain: "owner.com", landingPage: null, mainOffer: null, audience: null, voice: null, updatedAt: d1 },
          ];
        },
      },
      adRun: {
        groupBy: async () => {
          groupByCalls++;
          return [
            { brandProfileId: "b1", _count: { _all: 1 }, _max: { createdAt: d2 } },
            { brandProfileId: "b2", _count: { _all: 60 }, _max: { createdAt: d1 } },
          ];
        },
      },
    };
    const own = await ownBusiness(db as never, "w1");
    expect(sawRunsSelect).toBe(false);
    expect(groupByCalls).toBe(1);
    expect(own?.domain).toBe("owner.com");
    expect(own?.source).toBe("own_runs");
  });
});

describe("adlib-scan lifecycle and cache", () => {
  it("cancels the unread challenge POST body before retrying GET", async () => {
    let postCancelled = false;
    let call = 0;
    const fetcher = createAdlibFetcher({
      minIntervalMs: 0,
      sleep: async () => {},
      fetch: async () => {
        call++;
        if (call === 1) return { ok: true, status: 200, headers: new Headers(), text: async () => "<script>fetch('/__rd_verify_abc', {method:'POST'})</script>", body: null } as unknown as Response;
        if (call === 2) return { ok: true, status: 200, headers: new Headers({ "set-cookie": "rd_challenge=ok; Path=/" }), body: { cancel: async () => { postCancelled = true; } } } as unknown as Response;
        return { ok: true, status: 200, headers: new Headers(), text: async () => "<html>clean</html>", body: null } as unknown as Response;
      },
    });
    expect(await fetcher.html("https://www.facebook.com/ads/library/")).toBe("<html>clean</html>");
    expect(postCancelled).toBe(true);
  });

  it("reuses createdAt on cached misses instead of issuing a second DB query", async () => {
    let findFirstCalls = 0;
    const now = new Date("2026-12-21T12:00:00Z");
    const db: AdlibDb = {
      adsEvent: {
        findFirst: async () => {
          findFirstCalls++;
          return { props: { target: "website:example.com", pageId: null, scan: null }, createdAt: new Date(now.getTime() - MISS_CACHE_MS + 60_000) };
        },
        create: async () => ({}),
      },
    };
    const r = await scanPageDetailed(db, "example.com", { now, fetcher: { html: async () => { throw new Error("must not fetch"); } } });
    expect(r).toBeNull();
    expect(findFirstCalls).toBe(1);
  });
});

describe("syncStripeCheckouts batching and body cleanup", () => {
  const now = new Date("2026-12-21T12:00:00Z");
  const since = new Date("2026-11-21T12:00:00Z");

  it("cancels unread HTTP error body on Stripe failure", async () => {
    let cancelled = false;
    await expect(
      syncStripeCheckouts(
        {
          db: {} as never,
          provider: null,
          send: async () => {},
          env: { STRIPE_SECRET_KEY: "sk_test" },
          fetchImpl: async () => ({ ok: false, status: 500, body: { cancel: async () => { cancelled = true; } } }) as unknown as Response,
        },
        since,
        now,
      ),
    ).rejects.toThrow("stripe sessions list 500");
    expect(cancelled).toBe(true);
  });

  it("batches existing-event, workspace, and user lookups per page and skips duplicates", async () => {
    let adsEventFindMany = 0;
    let wsFindMany = 0;
    let userFindMany = 0;
    const created: Array<Record<string, unknown>> = [];
    const ts = Math.floor(new Date("2026-12-20T12:00:00Z").getTime() / 1000);
    const sessions = [
      { id: "cs_seen", status: "expired", payment_status: "unpaid", created: ts, amount_total: 4900, metadata: { product: "ads", kind: "plan", plan: "starter", workspaceId: "w1" } },
      { id: "cs_near", status: "expired", payment_status: "unpaid", created: ts + 60, amount_total: 4900, metadata: { product: "ads", kind: "plan", plan: "starter", workspaceId: "w2" } },
      { id: "cs_new_ads", status: "expired", payment_status: "unpaid", created: ts + 3600, amount_total: 4900, metadata: { product: "ads", kind: "plan", plan: "starter", workspaceId: "w1" } },
      { id: "cs_new_user", status: "expired", payment_status: "unpaid", created: ts + 3600, amount_total: 2900, customer_email: "Buy@Example.com", metadata: { planKey: "starter" } },
    ];
    const db = {
      adsEvent: {
        findMany: async () => {
          adsEventFindMany++;
          return [
            { workspaceId: "w1", createdAt: new Date((ts - 10_000) * 1000), props: { sessionId: "cs_seen" } },
            { workspaceId: "w2", createdAt: new Date(ts * 1000), props: {} },
          ];
        },
        create: async (args: { data: Record<string, unknown> }) => {
          created.push(args.data);
          return args.data;
        },
      },
      adsWorkspace: {
        findMany: async () => {
          wsFindMany++;
          return [{ id: "w1", ownerId: "u1" }, { id: "w2", ownerId: "u2" }];
        },
      },
      user: {
        findMany: async () => {
          userFindMany++;
          return [{ id: "u3", email: "buy@example.com" }];
        },
      },
    };
    const added = await syncStripeCheckouts(
      {
        db: db as never,
        provider: null,
        send: async () => {},
        env: { STRIPE_SECRET_KEY: "sk_test" },
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: sessions, has_more: false }) }) as unknown as Response,
      },
      since,
      now,
    );
    expect(added).toBe(2);
    expect(adsEventFindMany).toBe(1);
    expect(wsFindMany).toBe(1);
    expect(userFindMany).toBe(1);
    expect(created.map((c) => (c.props as { sessionId: string }).sessionId)).toEqual(["cs_new_ads", "cs_new_user"]);
  });
});
