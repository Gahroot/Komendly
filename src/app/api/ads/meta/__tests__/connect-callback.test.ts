import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdsHttpError } from "@/lib/ads/workspace";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  getCurrentUser: vi.fn(),
  getOrCreateWorkspace: vi.fn(),
  requireMetaAccess: vi.fn(),
  partnerConnectTarget: vi.fn(),
  metaAppConfig: vi.fn(),
  metaPublishMode: vi.fn(),
  startMetaConnect: vi.fn(),
  finishMetaConnect: vi.fn(),
}));

vi.mock("@/lib/ads/workspace", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ads/workspace")>("@/lib/ads/workspace");
  return {
    ...actual,
    requireUser: mocks.requireUser,
    getOrCreateWorkspace: mocks.getOrCreateWorkspace,
  };
});
vi.mock("@/lib/auth", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/ads/meta/access", () => ({ requireMetaAccess: mocks.requireMetaAccess }));
vi.mock("@/lib/ads/meta/config", () => ({
  metaAppConfig: mocks.metaAppConfig,
  metaPublishMode: mocks.metaPublishMode,
}));
vi.mock("@/lib/ads/meta/oauth-flow", () => ({
  partnerConnectTarget: mocks.partnerConnectTarget,
  startMetaConnect: mocks.startMetaConnect,
  finishMetaConnect: mocks.finishMetaConnect,
}));

import { GET as connectGet } from "../connect/route";
import { GET as callbackGet } from "../callback/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ id: "u1", email: "owner@biz.com" });
  mocks.getCurrentUser.mockResolvedValue({ id: "u1", email: "owner@biz.com" });
  mocks.getOrCreateWorkspace.mockResolvedValue({ id: "ws1", ownerId: "u1", adsPlan: "autopilot", subscriptionStatus: "active" });
  mocks.requireMetaAccess.mockResolvedValue(undefined);
  mocks.metaAppConfig.mockReturnValue({ appId: "123", appSecret: "sec", redirectUri: "https://komendly.test/api/ads/meta/callback", graphVersion: "v25.0" });
  mocks.metaPublishMode.mockReturnValue("graph");
  mocks.startMetaConnect.mockResolvedValue("https://www.facebook.com/v25.0/dialog/oauth?state=st1");
  mocks.finishMetaConnect.mockResolvedValue({ workspaceId: "ws1" });
});

describe("/api/ads/meta/connect and /api/ads/meta/callback", () => {
  it("refuses a workspace member who is not the owner", async () => {
    mocks.getOrCreateWorkspace.mockResolvedValue({ id: "ws1", ownerId: "someone-else", adsPlan: "autopilot", subscriptionStatus: "active" });
    const res = await connectGet(new NextRequest("https://komendly.test/api/ads/meta/connect"));
    expect(res.status).toBe(403);
    expect(mocks.startMetaConnect).not.toHaveBeenCalled();
  });

  it("remembers safe ?next=/ads/team on connect and points callback's back link to /ads/team instead of /ads/app", async () => {
    const connectRes = await connectGet(new NextRequest("https://komendly.test/api/ads/meta/connect?next=%2Fads%2Fteam"));
    expect(connectRes.status).toBe(307);
    expect(connectRes.headers.get("location")).toContain("facebook.com");
    const cookieHeader = connectRes.headers.get("set-cookie");
    expect(cookieHeader).toBeTruthy();

    const cookiePair = cookieHeader!.split(";")[0]!;
    const cbReq = new NextRequest("https://komendly.test/api/ads/meta/callback?code=c1&state=st1", {
      headers: { cookie: cookiePair },
    });
    const cbRes = await callbackGet(cbReq);
    expect(cbRes.status).toBe(200);
    const html = await cbRes.text();
    expect(html).toContain('href="/ads/team"');
    expect(html).not.toContain('href="/ads/app"');
  });

  it("redirects straight back to ?next=/ads/team when connect started in redirect fallback mode", async () => {
    const connectRes = await connectGet(new NextRequest("https://komendly.test/api/ads/meta/connect?next=%2Fads%2Fteam&flow=redirect"));
    expect(connectRes.status).toBe(307);
    const cookiePair = connectRes.headers.get("set-cookie")!.split(";")[0]!;

    const cbRes = await callbackGet(new NextRequest("https://komendly.test/api/ads/meta/callback?code=c1&state=st1", {
      headers: { cookie: cookiePair },
    }));
    expect(cbRes.status).toBe(307);
    expect(cbRes.headers.get("location")).toBe("https://komendly.test/ads/team");
  });

  it("refuses off-site ?next targets on both connect and callback", async () => {
    const connectRes = await connectGet(new NextRequest("https://komendly.test/api/ads/meta/connect?next=%2F%2Fevil.com"));
    expect(connectRes.status).toBe(307);
    const cookiePair = connectRes.headers.get("set-cookie")!.split(";")[0]!;
    const cbRes = await callbackGet(new NextRequest("https://komendly.test/api/ads/meta/callback?code=c1&state=st1", {
      headers: { cookie: cookiePair },
    }));
    const html = await cbRes.text();
    expect(html).not.toContain("evil.com");
    expect(html).toContain('href="/ads/app"');
  });

  it("renders a clean HTML error page (not raw JSON) when opened in a browser popup and Meta is unconfigured", async () => {
    mocks.metaAppConfig.mockImplementation(() => {
      throw new AdsHttpError(503, "not_configured", "Meta connection is not set up on this server yet.");
    });
    const res = await connectGet(new NextRequest("https://komendly.test/api/ads/meta/connect?next=%2Fads%2Fteam", {
      headers: { accept: "text/html,application/xhtml+xml" },
    }));
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("Meta connection is not set up on this server yet.");
    expect(html).toContain('href="/ads/team"');
  });

  it("preserves JSON errors for non-HTML API callers", async () => {
    mocks.metaAppConfig.mockImplementation(() => {
      throw new AdsHttpError(503, "not_configured", "Meta connection is not set up on this server yet.");
    });
    const res = await connectGet(new NextRequest("https://komendly.test/api/ads/meta/connect", {
      headers: { accept: "application/json" },
    }));
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toMatchObject({ code: "not_configured" });
  });

  it("uses same-origin Referer as fallback when ?next= is omitted and clears the cookie on callback", async () => {
    const connectRes = await connectGet(new NextRequest("https://komendly.test/api/ads/meta/connect", {
      headers: { referer: "https://komendly.test/ads/running?tab=1" },
    }));
    expect(connectRes.status).toBe(307);
    const cookiePair = connectRes.headers.get("set-cookie")!.split(";")[0]!;

    const cbRes = await callbackGet(new NextRequest("https://komendly.test/api/ads/meta/callback?code=c1&state=st1", {
      headers: { cookie: cookiePair },
    }));
    const cleared = cbRes.headers.get("set-cookie") ?? "";
    expect(cleared).toContain("Max-Age=0");
    const html = await cbRes.text();
    expect(html).toContain('href="/ads/running?tab=1"');
  });

  it("renders a Sign in link carrying ?next=/ads/team when browser popup hits 401", async () => {
    mocks.requireUser.mockRejectedValueOnce(new AdsHttpError(401, "unauthorized", "Please sign in to continue."));
    const res = await connectGet(new NextRequest("https://komendly.test/api/ads/meta/connect?next=%2Fads%2Fteam", {
      headers: { accept: "text/html" },
    }));
    expect(res.status).toBe(401);
    const html = await res.text();
    expect(html).toContain('href="/ads/login?next=%2Fads%2Fteam"');
    expect(html).toContain("Sign in to Komendly");
  });
});
