import { describe, expect, it, vi } from "vitest";
import { ensureSeeds, jsonEqual, seedArms } from "../src/arms";
import { syncConversions } from "../src/conversions";
import { syncLeadAds } from "../src/hook";
import { reviewGiftsCycle } from "../src/review-gifts";
import { detectSiteSignals } from "../src/site-signals";
import { sendVoiceGifts } from "../src/voice";
import { fakeDb, scriptedProvider } from "./fakes";

const NOW = new Date("2026-12-25T05:00:00Z");

describe("PR6 kly batching, parallelism, and structural equality", () => {
  it("jsonEqual compares nested objects regardless of Postgres jsonb key ordering", () => {
    expect(jsonEqual({ a: 1, b: { x: 2, y: 3 } }, { b: { y: 3, x: 2 }, a: 1 })).toBe(true);
    expect(jsonEqual({ a: [1, { k: 1, m: 2 }] }, { a: [1, { m: 2, k: 1 }] })).toBe(true);
    expect(jsonEqual({ a: 1, b: 2 }, { a: 1, b: 3 })).toBe(false);
    expect(jsonEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(jsonEqual([1, 2], [2, 1])).toBe(false);
  });

  it("ensureSeeds skips klyArm.update when jsonb reorders keys on an unchanged seed", async () => {
    const first = seedArms()[0]!;
    const reversed = Object.fromEntries(Object.entries(first.content).reverse());
    const f = fakeDb({
      klyArm: {
        findMany: () => seedArms().map((a, i) => ({
          id: `arm-${i}`,
          dimension: a.dimension,
          key: a.key,
          status: "active",
          retiredAt: null,
          content: i === 0 ? reversed : a.content,
          origin: "seed",
          createdAt: NOW,
        })),
      },
      adsFeatureFlag: { findUnique: () => ({ enabled: false }) },
    });
    await ensureSeeds(f.db);
    expect(f.of("klyArm", "update")).toHaveLength(0);
  });

  it("syncLeadAds batches adsGift, ad, and adAsset lookups and writes klyDaily once", async () => {
    const leads = [
      { id: "L1", status: "found", giftId: "G1", giftToken: "t1", giftAttempts: 1, adId: null, businessName: "One", niche: "roofers", city: "Denver", website: "https://one.test" },
      { id: "L2", status: "found", giftId: "G2", giftToken: "t2", giftAttempts: 1, adId: null, businessName: "Two", niche: "plumbers", city: "Austin", website: "https://two.test" },
    ];
    const ok = { score: 8, brandCorrect: true, textLegible: true, typos: false, brokenLayout: false, inventedClaims: false, wrongIndustry: false, notes: "clean" };
    const f = fakeDb({
      outboundLead: { findMany: () => leads },
      adsGift: {
        findMany: () => [
          { id: "G1", status: "ready", runId: "R1", createdAt: NOW, costMicros: 100n },
          { id: "G2", status: "ready", runId: "R2", createdAt: NOW, costMicros: 200n },
        ],
      },
      ad: {
        findMany: () => [
          { id: "A1", runId: "R1" },
          { id: "A2", runId: "R2" },
        ],
      },
      adAsset: {
        findMany: () => [
          { adId: "A1", id: "AS1", ratio: "1:1" },
          { adId: "A2", id: "AS2", ratio: "1:1" },
        ],
      },
    });
    const res = await syncLeadAds({
      db: f.db,
      provider: scriptedProvider([ok, ok]),
      base: "https://app.test",
      minQualityScore: 7,
      followUpDays: 4,
      fetchImage: async () => ({ mediaType: "image/png", base64: "AA" }),
      now: () => NOW,
    });
    expect(res.made).toBe(2);
    expect(f.of("adsGift", "findMany")).toHaveLength(1);
    expect(f.of("adsGift", "findUnique")).toHaveLength(0);
    expect(f.of("ad", "findMany")).toHaveLength(1);
    expect(f.of("ad", "findFirst")).toHaveLength(0);
    expect(f.of("adAsset", "findMany")).toHaveLength(1);
    expect(f.of("klyDaily", "upsert")).toHaveLength(1);
    expect(f.of("klyDaily", "upsert")[0]).toMatchObject({ update: { giftsMade: { increment: 2 }, costMicros: { increment: 300n } } });
  });

  it("syncConversions aggregates daily revenueCents into one klyDaily upsert", async () => {
    const f = fakeDb({
      outboundLead: {
        findMany: (a) => ((a as { where: { workspaceId: unknown } }).where.workspaceId === null
          ? []
          : [
              { id: "L1", workspaceId: "W1", status: "signed_up", signedUpAt: NOW, paidAt: null, revenueCents: 0 },
              { id: "L2", workspaceId: "W2", status: "signed_up", signedUpAt: NOW, paidAt: null, revenueCents: 0 },
            ]),
      },
      adsEvent: {
        findMany: () => [
          { workspaceId: "W1", name: "paid_converted", props: { amountCents: 1000 }, createdAt: NOW },
          { workspaceId: "W2", name: "paid_converted", props: { amountCents: 2500 }, createdAt: NOW },
        ],
      },
      adsWorkspace: {
        findMany: () => [
          { id: "W1", adsPlan: "starter", subscriptionStatus: "active", suspendedAt: null },
          { id: "W2", adsPlan: "starter", subscriptionStatus: "active", suspendedAt: null },
        ],
      },
    });
    expect(await syncConversions(f.db, NOW)).toBe(2);
    expect(f.of("klyDaily", "upsert")).toHaveLength(1);
    expect(f.of("klyDaily", "upsert")[0]).toMatchObject({ update: { revenueCents: { increment: 3500 } } });
  });

  it("detectSiteSignals fetches rdap, products.json, home, and sitemap concurrently after robots.txt", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/robots.txt")) return { status: 200, text: "User-agent: *\nAllow: /" };
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight--;
      return { status: 404, text: "" };
    });
    await detectSiteSignals("acme.test", fetchMock, NOW);
    expect(maxInFlight).toBeGreaterThanOrEqual(4);
  });

  it("reviewGiftsCycle batches reviewScan='none' updates and ready quote gift updates", async () => {
    const f = fakeDb({
      adsFeatureFlag: { findUnique: () => ({ enabled: true }) },
      outboundLead: {
        findMany: () => [
          { id: "L1", website: "https://one.test", domain: "one.test", businessName: "One" },
          { id: "L2", website: "https://two.test", domain: "two.test", businessName: "Two" },
        ],
      },
      klyReviewGift: {
        count: () => 3,
        findMany: (a) => ((a as { where: { status: string } }).where.status === "generating"
          ? [
              { id: "RG1", leadId: "L3", kind: "quote", jobId: "J1", videoKey: "v1.mp4", startedAt: NOW },
              { id: "RG2", leadId: "L4", kind: "quote", jobId: "J2", videoKey: "v2.mp4", startedAt: NOW },
            ]
          : []),
      },
      adJob: { findMany: () => [{ id: "J1", status: "succeeded", lastError: null }, { id: "J2", status: "succeeded", lastError: null }] },
    });
    const res = await reviewGiftsCycle({
      db: f.db,
      env: {},
      now: NOW,
      sendingLive: true,
      stop: null,
      minScore: 55,
      fetchPage: async (url) => ({ url, html: "<html><body>No reviews here</body></html>" }),
    }, 0);
    expect(res).toMatchObject({ scanned: 2, found: 0, ready: 2 });
    expect(f.of("outboundLead", "updateMany").some((a) => ((a as { where: { id?: { in?: string[] } } }).where.id?.in?.length ?? 0) === 2)).toBe(true);
    expect(f.of("klyReviewGift", "updateMany")).toHaveLength(1);
    expect(f.of("klyReviewGift", "update")).toHaveLength(0);
  });

  it("sendVoiceGifts prefetches prior replies, gift events, and mailboxes in batch", async () => {
    const f = fakeDb({
      outboundLead: {
        findMany: () => [
          { id: "L1", domain: "one.test", email: "a@one.test", emailCheck: "valid", businessName: "One", adId: "A1", voiceDeliveredAt: null, voiceDelivery: "email", mailboxId: "M1", claimToken: "c1", unsubToken: "u1", armIds: [] },
          { id: "L2", domain: "two.test", email: "b@two.test", emailCheck: "valid", businessName: "Two", adId: "A2", voiceDeliveredAt: null, voiceDelivery: "email", mailboxId: "M1", claimToken: "c2", unsubToken: "u2", armIds: [] },
        ],
      },
      outboundSend: {
        findMany: () => [{ leadId: "L1" }],
        create: () => ({ id: "S2" }),
      },
      outboundVoiceEvent: { findMany: () => [] },
      outboundMailbox: { findMany: () => [{ id: "M1", address: "hi@sender.test" }] },
    });
    const sent = await sendVoiceGifts(
      {
        db: f.db,
        settings: { voiceCursor: 0, minLeadScore: 55, targetCountries: ["US"] } as never,
        killSwitch: null,
        sendingLive: true,
        env: {},
        transport: () => async () => undefined,
      },
      { base: "https://app.test", postalAddress: "1 Main St", mailboxes: [{ name: "Ozzy", address: "hi@sender.test", user: "hi", appPassword: "pw", smtpHost: "h", smtpPort: 587, imapHost: "i", imapPort: 993, provider: "smtp" }] } as never,
      NOW,
    );
    expect(sent).toBe(1);
    expect(f.of("outboundSend", "findMany")).toHaveLength(1);
    expect(f.of("outboundSend", "count")).toHaveLength(0);
    expect(f.of("outboundVoiceEvent", "findMany")).toHaveLength(1);
    expect(f.of("outboundVoiceEvent", "findFirst")).toHaveLength(0);
    expect(f.of("outboundMailbox", "findUnique")).toHaveLength(0);
  });
});
