import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string; isAdmin?: boolean } | null,
  rateLimit: vi.fn(),
  creditBalance: 100,
  ledger: [] as Array<{ id: string; workspaceId: string; reason: string; delta: number; createdAt: Date; stripeRef: string | null }>,
  refunds: [] as Array<Record<string, unknown>>,
  stripeRefundCreate: vi.fn(),
  generatedVideo: { findFirst: vi.fn(), update: vi.fn() },
  ws: { id: "ws1", ownerId: "u1", stripeCustomerId: "cus_1", creditBalance: 100, unlimitedUntil: null },
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUser: vi.fn(async () => state.user),
  validateSession: vi.fn(async () => null),
}));
vi.mock("@/lib/ads/abuse", () => ({ rateLimit: state.rateLimit }));
vi.mock("@/lib/ads/billing-stripe", () => ({
  getAdsStripe: () => ({ refunds: { create: state.stripeRefundCreate }, charges: { list: vi.fn() } }),
}));
vi.mock("@/lib/prisma", () => {
  const prisma = {
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
    $queryRaw: async () => [{ creditBalance: state.ws.creditBalance, unlimitedUntil: state.ws.unlimitedUntil }],
    adsWorkspace: {
      findUnique: async (q: { where: { id?: string; stripeCustomerId?: string } }) =>
        q.where.id === state.ws.id || q.where.stripeCustomerId === state.ws.stripeCustomerId ? { ...state.ws } : null,
      update: async (q: { data: Record<string, unknown> }) => {
        Object.assign(state.ws, q.data);
        return { ...state.ws };
      },
    },
    creditLedger: {
      findUnique: async (q: { where: { stripeRef: string } }) => state.ledger.find((r) => r.stripeRef === q.where.stripeRef) ?? null,
      findFirst: async (q: { where: { workspaceId: string; reason?: string } }) =>
        [...state.ledger].reverse().find((r) => r.workspaceId === q.where.workspaceId && (!q.where.reason || r.reason === q.where.reason)) ?? null,
      aggregate: async (q: { where: { workspaceId: string; createdAt?: { gt: Date }; reason?: { in: string[] } } }) => {
        const sum = state.ledger
          .filter((r) =>
            r.workspaceId === q.where.workspaceId &&
            (!q.where.createdAt?.gt || r.createdAt > q.where.createdAt.gt) &&
            (!q.where.reason?.in || q.where.reason.in.includes(r.reason)),
          )
          .reduce((a, b) => a + b.delta, 0);
        return { _sum: { delta: sum } };
      },
      create: async (q: { data: { workspaceId: string; reason: string; delta: number; stripeRef?: string | null } }) => {
        const row = { id: `l${state.ledger.length + 1}`, createdAt: new Date(), stripeRef: null, ...q.data };
        state.ledger.push(row);
        return row;
      },
    },
    adsRefund: {
      findFirst: async (q?: { where?: { stripeRefundId?: string | { in: string[] } } }) => {
        const w = q?.where?.stripeRefundId;
        if (!w) return state.refunds[0] ?? null;
        if (typeof w === "string") return state.refunds.find((r) => r.stripeRefundId === w) ?? null;
        return state.refunds.find((r) => typeof r.stripeRefundId === "string" && w.in.includes(r.stripeRefundId)) ?? null;
      },
      findMany: async (q?: { where?: { stripeRefundId?: { in: string[] } } }) => {
        const ids = q?.where?.stripeRefundId?.in;
        if (!ids) return [...state.refunds];
        return state.refunds.filter((r) => typeof r.stripeRefundId === "string" && ids.includes(r.stripeRefundId));
      },
      create: async (q: { data: Record<string, unknown> }) => {
        const row = { id: `ref_${state.refunds.length + 1}`, ...q.data };
        state.refunds.push(row);
        return row;
      },
      upsert: async (q: { where: { stripeRefundId: string }; create: Record<string, unknown> }) => {
        const hit = state.refunds.find((r) => r.stripeRefundId === q.where.stripeRefundId);
        if (hit) return hit;
        const row = { id: `ref_${state.refunds.length + 1}`, ...q.create };
        state.refunds.push(row);
        return row;
      },
      update: async (q: { where: { id: string }; data: Record<string, unknown> }) => {
        const hit = state.refunds.find((r) => r.id === q.where.id);
        if (hit) Object.assign(hit, q.data);
        return hit;
      },
    },
    adsEvent: { findFirst: async () => null, create: async () => ({}) },
    generatedVideo: state.generatedVideo,
  };
  return { prisma };
});
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn(async () => undefined) }));
vi.mock("@/lib/ads/commissions", () => ({ commissionsForStripeEvent: vi.fn(async () => undefined) }));
vi.mock("@/lib/ads/payment-alert", () => ({ adsPaymentAlert: vi.fn(async () => undefined) }));
vi.mock("@/lib/ads/delivery-server", () => ({ recordDeliveryIssue: vi.fn(async () => undefined) }));
vi.mock("@/lib/ads/team/stop", () => ({ recordTeamHired: vi.fn(async () => undefined), stopTeamFor: vi.fn(async () => undefined) }));

import type Stripe from "stripe";
import { isAuthorizedCron } from "@/lib/ops/security/cron-auth";
import { expireIncludedCredits } from "../credits";
import { issueAdsRefund } from "../billing-admin";
import { handleAdsStripeEvent } from "../billing-webhook";
import { POST as generatePost, GET as generateGet } from "@/app/api/generate/route";
import { GET as genStatusGet, POST as genStatusPost, DELETE as genStatusDelete } from "@/app/api/generate/status/[jobId]/route";
import { POST as mirageWebhookPost } from "@/app/api/mirage/status/route";
import { POST as capiPost } from "@/app/api/facebook-capi/route";

beforeEach(() => {
  state.user = null;
  state.rateLimit.mockReset();
  state.stripeRefundCreate.mockReset();
  state.generatedVideo.findFirst.mockReset();
  state.generatedVideo.update.mockReset();
  state.ledger = [];
  state.refunds = [];
  state.ws = { id: "ws1", ownerId: "u1", stripeCustomerId: "cus_1", creditBalance: 100, unlimitedUntil: null };
});
afterEach(() => vi.unstubAllEnvs());

describe("PR9 web security & billing integrity", () => {
  it("isAuthorizedCron checks Bearer CRON_SECRET in constant time", () => {
    vi.stubEnv("CRON_SECRET", "s3cret-token");
    expect(isAuthorizedCron(new Request("https://x", { headers: { authorization: "Bearer s3cret-token" } }))).toBe(true);
    expect(isAuthorizedCron(new Request("https://x", { headers: { authorization: "Bearer wrong" } }))).toBe(false);
    expect(isAuthorizedCron(new Request("https://x", { headers: { authorization: "Bearer s3cret-tokeX" } }))).toBe(false);
    expect(isAuthorizedCron(new Request("https://x"))).toBe(false);
    vi.stubEnv("CRON_SECRET", "");
    expect(isAuthorizedCron(new Request("https://x", { headers: { authorization: "Bearer " } }))).toBe(false);
  });

  it("expireIncludedCredits counts studio_charge so paid top-up credits are preserved", async () => {
    const t0 = new Date("2026-12-01T00:00:00Z");
    state.ledger.push(
      { id: "g1", workspaceId: "ws1", reason: "subscription_grant", delta: 60, createdAt: t0, stripeRef: "in_1" },
      { id: "s1", workspaceId: "ws1", reason: "studio_charge", delta: -40, createdAt: new Date(t0.getTime() + 1000), stripeRef: "st_1" },
    );
    // Balance = 60 included - 40 studio + 50 top-up = 70. Remaining unused included = 20 (NOT 60!).
    state.ws.creditBalance = 70;
    const res = await expireIncludedCredits("ws1", "in_2");
    expect(res.delta).toBe(-20);
    expect(state.ws.creditBalance).toBe(50);
  });

  it("onChargeRefunded handles multiple partial refunds and admin-first refunds without skipping or double-clawing", async () => {
    state.ws.creditBalance = 100;
    // Admin already recorded first partial refund (re_1: $10 of $20 = 25 of 50 credits for starter top-up? Using topup pack 'pack_50' fallback check).
    state.refunds.push({ id: "r1", stripeRefundId: "re_1", amountCents: 1000, credits: 10 });
    const makeEv = (refunds: Array<{ id: string; amount: number }>, amountRefunded: number) =>
      ({
        id: "evt_r",
        type: "charge.refunded",
        data: {
          object: {
            id: "ch_1",
            customer: "cus_1",
            amount: 2000,
            amount_refunded: amountRefunded,
            refunded: amountRefunded >= 2000,
            metadata: { product: "ads", workspaceId: "ws1", kind: "topup", topup: "unlock_pack" },
            refunds: { data: refunds },
          },
        },
      }) as unknown as Stripe.Event;
    await handleAdsStripeEvent(makeEv([{ id: "re_2", amount: 1000 }, { id: "re_1", amount: 1000 }], 2000));
    expect(state.refunds.some((r) => r.stripeRefundId === "re_2")).toBe(true);
    // Replay does not create another row or claw again
    const countAfter = state.refunds.length;
    await handleAdsStripeEvent(makeEv([{ id: "re_2", amount: 1000 }, { id: "re_1", amount: 1000 }], 2000));
    expect(state.refunds.length).toBe(countAfter);
  });

  it("issueAdsRefund forwards deterministic idempotencyKey and upserts on stripeRefundId", async () => {
    state.stripeRefundCreate.mockResolvedValue({ id: "re_det_1" });
    const r1 = await issueAdsRefund({
      workspaceId: "ws1", actorId: "u1", amountCents: 9700, credits: 0,
      viaStripe: true, chargeId: "ch_9", idempotencyKey: "self_refund:ws1:in_9",
    });
    const r2 = await issueAdsRefund({
      workspaceId: "ws1", actorId: "u1", amountCents: 9700, credits: 0,
      viaStripe: true, chargeId: "ch_9", idempotencyKey: "self_refund:ws1:in_9",
    });
    expect(state.stripeRefundCreate.mock.calls[0]![1]).toEqual({ idempotencyKey: "self_refund:ws1:in_9" });
    expect(r1.ok && r2.ok).toBe(true);
    if (r1.ok && r2.ok) expect(r1.refundId).toBe(r2.refundId);
    expect(state.refunds).toHaveLength(1);
  });

  it("rejects unauthenticated requests to /api/generate and /api/generate/status/[jobId]", async () => {
    expect((await generatePost(new NextRequest("https://x/api/generate", { method: "POST", body: "{}" }))).status).toBe(401);
    expect((await generateGet()).status).toBe(401);
    const ctx = { params: Promise.resolve({ jobId: "job_1" }) };
    expect((await genStatusGet(new NextRequest("https://x/api/generate/status/job_1"), ctx)).status).toBe(401);
    expect((await genStatusPost(new NextRequest("https://x/api/generate/status/job_1", { method: "POST" }), ctx)).status).toBe(401);
    expect((await genStatusDelete(new NextRequest("https://x/api/generate/status/job_1", { method: "DELETE" }), ctx)).status).toBe(401);
  });

  it("Mirage webhook fails closed without secret, rejects bad HMAC, accepts valid HMAC", async () => {
    vi.stubEnv("MIRAGE_WEBHOOK_SECRET", "");
    const body = JSON.stringify({ operationId: "op_1", state: "COMPLETED", url: "https://cdn.example.com/v.mp4" });
    expect((await mirageWebhookPost(new NextRequest("https://x/api/mirage/status", { method: "POST", body }))).status).toBe(503);

    vi.stubEnv("MIRAGE_WEBHOOK_SECRET", "whsec_test");
    expect((await mirageWebhookPost(new NextRequest("https://x/api/mirage/status", { method: "POST", body, headers: { "x-mirage-signature": "deadbeef" } }))).status).toBe(401);

    state.generatedVideo.findFirst.mockResolvedValue({ id: "v1", url: null, thumbnailUrl: null, duration: null, creditsUsed: null, errorMessage: null });
    state.generatedVideo.update.mockResolvedValue({});
    const sig = createHmac("sha256", "whsec_test").update(body).digest("hex");
    expect((await mirageWebhookPost(new NextRequest("https://x/api/mirage/status", { method: "POST", body, headers: { "x-mirage-signature": `sha256=${sig}` } }))).status).toBe(200);
    expect(state.generatedVideo.update).toHaveBeenCalledTimes(1);
  });

  it("facebook-capi fails closed when rateLimit rejects", async () => {
    state.rateLimit.mockRejectedValueOnce(new Error("db down"));
    const res = await capiPost(new NextRequest("https://x/api/facebook-capi", { method: "POST", body: JSON.stringify({ eventType: "Lead" }) }));
    expect(res.status).toBe(503);
  });
});
