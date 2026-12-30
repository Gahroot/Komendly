import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));
import { getAdsStripe } from "@/lib/ads/billing-stripe";
import { getS3Client } from "@/lib/ads/storage";
import { gather } from "@/lib/exec/gather";
import { sendCustomWebhookNotification, sendDiscordNotification, sendSlackNotification } from "@/lib/notifications";

const ORIG_ENV = { ...process.env };

describe("PR6 web client caching, parallelism, and fetch guards", () => {
  afterEach(() => {
    process.env = { ...ORIG_ENV };
    vi.restoreAllMocks();
  });

  it("getS3Client caches by config tuple and refreshes when env changes", () => {
    process.env.S3_ENDPOINT = "https://s3-a.test";
    process.env.S3_REGION = "auto";
    process.env.S3_URL_STYLE = "path";
    process.env.S3_ACCESS_KEY_ID = "ak1";
    process.env.S3_SECRET_ACCESS_KEY = "sk1";
    const c1 = getS3Client();
    const c2 = getS3Client();
    expect(c1).toBe(c2);

    process.env.S3_ACCESS_KEY_ID = "ak2";
    const c3 = getS3Client();
    expect(c3).not.toBe(c1);
  });

  it("getAdsStripe caches by STRIPE_SECRET_KEY and returns null when unset", () => {
    delete process.env.STRIPE_SECRET_KEY;
    expect(getAdsStripe()).toBeNull();

    process.env.STRIPE_SECRET_KEY = "sk_test_pr6_a";
    const s1 = getAdsStripe();
    const s2 = getAdsStripe();
    expect(s1).not.toBeNull();
    expect(s1).toBe(s2);

    process.env.STRIPE_SECRET_KEY = "sk_test_pr6_b";
    const s3 = getAdsStripe();
    expect(s3).not.toBe(s1);
  });

  it("exec/gather loads feature flags and system heartbeats concurrently with event queries", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const delay = async <T>(val: T): Promise<T> => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      return val;
    };
    const db = {
      adsEvent: { findMany: async () => delay([]) },
      adsFeatureFlag: { findMany: async () => delay([{ key: "sys_kly", enabled: true }]) },
      engineHeartbeat: { findUnique: async () => delay({ meta: { outputs: 3 } }) },
    };
    const ctx = await gather(db as never, new Date("2026-12-25T05:00:00Z"));
    expect(maxInFlight).toBeGreaterThanOrEqual(15);
    expect(ctx.flags.sys_kly).toBe(true);
    expect(ctx.channels.length).toBeGreaterThan(0);
  });

  it("notification webhooks pass AbortSignal timeouts and cancel unread bodies", async () => {
    let cancelled = 0;
    const signals: boolean[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      signals.push(init?.signal instanceof AbortSignal);
      return { ok: true, status: 200, body: { cancel: async () => { cancelled++; } } } as unknown as Response;
    });
    const payload = {
      event: "video.completed" as const,
      videoId: "v1",
      userId: "u1",
      timestamp: new Date("2026-12-25T05:00:00Z"),
    };
    expect(await sendSlackNotification(payload, "https://hooks.test/slack")).toBe(true);
    expect(await sendDiscordNotification(payload, "https://hooks.test/discord")).toBe(true);
    expect(await sendCustomWebhookNotification(payload, "https://hooks.test/custom")).toBe(true);
    expect(signals).toEqual([true, true, true]);
    expect(cancelled).toBe(3);
  });
});
