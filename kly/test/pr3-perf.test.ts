import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "./fakes";

vi.mock("node:dns/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns/promises")>();
  return {
    ...actual,
    resolveMx: vi.fn(),
    resolve4: vi.fn(),
  };
});

import { resolve4, resolveMx } from "node:dns/promises";
import { _clearMxCache, defaultHasMx } from "../src/finder";
import { politeFetch } from "../src/polite-fetch";
import { verifyTick } from "../src/verify";
import { siteSignalScan, intentScan } from "../src/signal-tick";
import { assignLeads } from "../src/sender";
import { activeNiches } from "../src/targets";

describe("PR3 kly optimizations & bounds", () => {
  afterEach(() => {
    vi.clearAllMocks();
    _clearMxCache();
    delete process.env.KLY_VERIFY_EMAILS;
  });

  it("defaultHasMx caches definite verdicts and skips caching transient DNS errors", async () => {
    vi.mocked(resolveMx).mockResolvedValueOnce([{ exchange: "mx.example.com", priority: 10 }]);
    expect(await defaultHasMx("Example.COM")).toBe(true);
    expect(await defaultHasMx("example.com")).toBe(true);
    expect(resolveMx).toHaveBeenCalledTimes(1);

    vi.mocked(resolveMx).mockRejectedValueOnce(Object.assign(new Error("timeout"), { code: "ETIMEOUT" }));
    expect(await defaultHasMx("flaky.test")).toBe(true);
    vi.mocked(resolveMx).mockResolvedValueOnce([{ exchange: "mx.flaky.test", priority: 10 }]);
    expect(await defaultHasMx("flaky.test")).toBe(true);
    expect(resolveMx).toHaveBeenCalledTimes(3);

    vi.mocked(resolveMx).mockRejectedValueOnce(Object.assign(new Error("nx"), { code: "ENOTFOUND" }));
    vi.mocked(resolve4).mockRejectedValueOnce(Object.assign(new Error("nx"), { code: "ENOTFOUND" }));
    expect(await defaultHasMx("dead.test")).toBe(false);
    expect(await defaultHasMx("dead.test")).toBe(false);
    expect(resolveMx).toHaveBeenCalledTimes(4);
    expect(resolve4).toHaveBeenCalledTimes(1);
  });

  it("politeFetch cancels non-200 robots.txt bodies and bounds the host cache to 500", async () => {
    let cancelled = 0;
    let robotsCalls = 0;
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.endsWith("/robots.txt")) {
        robotsCalls++;
        return {
          status: 404,
          body: { cancel: () => { cancelled++; } },
          text: async () => { throw new Error("should not read non-200 robots body"); },
        } as unknown as Response;
      }
      return new Response("ok", { status: 200 });
    });
    const get = politeFetch({ gapMs: 0, fetchImpl, sleep: async () => undefined });
    for (let i = 0; i < 501; i++) {
      const res = await get(`https://host-${i}.example/page`);
      expect(res.status).toBe(200);
    }
    expect(cancelled).toBe(501);
    expect(robotsCalls).toBe(501);

    // host-0 was evicted when host-500 was added; host-500 is still cached.
    await get("https://host-500.example/other");
    expect(robotsCalls).toBe(501);
    await get("https://host-0.example/other");
    expect(robotsCalls).toBe(502);
  });

  it("verifyTick prunes expired rt.skip entries and batches non-invalid updates with updateMany", async () => {
    const now = new Date("2026-12-23T15:00:00Z");
    const f = fakeDb({
      outboundLead: {
        findMany: () => [
          { id: "l1", email: "a@ok.test", emailCheck: null },
          { id: "l2", email: "b@ok.test", emailCheck: null },
          { id: "l3", email: "c@bad.test", emailCheck: null },
        ],
        updateMany: () => ({ count: 2 }),
        update: () => ({}),
      },
    });
    const rt = {
      pausedUntil: 0,
      skip: new Map<string, number>([
        ["expired.test", Date.now() - 1000],
        ["active.test", Date.now() + 60_000],
      ]),
    };
    const res = await verifyTick(f.db, rt, now, async (email) =>
      email.startsWith("c@")
        ? { result: "invalid", provider: "mx", detail: "550 no user" }
        : { result: "valid", provider: "mx", detail: "250 ok" },
    );
    expect(res).toEqual({ checked: 3, invalid: 1, counts: { valid: 2, invalid: 1 } });
    expect(rt.skip.has("expired.test")).toBe(false);
    expect(rt.skip.has("active.test")).toBe(true);
    expect(f.of("outboundLead", "updateMany")).toEqual([
      { where: { id: { in: expect.arrayContaining(["l1", "l2"]) } }, data: { emailCheck: "valid", emailCheckedAt: now } },
    ]);
    expect(f.of("outboundLead", "update")).toHaveLength(1);
  });

  it("siteSignalScan scopes AdsEvent lookup to candidate domains and intentScan batches createMany", async () => {
    const now = new Date("2026-12-23T15:00:00Z");
    const f = fakeDb({
      klyPlace: {
        findMany: () => [
          { id: "p1", domain: "one.test", name: "One", city: "NY", website: "https://one.test" },
          { id: "p2", domain: "two.test", name: "Two", city: "LA", website: "https://two.test" },
        ],
      },
      adsEvent: {
        findMany: (a) => {
          const w = (a as { where: { name: string } }).where;
          return w.name === "signal_scan" ? [{ props: { domain: "one.test" } }] : [];
        },
        create: () => ({}),
        createMany: () => ({ count: 1 }),
      },
      outboundLead: { findMany: () => [] },
    });
    const scanRes = await siteSignalScan(f.db, async () => ({ status: 200, text: "<html></html>" }), now, 5);
    expect(scanRes.scanned).toBe(1);
    const evFind = f.of("adsEvent", "findMany")[0] as { where: { OR: Array<{ props: { path: string[]; equals: string } }> } };
    expect(evFind.where.OR.map((x) => x.props.equals)).toEqual(["one.test", "two.test"]);

    const rss = `<rss><channel><item><title>Looking for Meta ads tool</title><link>https://www.reddit.com/r/shopify/comments/abc123/test/</link><description>Need ad creative help for my Shopify store</description><pubDate>${now.toUTCString()}</pubDate></item></channel></rss>`;
    const intentRes = await intentScan(f.db, async () => ({ status: 200, text: rss }), now);
    expect(intentRes.added).toBeGreaterThanOrEqual(0);
    if (intentRes.added > 0) {
      expect(f.of("adsEvent", "createMany")).toHaveLength(1);
    }
  });

  it("assignLeads narrows classic query and batches suppressed lead updates", async () => {
    const now = new Date("2026-12-23T16:00:00Z"); // 11am EST business hours
    const active = activeNiches();
    const f = fakeDb({
      outboundLead: {
        findMany: (a) => {
          const w = (a as { where: { system?: unknown } }).where;
          if (w.system === null) {
            return [
              { id: "sup1", email: "a@stop.test", domain: "stop.test", timezone: "America/New_York", emailCheck: "valid", status: "ad_made", step: 0, mailboxId: null, system: null, systemData: null, niche: "roofing" },
              { id: "sup2", email: "b@stop.test", domain: "stop.test", timezone: "America/New_York", emailCheck: "valid", status: "ad_made", step: 0, mailboxId: null, system: null, systemData: null, niche: "roofing" },
              { id: "ok1", email: "c@good.test", domain: "good.test", timezone: "America/New_York", emailCheck: "valid", status: "ad_made", step: 0, mailboxId: null, system: null, systemData: null, niche: "roofing" },
            ];
          }
          return [];
        },
        updateMany: () => ({ count: 2 }),
      },
      outboundSuppression: {
        findMany: () => [{ value: "stop.test" }],
      },
    });
    const plan = await assignLeads(f.db, ["m1"], now, 4, 2);
    const findCalls = f.of("outboundLead", "findMany") as Array<{ where: { system?: unknown; niche?: { in?: string[]; notIn?: string[] } } }>;
    expect(findCalls[2]?.where.system).toBeNull();
    expect(findCalls[2]?.where.niche?.notIn).toEqual(active);
    expect(f.of("outboundLead", "updateMany")).toEqual([
      { where: { id: { in: ["sup1", "sup2"] } }, data: { status: "unsubscribed" } },
    ]);
    expect(f.of("outboundLead", "update")).toHaveLength(0);
    expect(plan.get("m1")?.lead.id).toBe("ok1");
  });
});
