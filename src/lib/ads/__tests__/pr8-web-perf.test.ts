import { describe, expect, it, vi, beforeEach } from "vitest";
import { watchHuman, type HumanWatchEnv } from "@/lib/growth/human-signal";

describe("PR B web performance, query dedup & timer hygiene", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("watchHuman skips setInterval when dwellMs is Infinity (input-only watch)", () => {
    const listeners = new Map<string, (e: { isTrusted?: boolean }) => void>();
    const setIntervalSpy = vi.fn(() => 42);
    const clearIntervalSpy = vi.fn();
    const env: HumanWatchEnv = {
      win: {
        addEventListener: (t, fn) => listeners.set(t, fn),
        removeEventListener: (t) => listeners.delete(t),
      },
      doc: { visibilityState: "visible", hasFocus: () => true },
      setInterval: setIntervalSpy,
      clearInterval: clearIntervalSpy,
      now: () => 0,
    };
    const onHuman = vi.fn();
    const stop = watchHuman(env, onHuman, Infinity);
    expect(setIntervalSpy).not.toHaveBeenCalled();
    listeners.get("scroll")?.({ isTrusted: true });
    expect(onHuman).toHaveBeenCalledWith("input");
    expect(clearIntervalSpy).not.toHaveBeenCalled();
    stop();
  });

  it("getLaunchOfferState executes readyAt, extension, and giveaway lookups in parallel", async () => {
    const started: string[] = [];
    let releaseReady!: () => void;
    let releaseExt!: () => void;
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        adRun: {
          findMany: vi.fn(
            () =>
              new Promise((resolve) => {
                started.push("adRun");
                releaseReady = () => resolve([]);
              }),
          ),
        },
        adsEvent: {
          findFirst: vi.fn(
            () =>
              new Promise((resolve) => {
                started.push("adsEvent");
                releaseExt = () => resolve(null);
              }),
          ),
        },
      },
    }));
    const { getLaunchOfferState } = await import("@/lib/ads/launch-offer");
    const p = getLaunchOfferState("ws_1", new Date("2026-12-26T00:00:00Z"));
    await Promise.resolve();
    expect(started).toContain("adRun");
    expect(started).toContain("adsEvent");
    releaseReady();
    releaseExt();
    const res = await p;
    expect(res.open).toBe(false);
  });

  it("getWeekTrialState honors offerOpen option without re-querying getLaunchOfferState", async () => {
    const getOffer = vi.fn(async () => ({ open: true, expiresAt: new Date("2026-12-29T00:00:00Z") }));
    vi.doMock("@/lib/ads/launch-offer", () => ({ getLaunchOfferState: getOffer }));
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        adsFeatureFlag: { findUnique: vi.fn(async () => null) },
        adsEvent: {
          findFirst: vi.fn(async () => null),
          count: vi.fn(async () => 0),
        },
      },
    }));
    const { getWeekTrialState } = await import("@/lib/ads/week-trial-server");
    const out = await getWeekTrialState({ id: "ws_1", stripeSubscriptionId: null }, new Date(), { offerOpen: true });
    expect(out).toEqual({ open: true, declined: false });
    expect(getOffer).not.toHaveBeenCalled();
  });

  it("sendWeekTrialReminders batches week_trial_reminded lookup into one findMany", async () => {
    const findFirst = vi.fn();
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([
        { workspaceId: "w1", userId: "u1", props: { subscriptionId: "sub_1" } },
        { workspaceId: "w2", userId: "u2", props: { subscriptionId: "sub_2" } },
      ])
      .mockResolvedValueOnce([{ workspaceId: "w1" }]);
    const retrieve = vi.fn(async () => ({ status: "trialing", trial_end: 2_000_000_000, cancel_at_period_end: false, cancel_at: null }));
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        adsEvent: { findMany, findFirst },
        user: { findUnique: vi.fn(async () => ({ email: "a@b.com", name: "Pat" })) },
      },
    }));
    vi.doMock("@/lib/ads/mailer", () => ({ appBaseUrl: () => "https://www.komendly.com", sendAdsMail: vi.fn(async () => undefined) }));
    vi.doMock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn(async () => undefined) }));
    const { sendWeekTrialReminders } = await import("@/lib/ads/week-trial-server");
    const out = await sendWeekTrialReminders(new Date("2026-12-26T00:00:00Z"), { subscriptions: { retrieve } } as never);
    expect(out).toEqual({ sent: 1, failed: 0 });
    expect(findFirst).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(retrieve).toHaveBeenCalledWith("sub_2");
  });

  it("workspacesWithPublishedAds uses SELECT DISTINCT SQL instead of 5000-row scan", async () => {
    const queryRaw = vi.fn(async () => [{ workspaceId: "w1" }, { workspaceId: "w2" }]);
    const findMany = vi.fn();
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        $queryRaw: queryRaw,
        metaPublish: { findMany },
      },
    }));
    const { workspacesWithPublishedAds } = await import("@/lib/ads/running/approvals-server");
    const out = await workspacesWithPublishedAds();
    expect(out).toEqual(["w1", "w2"]);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("loadProofStats scans decisions only once", async () => {
    const findMany = vi.fn(async (_args?: { where?: { name?: string } }) => []);
    vi.doMock("@/lib/prisma", () => ({
      prisma: { adsEvent: { findMany } },
    }));
    const { loadProofStats } = await import("@/lib/ads/proof-loop-server");
    await loadProofStats(new Date("2026-12-01T00:00:00Z"), new Date("2026-12-26T00:00:00Z"));
    const decisionQueries = findMany.mock.calls.filter((c) => c[0]?.where?.name === "proof_decision");
    expect(decisionQueries).toHaveLength(1);
  });
});
