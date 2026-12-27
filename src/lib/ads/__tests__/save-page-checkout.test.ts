// Paying from the no-sign-in save page: the $97 first month (or its free week) only, only for a first-time buyer, and back to the same page.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ adsEvent: { findFirst: vi.fn() } }));
const ws = vi.hoisted(() => ({ home: {} as Record<string, unknown>, paid: false, shopify: false }));
const checkout = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { ...db, adRun: { findUnique: async () => ({ userId: "u1", workspace: { id: "w1" } }) }, user: { findUnique: async () => ({ id: "u1" }) } } }));
vi.mock("@/lib/ads/client-workspaces", () => ({ withHome: async () => ws.home }));
vi.mock("@/lib/ads/billing-gates", () => ({ isPaidWorkspace: () => ws.paid }));
vi.mock("@/lib/shopify/billing-mode", () => ({ refuseIfShopifyBilled: async () => (ws.shopify ? new Response() : null) }));
vi.mock("@/lib/ads/ads-checkout", () => ({ adsCheckout: checkout }));
vi.mock("@/lib/ads/workspace", async () => {
  class AdsHttpError extends Error { constructor(public status: number, public code: string, m: string) { super(m); } }
  return { AdsHttpError, getHomeWorkspace: async () => ws.home, adsErrorResponse: (e: { status?: number }) => new Response(null, { status: e.status ?? 500 }) };
});

import { POST } from "@/app/api/ads/save/checkout/route";
import { BOT_PROTECTED } from "@/lib/bot-check/paths";
import { saveLinkPath } from "../save-link-server";

const post = (body: unknown) => POST(new NextRequest("http://x/api/ads/save/checkout", { method: "POST", body: JSON.stringify(body) }));
const token = () => saveLinkPath("r1")!.split("/").pop()!;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.LIFECYCLE_EMAIL_SECRET = "test-secret";
  Object.assign(ws, { home: { id: "w1", stripeSubscriptionId: null, suspendedAt: null }, paid: false, shopify: false });
  db.adsEvent.findFirst.mockResolvedValue(null);
  checkout.mockResolvedValue(new Response("{}"));
});

describe("save page checkout", () => {
  it("sells only the first-month offer, whatever the page sends", async () => {
    const t = token();
    expect((await post({ token: t, kind: "topup", key: "anything" })).status).toBe(200);
    expect(checkout.mock.calls[0]!.slice(1)).toEqual([
      expect.objectContaining({ id: "u1" }),
      { kind: "offer", key: "launch_department", placement: "save_page" },
      t,
      { shopifyChecked: true, homeWorkspace: expect.objectContaining({ id: "w1" }) },
    ]);
    await post({ token: t, weekTrial: true });
    expect(checkout.mock.calls[1]![2]).toMatchObject({ weekTrial: true });
  });
  it("refuses a bad link", async () => {
    expect((await post({ token: "nope" })).status).toBe(404);
    expect(checkout).not.toHaveBeenCalled();
  });
  it("someone who paid before signs in first: a forwarded link never reaches a saved card", async () => {
    db.adsEvent.findFirst.mockResolvedValue({ id: "e1" });
    expect((await post({ token: token() })).status).toBe(409);
    db.adsEvent.findFirst.mockResolvedValue(null);
    ws.shopify = true;
    expect((await post({ token: token() })).status).toBe(409);
    ws.shopify = false;
    ws.home = { ...ws.home, stripeSubscriptionId: "sub_1" };
    expect((await post({ token: token() })).status).toBe(409);
    expect(checkout).not.toHaveBeenCalled();
  });
  it("is on the bot check's list (an unlisted route sees every person as a bot)", () => {
    expect(BOT_PROTECTED.map((p) => p.path)).toContain("/api/ads/save/checkout");
  });
});
