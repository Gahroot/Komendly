// No DB: pause semantics (an assistant may pause, never resume) and the call-time plan check.
import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ mandate: null as { status: string } | null, service: { status: "active" } as { status: string } | "missing", changeTeam: vi.fn(), setPaused: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    marketingMandate: { findUnique: vi.fn(async () => st.mandate) },
    growthService: { findUnique: vi.fn(async () => { if (st.service === "missing") throw Object.assign(new Error("no table"), { code: "P2021" }); return st.service; }) },
  },
}));
vi.mock("@/lib/ads/team/server", () => ({ changeTeam: st.changeTeam, loadTeamStatus: vi.fn(), requireTeamAccess: vi.fn() }));
vi.mock("@/lib/owner-growth/server", () => ({ loadGrowthView: vi.fn(), setPaused: st.setPaused }));
vi.mock("@/lib/ads/autopilot-server", () => ({ loadAutopilot: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(), getCookieUser: vi.fn() }));

import type { AdsWorkspace, User } from "@prisma/client";
import { AdsHttpError } from "@/lib/ads/workspace";
import { blockerFor } from "../blockers";
import { pauseGrowth, requireEntitlement } from "../workspace-server";

const access = (plan: Partial<AdsWorkspace> = {}) => ({ user: { id: "u1" } as User, workspace: { id: "ws1", adsPlan: "autopilot", subscriptionStatus: "active", suspendedAt: null, ...plan } as AdsWorkspace, role: "owner" });

beforeEach(() => {
  st.mandate = { status: "active" };
  st.service = { status: "active" };
  st.changeTeam.mockReset();
  st.setPaused.mockReset();
});

describe("pauseGrowth", () => {
  it("pauses a running campaign and the replies, only ever with pause actions", async () => {
    const r = await pauseGrowth(access(), "all", "https://x");
    expect(r).toEqual({ adsPaused: true, inquiryRepliesPaused: true, changed: ["ads", "inquiry_replies"] });
    expect(st.changeTeam).toHaveBeenCalledWith(expect.anything(), { action: "pause" });
    expect(st.setPaused).toHaveBeenCalledWith(expect.anything(), true, "https://x");
    for (const c of [...st.changeTeam.mock.calls, ...st.setPaused.mock.calls]) expect(JSON.stringify(c)).not.toMatch(/resume|update|"agreed"/);
  });
  it("is idempotent: already paused changes nothing", async () => {
    st.mandate = { status: "paused" };
    st.service = { status: "paused" };
    const r = await pauseGrowth(access(), "all", "https://x");
    expect(r.changed).toEqual([]);
    expect(st.changeTeam).not.toHaveBeenCalled();
    expect(st.setPaused).not.toHaveBeenCalled();
  });
  it("scope ads leaves replies alone", async () => {
    await pauseGrowth(access(), "ads", "https://x");
    expect(st.changeTeam).toHaveBeenCalledTimes(1);
    expect(st.setPaused).not.toHaveBeenCalled();
  });
  it("a database without the inquiry-reply tables still pauses the ads", async () => {
    st.service = "missing";
    const r = await pauseGrowth(access(), "all", "https://x");
    expect(r.changed).toEqual(["ads"]);
  });
  it("pausing a running campaign is never plan-gated; a workspace with nothing running and no plan gets the plan blocker", async () => {
    await expect(pauseGrowth(access({ adsPlan: "trial", subscriptionStatus: "canceled" }), "ads", "https://x")).resolves.toBeTruthy();
    st.mandate = null;
    await expect(pauseGrowth(access({ adsPlan: "trial", subscriptionStatus: "canceled" }), "ads", "https://x")).rejects.toMatchObject({ code: "needs_plan", status: 402 });
  });
});

describe("plan check at call time", () => {
  it("team features need autopilot/agency; read tools need any paid plan; trial gets nothing", () => {
    expect(requireEntitlement(access(), "team")).toBe("team");
    expect(requireEntitlement(access({ adsPlan: "ad_department" }), "paid")).toBe("paid");
    expect(() => requireEntitlement(access({ adsPlan: "ad_department" }), "team")).toThrow(AdsHttpError);
    expect(() => requireEntitlement(access({ adsPlan: "trial" }), "paid")).toThrow(/paid plan/);
    expect(() => requireEntitlement(access({ suspendedAt: new Date() }), "paid")).toThrow(AdsHttpError);
  });
  it("maps to a structured plan blocker with a pricing URL", () => {
    const e = (() => { try { requireEntitlement(access({ adsPlan: "trial" }), "paid"); } catch (x) { return x as AdsHttpError; } })()!;
    expect(blockerFor(e.code, e.message)).toMatchObject({ blocker_type: "plan", code: "needs_plan", self_service_url: expect.stringContaining("/pricing") });
  });
});
