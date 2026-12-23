import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ asset: vi.fn(), run: vi.fn(), user: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { adAsset: { findUnique: db.asset }, adRun: { findUnique: db.run }, user: { findUnique: db.user } } }));
vi.mock("../client-workspaces", () => ({ withHome: async (_: unknown, w: unknown) => w, overlayHome: (w: unknown) => w, ACTIVE_WORKSPACE_COOKIE: "x" }));

import { browserName, downloadTarget, inAppBrowser, openOutsideHref } from "../in-app-browser";
import { saveLinkAccess, saveLinkPath, saveLinkRunId } from "../save-link-server";
import { signEmailToken } from "../lifecycle/tokens";

const FB_ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/591.0.0.12.56;IABMV/1;]";
const IG_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 401.0";

describe("in-app browser", () => {
  it("spots Facebook and Instagram, and leaves normal browsers alone", () => {
    expect(inAppBrowser(FB_ANDROID)).toBe("android");
    expect(inAppBrowser(IG_IPHONE)).toBe("ios");
    expect(inAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 Version/19.1 Mobile/15E148 Safari/604.1")).toBeNull();
    expect(inAppBrowser("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/159.0.0.0 Mobile Safari/537.36")).toBeNull();
  });
  it("opens Chrome with a plain-page fallback, or Safari", () => {
    const url = "https://www.komendly.com/ads/save/a.b";
    expect(openOutsideHref(url, "android")).toBe(`intent://www.komendly.com/ads/save/a.b#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`);
    expect(openOutsideHref(url, "ios")).toBe(`x-safari-${url}`);
    expect(openOutsideHref(url, "other")).toBe(url);
    expect(browserName("ios")).toBe("Safari");
  });
  it("only takes over download links", () => {
    expect(downloadTarget("/api/ads/assets/a1/download")).toEqual({ assetId: "a1" });
    expect(downloadTarget("/api/ads/runs/r1/download")).toBe("pack");
    expect(downloadTarget("/api/ads/assets/a1/preview")).toBeNull();
    expect(downloadTarget("/ads/billing")).toBeNull();
  });
});

describe("save link", () => {
  beforeEach(() => {
    vi.stubEnv("LIFECYCLE_EMAIL_SECRET", "test-secret");
    db.run.mockResolvedValue({ userId: "u1", workspace: { id: "w1", suspendedAt: null } });
    db.user.mockResolvedValue({ id: "u1" });
    db.asset.mockResolvedValue({ ad: { runId: "r1" } });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
  const token = (runId = "r1", now = new Date()) => saveLinkPath(runId, now)!.replace("/ads/save/", "");

  it("works for its own pack for 7 days, then stops", () => {
    const t = token();
    expect(saveLinkRunId(t)).toBe("r1");
    expect(saveLinkRunId(t, new Date(Date.now() + 8 * 86_400_000))).toBeNull();
    expect(saveLinkRunId(`${t}x`)).toBeNull();
  });
  it("another kind of signed token is not a save link", () => {
    expect(saveLinkRunId(signEmailToken({ p: "unsub", u: "u1" }, "test-secret"))).toBeNull();
  });
  it("refuses a file from someone else's pack", async () => {
    await expect(saveLinkAccess(token(), "a1")).resolves.toMatchObject({ runId: "r1", workspace: { id: "w1" } });
    db.asset.mockResolvedValue({ ad: { runId: "r2" } });
    await expect(saveLinkAccess(token(), "a2")).rejects.toMatchObject({ status: 404 });
  });
  it("refuses suspended workspaces, and makes no link without a secret", async () => {
    db.run.mockResolvedValue({ userId: "u1", workspace: { id: "w1", suspendedAt: new Date() } });
    await expect(saveLinkAccess(token())).rejects.toMatchObject({ status: 404 });
    vi.stubEnv("LIFECYCLE_EMAIL_SECRET", "");
    expect(saveLinkPath("r1")).toBeNull();
    expect(saveLinkRunId("a.b")).toBeNull();
  });
});
