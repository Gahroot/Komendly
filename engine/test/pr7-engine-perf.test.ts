import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { imageMetrics } from "../src/productintel/image-metrics";
import { sweepReferralExpiry } from "../src/jobs/referral";

describe("PR7 engine performance and batching guards", () => {
  it("imageMetrics decodes once and returns exact dimensions, luma, margin, brand share, and 16-hex hash", async () => {
    const img = await sharp({
      create: { width: 200, height: 100, channels: 3, background: { r: 20, g: 100, b: 200 } },
    })
      .png()
      .toBuffer();
    const m = await imageMetrics(img, ["#1464c8"]);
    expect(m.width).toBe(200);
    expect(m.height).toBe(100);
    expect(m.brandColorShare).toBe(1);
    expect(m.lumaRange).toBe(0);
    expect(m.marginInk).toBe(0);
    expect(m.hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("expireReferralCredits groups multiple expiring grants per workspace into one transaction", async () => {
    const now = new Date("2026-12-25T00:00:00Z");
    let txCount = 0;
    let grantScans = 0;
    let movementScans = 0;
    const due = [
      { id: "g1", workspaceId: "ws1", delta: 10, createdAt: new Date("2026-09-01T00:00:00Z"), expiresAt: new Date("2026-12-01T00:00:00Z") },
      { id: "g2", workspaceId: "ws1", delta: 5, createdAt: new Date("2026-09-10T00:00:00Z"), expiresAt: new Date("2026-12-10T00:00:00Z") },
    ];
    let balance = 12;
    const db = {
      creditLedger: {
        findMany: async (q: { where?: { workspaceId?: string; reason?: string | { in: string[] }; expiresAt?: unknown; stripeRef?: unknown; id?: unknown } }) => {
          if (q.where?.expiresAt && q.where?.reason === "referral_reward" && !q.where?.workspaceId) return due.map(({ id }) => ({ id }));
          if (q.where?.stripeRef) return [];
          if (q.where?.id) return due;
          if (q.where?.reason === "referral_reward" && q.where?.workspaceId) {
            grantScans++;
            return due;
          }
          if (typeof q.where?.reason === "object") {
            movementScans++;
            return [{ delta: -3, createdAt: new Date("2026-10-01T00:00:00Z") }];
          }
          return [];
        },
        create: async (a: { data: { delta: number } }) => {
          balance += a.data.delta;
          return a.data;
        },
      },
      adsWorkspace: {
        update: async (a: { data: { creditBalance: number } }) => {
          balance = a.data.creditBalance;
          return a.data;
        },
      },
      $queryRaw: async () => [{ creditBalance: balance }],
      $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => {
        txCount++;
        return fn(db);
      },
    };
    const res = await sweepReferralExpiry(db as never, now);
    expect(txCount).toBe(1);
    expect(grantScans).toBe(1);
    expect(movementScans).toBe(1);
    expect(res).toHaveLength(2);
    expect(res.reduce((s, r) => s + r.expired, 0)).toBe(12);
  });
});
