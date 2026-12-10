import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdsWorkspace } from "@prisma/client";

const db = vi.hoisted(() => ({
  adsWorkspace: { findUnique: vi.fn(), create: vi.fn() }, adsWorkspaceMember: { findFirst: vi.fn() }, adsFeatureFlag: { findMany: vi.fn(), count: vi.fn() },
  metaConnection: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  marketingMandate: { findFirst: vi.fn(), findUnique: vi.fn() }, adJob: { findFirst: vi.fn() },
  metaOAuthState: { create: vi.fn(), deleteMany: vi.fn(), findFirst: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/growth/systems", () => ({ systemEnabled: vi.fn(async () => true) }));
vi.mock("../connection", () => ({ loadMetaToken: vi.fn(async () => ({ mode: "graph", accessToken: "user-token" })), OAUTH_STATE_TTL_MS: 600_000 }));
vi.mock("../config", () => ({ graphVersion: () => "v25.0", metaTokenKey: () => Buffer.alloc(32, 1), metaAppConfig: () => ({ appId: "100", redirectUri: "https://komendly.test/api/ads/meta/callback", loginConfigId: "normal-login", graphVersion: "v25.0" }) }));

import { metaAccess, metaActivateEnabled } from "../access";
import { createReviewWorkspace, finishReviewConsent, requireReviewTarget, reviewSubscription, saveReviewToken, startReviewConsent } from "../review-server";

const target = { ownerId: "owner", workspaceId: "review", pageId: "200", formId: "300" };
const pageOnly = { pageId: "200", adAccountId: null, viaPartner: false };
const graphToken = { mode: "graph" as const, accessToken: "user-token" };

beforeEach(() => {
  vi.clearAllMocks();
  for (const [k, v] of Object.entries({ META_LEAD_REVIEW_WORKSPACE_ID: "review", META_LEAD_REVIEW_OWNER_ID: "owner", META_LEAD_REVIEW_PAGE_ID: "200", META_LEAD_REVIEW_FORM_ID: "300", META_WEBHOOK_VERIFY_TOKEN: "configured", META_APP_SECRET: "configured", LIFECYCLE_EMAIL_SECRET: "configured", META_EXTRA_SCOPES: "ads_read" })) vi.stubEnv(k, v);
  db.adsWorkspace.findUnique.mockResolvedValue({ ownerId: "owner", suspendedAt: null });
  db.metaConnection.findUnique.mockResolvedValue(pageOnly);
  db.metaConnection.findFirst.mockResolvedValue(null);
  db.marketingMandate.findFirst.mockResolvedValue(null);
  db.marketingMandate.findUnique.mockResolvedValue(null);
  db.adJob.findFirst.mockResolvedValue(null);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function meta({ confirm = true, already = false, grantBoth = true } = {}) {
  let subscribed = already;
  const fetcher = vi.fn(async (url: string, options?: RequestInit) => {
    const u = new URL(url);
    if (u.pathname === "/v25.0/me/permissions") return Response.json({ data: [
      { permission: "leads_retrieval", status: "granted" },
      { permission: "pages_manage_metadata", status: grantBoth ? "granted" : "declined" },
    ] });
    if (u.pathname === "/v25.0/200") return Response.json({ access_token: "page-token" });
    if (u.pathname !== "/v25.0/200/subscribed_apps") throw new Error("Unexpected Meta endpoint");
    if (options?.method === "POST") {
      subscribed = confirm;
      return Response.json({ success: true });
    }
    return Response.json({ data: [{ id: "999", subscribed_fields: ["leadgen"] }, { id: "100", subscribed_fields: subscribed ? ["feed", "leadgen"] : ["feed"] }] });
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

describe("isolated Meta lead review", () => {
  it("rejects other owners and mismatched workspaces before reading data", async () => {
    await expect(requireReviewTarget("someone-else")).rejects.toMatchObject({ status: 404 });
    await expect(requireReviewTarget("owner", "real")).rejects.toMatchObject({ status: 404 });
    expect(db.adsWorkspace.findUnique).not.toHaveBeenCalled();
  });

  it("lets the existing sign-in create a second workspace without modifying its primary workspace", async () => {
    db.adsWorkspace.findUnique.mockResolvedValueOnce(null);
    db.adsWorkspaceMember.findFirst.mockResolvedValueOnce({ workspaceId: "primary" });
    await createReviewWorkspace("owner");
    expect(db.adsWorkspace.create).toHaveBeenCalledOnce();
    expect(db.adsWorkspace.create).toHaveBeenCalledWith({ data: expect.objectContaining({ id: "review", ownerId: "owner", studioFreeVideos: 0, members: { create: { userId: "owner", role: "owner" } } }) });
    await createReviewWorkspace("owner");
    expect(db.adsWorkspace.create).toHaveBeenCalledOnce();
  });

  it("doesn't create a workspace without a primary or for a different login", async () => {
    db.adsWorkspace.findUnique.mockResolvedValueOnce(null);
    db.adsWorkspaceMember.findFirst.mockResolvedValueOnce(null);
    await expect(createReviewWorkspace("owner")).rejects.toMatchObject({ code: "review_needs_primary" });
    await expect(createReviewWorkspace("stranger")).rejects.toMatchObject({ status: 404 });
    expect(db.adsWorkspace.create).not.toHaveBeenCalled();
  });

  it("keeps publishing and activation disabled regardless of flags or plan", async () => {
    expect(await metaAccess({ id: "review" } as AdsWorkspace)).toBe("disabled");
    expect(await metaActivateEnabled({ id: "review" })).toBe(false);
    expect(db.adsFeatureFlag.count).not.toHaveBeenCalled();
    expect(db.adsFeatureFlag.findMany).not.toHaveBeenCalled();
  });

  it("starts Page-only consent without importing ads scopes or the normal login configuration", async () => {
    const url = new URL(await startReviewConsent(await requireReviewTarget("owner")));
    expect(url.searchParams.get("scope")).toBe("pages_show_list,pages_read_engagement,leads_retrieval,pages_manage_metadata");
    expect(url.searchParams.has("config_id")).toBe(false);
    expect(url.searchParams.get("state")).toMatch(/^lead-review\./);
    expect(db.metaOAuthState.create).toHaveBeenCalledWith({ data: expect.objectContaining({ workspaceId: "review", userId: "owner", mode: "graph" }) });
  });

  it("refuses a replay before exchanging the code", async () => {
    db.metaOAuthState.findFirst.mockResolvedValue({ codeVerifier: "proof" });
    db.metaOAuthState.deleteMany.mockResolvedValue({ count: 0 });
    const fetcher = meta();
    await expect(finishReviewConsent({ state: "lead-review.fixture", code: "test-code", userId: "owner" })).rejects.toMatchObject({ code: "review_bad_state" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("stores an encrypted Page token without creating an ad-account link or a job", async () => {
    db.metaConnection.findUnique.mockResolvedValue(null);
    meta();
    await saveReviewToken(target, graphToken);
    const row = db.metaConnection.create.mock.calls[0]?.[0].data;
    expect(row).toMatchObject({ pageId: "200", workspaceId: "review" });
    expect(row).not.toHaveProperty("adAccountId");
    expect(row.encryptedToken).not.toContain(graphToken.accessToken);
  });

  it("does not save a connection when one of the two lead permissions was declined", async () => {
    meta({ grantBoth: false });
    await expect(saveReviewToken(target, graphToken)).rejects.toMatchObject({ code: "review_consent_missing" });
    expect(db.metaConnection.create).not.toHaveBeenCalled();
    expect(db.metaConnection.updateMany).not.toHaveBeenCalled();
  });

  it("does not subscribe a form that's assigned to a managed campaign", async () => {
    db.marketingMandate.findFirst.mockResolvedValue({ id: "other-mandate" });
    const fetcher = meta();
    await expect(reviewSubscription(target, "subscribe")).rejects.toMatchObject({ code: "review_not_isolated" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("subscribes only the test Page, preserves any existing fields, and verifies the correct app", async () => {
    const fetcher = meta();
    expect(await reviewSubscription(target, "subscribe")).toBe(true);
    expect(fetcher.mock.calls.map(([url, init]) => [new URL(url).pathname, init?.method ?? "GET"])).toEqual([
      ["/v25.0/200", "GET"], ["/v25.0/200/subscribed_apps", "GET"], ["/v25.0/200/subscribed_apps", "POST"], ["/v25.0/200/subscribed_apps", "GET"],
    ]);
    expect((fetcher.mock.calls[2]?.[1]?.body as URLSearchParams).get("subscribed_fields")).toBe("feed,leadgen");
  });

  it("does not POST on an existing subscription and never claims an unconfirmed one", async () => {
    const already = meta({ already: true });
    expect(await reviewSubscription(target, "subscribe")).toBe(true);
    expect(already.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
    meta({ confirm: false });
    await expect(reviewSubscription(target, "subscribe")).rejects.toMatchObject({ code: "review_meta_subscription" });
  });
});
