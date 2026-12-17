import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdsWorkspace, User } from "@prisma/client";

const ensureReferralCode = vi.fn(async () => "sarah-k3x9");
vi.mock("../referrals", () => ({ ensureReferralCode, isWebmailDomain: () => true }));
vi.mock("../events", () => ({ trackAdsEvent: vi.fn(async () => undefined) }));
vi.mock("../jobs", () => ({ enqueueJob: vi.fn(async () => undefined) }));
vi.mock("../abuse", async (orig) => ({
  ...(await orig<typeof import("../abuse")>()),
  rateLimit: vi.fn(async () => true),
  assertSafeTargetUrl: vi.fn(async (u: string) => new URL(u)),
}));
const tx = {
  adRun: { create: vi.fn(async () => ({ id: "run1" })) },
  adsGift: { create: vi.fn(async () => ({ id: "g1", token: "tok", runId: "run1" })) },
};
vi.mock("@/lib/prisma", () => ({
  prisma: {
    adsPartner: { findUnique: vi.fn(async () => null) },
    adsGift: { count: vi.fn(async () => 0), groupBy: vi.fn(async () => []) },
    brandProfile: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  },
}));

const { createGift } = await import("../gifts");
const user = { id: "u1", name: "Sarah", email: "sarah@gmail.com", isAdmin: false, emailVerifiedAt: new Date() } as unknown as User;
const workspace = { id: "w1", suspendedAt: null, adsPlan: "free" } as unknown as AdsWorkspace;
const input = { url: "https://joesbakery.com", senderName: "Sarah" } as Parameters<typeof createGift>[0];

describe("createGift referral code", () => {
  beforeEach(() => {
    process.env.ADS_HASH_SALT ??= "test-salt";
    ensureReferralCode.mockClear();
  });
  it("makes sure the sender has a referral code, so the gift CTA goes through /r/<code>", async () => {
    await expect(createGift(input, { user, workspace })).resolves.toEqual({ id: "g1", token: "tok" });
    expect(ensureReferralCode).toHaveBeenCalledWith(workspace, user);
  });
  it("still creates the gift when the code can't be made", async () => {
    ensureReferralCode.mockRejectedValueOnce(new Error("db"));
    await expect(createGift(input, { user, workspace })).resolves.toEqual({ id: "g1", token: "tok" });
  });
});
