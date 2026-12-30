import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  session: null as Record<string, unknown> | null,
  cookieUser: null as { id: string } | null,
  claims: new Set<string>(),
  minted: [] as string[],
}));

vi.mock("@/lib/ads/abuse", () => ({ rateLimit: vi.fn(async () => true) }));
vi.mock("@/lib/ads/run", () => ({ fingerprintFrom: () => ({ ip: "1.2.3.4" }) }));
vi.mock("@/lib/ads/billing-stripe", () => ({
  getAdsStripe: () => ({
    checkout: { sessions: { retrieve: vi.fn(async () => state.session) } },
  }),
}));
vi.mock("@/lib/auth", () => ({
  getCookieUser: vi.fn(async () => state.cookieUser),
  createSession: vi.fn(async (id: string) => { state.minted.push(id); return `tok_${id}`; }),
  setSessionCookie: vi.fn(async () => undefined),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(async () => ({
        id: "u1",
        email: "buyer@example.com",
        name: "Buyer",
        plan: "pro",
        subscriptionStatus: "active",
      })),
    },
    adsEvent: {
      create: vi.fn(async ({ data }: { data: { id: string } }) => {
        if (state.claims.has(data.id)) throw Object.assign(new Error("dup"), { code: "P2002" });
        state.claims.add(data.id);
        return data;
      }),
    },
  },
}));

import { POST } from "../login-after-payment/route";
import { isRefusedForApiKey } from "@/lib/agent-keys/policy";

const post = (body: unknown) =>
  POST(new NextRequest("https://www.komendly.com/api/auth/login-after-payment", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));

beforeEach(() => {
  state.cookieUser = null;
  state.claims.clear();
  state.minted = [];
  state.session = {
    mode: "subscription",
    payment_status: "paid",
    metadata: { userId: "u1" },
    created: Math.floor(Date.now() / 1000) - 30,
  };
});

describe("login-after-payment auth hardening", () => {
  it("rejects requests without a valid Stripe checkout sessionId", async () => {
    const res = await post({ userId: "u1" });
    expect(res.status).toBe(400);
    expect(state.minted).toEqual([]);
  });

  it("rejects mismatched userId or unpaid/expired sessions", async () => {
    expect((await post({ userId: "u2", sessionId: "cs_live_123" })).status).toBe(403);
    state.session!.payment_status = "unpaid";
    expect((await post({ userId: "u1", sessionId: "cs_live_123" })).status).toBe(403);
    state.session!.payment_status = "paid";
    state.session!.created = Math.floor(Date.now() / 1000) - 7200;
    expect((await post({ userId: "u1", sessionId: "cs_live_123" })).status).toBe(403);
    expect(state.minted).toEqual([]);
  });

  it("mints exactly one session per fresh paid checkout sessionId", async () => {
    expect((await post({ userId: "u1", sessionId: "cs_live_once" })).status).toBe(200);
    expect((await post({ userId: "u1", sessionId: "cs_live_once" })).status).toBe(403);
    expect(state.minted).toEqual(["u1"]);
  });

  it("refuses agent API keys on billing and ad-account disconnect endpoints", () => {
    expect(isRefusedForApiKey("/api/ads-billing/self-refund")).toBe(true);
    expect(isRefusedForApiKey("/api/ads-billing/three-months")).toBe(true);
    expect(isRefusedForApiKey("/api/ads/meta/disconnect")).toBe(true);
    expect(isRefusedForApiKey("/api/ads/google/disconnect")).toBe(true);
    expect(isRefusedForApiKey("/api/ads/runs")).toBe(false);
  });
});
