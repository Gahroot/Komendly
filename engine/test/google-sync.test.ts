import { describe, expect, it, vi } from "vitest";
import { handleSyncGoogle, isDue, policyMail, scheduleGoogleSync } from "../src/jobs/sync-google";
import { refreshTokenFromSealed } from "../src/jobs/google-auth";
import { NON_AI_TYPES } from "../src/runner";

const now = new Date("2026-11-27T12:00:00Z");
const ago = (h: number) => new Date(now.getTime() - h * 3600_000);

describe("google sync", () => {
  it("syncs hourly while live/under review, daily when paused and decided", () => {
    expect(isDue({ serving: "paused", policy: "unknown", metricsAt: null }, now)).toBe(true);
    expect(isDue({ serving: "enabled", policy: "approved", metricsAt: ago(1.1) }, now)).toBe(true);
    expect(isDue({ serving: "paused", policy: "under_review", metricsAt: ago(0.5) }, now)).toBe(false);
    expect(isDue({ serving: "paused", policy: "approved", metricsAt: ago(5) }, now)).toBe(false);
    expect(isDue({ serving: "paused", policy: "approved", metricsAt: ago(25) }, now)).toBe(true);
  });
  it("pushes isDue into the DB query so 55 paused rows cannot starve an enabled row", async () => {
    let seenWhere: Record<string, unknown> | undefined;
    const enabled = { id: "live-1", workspaceId: "ws1", customerId: "123", campaignId: "1", campaignName: "Live", campaignResource: "customers/123/campaigns/1", serving: "enabled", policy: "approved", policyNotified: "approved", metricsAt: ago(2), createdAt: ago(48) };
    const db = {
      googlePublish: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => { seenWhere = where; return { id: enabled.id }; }),
        findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => { seenWhere = where; return [enabled]; }),
        update: vi.fn(async () => enabled),
      },
      adJob: { findFirst: vi.fn(async () => null), create: vi.fn(async () => ({ id: "j1" })) },
    };
    await scheduleGoogleSync(db as never, now);
    expect(db.googlePublish.findFirst).toHaveBeenCalledTimes(1);
    expect(seenWhere).toMatchObject({ status: "published", serving: { not: "removed" }, OR: expect.any(Array) });
    expect(db.adJob.create).toHaveBeenCalledTimes(1);

    const res = await handleSyncGoogle(
      { job: { id: "j1", payload: null, workspaceId: null, runId: null }, db, now: () => now, signal: new AbortController().signal } as never,
      { client: async () => ({ search: async () => [] }) as never, send: async () => {} },
    );
    expect(res).toEqual({ synced: 1, failed: 0 });
    expect(db.googlePublish.update).toHaveBeenCalledTimes(1);
    expect(seenWhere).toMatchObject({ status: "published", serving: { not: "removed" }, OR: expect.any(Array) });
  });
  it("policy email is plain and promises nothing", () => {
    const m = policyMail({ to: "a@b.c", policy: "disapproved", campaignName: "Komendly Search", issues: ["Your website link didn't load for Google's reviewers."], url: "https://ads.google.com/x" });
    expect(m.subject).toBe("Google didn't approve some of your ads");
    expect(m.text).toContain("didn't load");
    expect(m.text).not.toMatch(/results|leads|ROI|guarantee/i);
    expect(policyMail({ to: "a@b.c", policy: "approved", campaignName: "<x>", issues: [], url: "u" }).html).toContain("&#60;x&#62;");
  });
  it("job types are non-AI and the sealed token parses both shapes", () => {
    for (const t of ["publish_google", "activate_google", "sync_google"]) expect(NON_AI_TYPES).toContain(t);
    expect(refreshTokenFromSealed('{"refreshToken":"r1"}')).toBe("r1");
    expect(refreshTokenFromSealed("r2")).toBe("r2");
  });
});
