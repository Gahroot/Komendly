import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { isRefusedForApiKey } from "@/lib/agent-keys/policy";
import { safeCheckoutOrigin } from "@/lib/checkout-branding";

describe("PR D1 web security, billing, and correctness guards", () => {
  const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;

  afterEach(() => {
    if (originalAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
    vi.restoreAllMocks();
  });

  it("verifyPassword validates hash format and matches valid hashes with timingSafeEqual", async () => {
    const hash = await hashPassword("correct-horse-battery-staple");
    expect(await verifyPassword("correct-horse-battery-staple", hash)).toBe(true);
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
    expect(await verifyPassword("x", "")).toBe(false);
    expect(await verifyPassword("x", ":abcd")).toBe(false);
    expect(await verifyPassword("x", "salt:not-hex")).toBe(false);
    expect(await verifyPassword("x", `salt:${"a".repeat(10)}`)).toBe(false);
  });

  it("isRefusedForApiKey blocks /api/ads/workspaces and /api/ads/workspaces/active", () => {
    expect(isRefusedForApiKey("/api/ads/workspaces")).toBe(true);
    expect(isRefusedForApiKey("/api/ads/workspaces/active")).toBe(true);
    expect(isRefusedForApiKey("/api/ads/workspaces/open")).toBe(true);
    expect(isRefusedForApiKey("/api/ads/runs")).toBe(false);
  });

  it("safeCheckoutOrigin blocks spoofed origins and allows configured / www sibling", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://www.komendly.com";
    const mk = (origin: string | null, reqUrl = "https://www.komendly.com/api/stripe/checkout") => ({
      headers: { get: (k: string) => (k.toLowerCase() === "origin" ? origin : null) },
      nextUrl: { origin: new URL(reqUrl).origin },
    });

    expect(safeCheckoutOrigin(mk("https://evil.example"))).toBe("https://www.komendly.com");
    expect(safeCheckoutOrigin(mk("https://www.komendly.com"))).toBe("https://www.komendly.com");
    expect(safeCheckoutOrigin(mk("https://komendly.com"))).toBe("https://komendly.com");
    expect(safeCheckoutOrigin(mk(null))).toBe("https://www.komendly.com");

    delete process.env.NEXT_PUBLIC_APP_URL;
    expect(safeCheckoutOrigin(mk("https://evil.example", "https://preview.komendly.com/api/x"))).toBe("https://preview.komendly.com");
    expect(safeCheckoutOrigin(mk("https://preview.komendly.com", "https://preview.komendly.com/api/x"))).toBe("https://preview.komendly.com");
  });

  it("kie checkTaskStatus sends timeout signal and guards missing payload data", async () => {
    process.env.KIE_API_KEY = "kie_test_key";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 500, msg: "boom", data: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const { checkTaskStatus } = await import("@/lib/kie/client");
    await expect(checkTaskStatus("task_123")).rejects.toThrow(/boom/);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const init = fetchSpy.mock.calls[0]?.[1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("fal-generate status returns 0 instead of NaN when totalClips is 0", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth", () => ({ getCurrentUser: async () => ({ id: "u1" }) }));
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        falCompositeVideo: {
          findFirst: async () => ({
            id: "cv1",
            userId: "u1",
            status: "generating_clips",
            currentClip: 0,
            totalClips: 0,
            clips: [],
            finalVideoUrl: null,
            thumbnailUrl: null,
            actualDuration: null,
            errorMessage: null,
          }),
        },
      },
    }));
    const { GET } = await import("@/app/api/fal-generate/status/route");
    const res = await GET(new Request("https://www.komendly.com/api/fal-generate/status?id=cv1"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.progress).toBe(0);
    expect(Number.isNaN(body.progress)).toBe(false);
  });
});

describe("PR D1 stripe webhook bonusMinutes and stale subscription guards", () => {
  const userUpdate = vi.fn();
  const userFindUnique = vi.fn();
  const retrieveSub = vi.fn();
  const constructEvent = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    userUpdate.mockReset();
    userFindUnique.mockReset();
    retrieveSub.mockReset();
    constructEvent.mockReset();
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
  });

  it("preserves bonusMinutes on checkout completion and ignores deleted superseded subscription", async () => {
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        user: { findUnique: userFindUnique, update: userUpdate },
      },
    }));
    vi.doMock("@/lib/stripe", () => ({
      stripe: {
        webhooks: { constructEvent },
        subscriptions: { retrieve: retrieveSub },
      },
      resolveSubscriptionPlan: () => ({ plan: "pro", minutes: 30 }),
      minutesForStoredPlan: () => 30,
    }));
    vi.doMock("@/lib/reference-library/billing-stripe", () => ({ isReferenceLibraryStripeObject: () => false }));
    vi.doMock("@/lib/ads/billing-stripe", () => ({ isAdsStripeObject: () => false }));
    vi.doMock("@/lib/ads/billing-webhook", () => ({ handleAdsStripeEvent: vi.fn() }));
    vi.doMock("@/lib/ops/webhook-failure", () => ({ recordWebhookFailure: vi.fn() }));
    vi.doMock("@/lib/growth/checkout-recovery-server", () => ({ recordCheckoutRecovered: vi.fn() }));
    vi.doMock("@/lib/growth/winback", () => ({ recordPaymentFailed: vi.fn(), recordTestimonialChurn: vi.fn(), recordWinbackPayment: vi.fn() }));
    vi.doMock("@/lib/ads/founder-alert", () => ({ testimonialPaidAlert: vi.fn() }));
    vi.doMock("@/lib/credit-fulfilment", () => ({ fulfilCreditPurchase: vi.fn() }));

    const { NextRequest } = await import("next/server");
    const { POST } = await import("@/app/api/stripe/webhooks/route");

    // 1. checkout.session.completed preserves existing bonusMinutes (12 + 30 = 42)
    constructEvent.mockReturnValueOnce({
      type: "checkout.session.completed",
      data: { object: { mode: "subscription", metadata: { userId: "u1" }, customer: "cus_1", subscription: "sub_new", amount_total: 4900 } },
    });
    retrieveSub.mockResolvedValueOnce({ id: "sub_new", items: { data: [{ price: { id: "price_pro" } }] } });
    userFindUnique.mockResolvedValueOnce({ bonusMinutes: 12 });

    const r1 = await POST(new NextRequest("https://www.komendly.com/api/stripe/webhooks", {
      method: "POST",
      headers: { "stripe-signature": "sig" },
      body: "{}",
    }));
    expect(r1.status).toBe(200);
    expect(userUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "u1" },
      data: expect.objectContaining({ minutesLimit: 42, stripeSubscriptionId: "sub_new" }),
    }));

    // 2. customer.subscription.deleted for old subscription does not wipe sub_new
    userUpdate.mockClear();
    constructEvent.mockReturnValueOnce({
      type: "customer.subscription.deleted",
      data: { object: { id: "sub_old", customer: "cus_1" } },
    });
    userFindUnique.mockResolvedValueOnce({ id: "u1", stripeSubscriptionId: "sub_new", bonusMinutes: 12, plan: "pro" });

    const r2 = await POST(new NextRequest("https://www.komendly.com/api/stripe/webhooks", {
      method: "POST",
      headers: { "stripe-signature": "sig" },
      body: "{}",
    }));
    expect(r2.status).toBe(200);
    expect(userUpdate).not.toHaveBeenCalled();
  });
});

describe("PR D1 admin stats date boundary and videos pagination clamping", () => {
  it("uses lt next-month-start in admin stats and clamps invalid/oversized pageSize in admin videos", async () => {
    vi.resetModules();
    const userCount = vi.fn(async (_args?: { where?: { createdAt?: { lt?: Date } } }) => 1);
    const agg = vi.fn(async () => ({ _sum: { amountPaid: 500 } }));
    const findMany = vi.fn(async () => []);
    vi.doMock("@/lib/auth", () => ({ getCurrentUser: async () => ({ id: "admin1", isAdmin: true }) }));
    vi.doMock("@/lib/internal-accounts", () => ({ loadInternalIds: async () => ({ userIds: [] }) }));
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        user: { count: userCount, findMany: async () => [] },
        generatedVideo: { count: async () => 0, findMany, groupBy: async () => [] },
        creditPurchase: { aggregate: agg },
      },
    }));
    const { GET: getStats } = await import("@/app/api/admin/stats/route");
    const statsRes = await getStats();
    expect(statsRes.status).toBe(200);
    const lastMonthArgs = userCount.mock.calls.find((c) => Boolean(c[0]?.where?.createdAt?.lt));
    expect(lastMonthArgs).toBeTruthy();

    const { NextRequest } = await import("next/server");
    const { GET: getVideos } = await import("@/app/api/admin/videos/route");
    const videosRes = await getVideos(new NextRequest("https://www.komendly.com/api/admin/videos?page=-5&pageSize=99999"));
    expect(videosRes.status).toBe(200);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 100 }));
  });
});
