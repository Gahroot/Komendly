import { describe, expect, it } from "vitest";
import { sendLifecycleEmail, skipEarlyFresh, type LifecycleDeps } from "../src/lifecycle/send";
import type { OutMail } from "../src/lifecycle/mail";
import type { LifecycleCandidate } from "../../src/lib/ads/lifecycle/select";
import { verifyEmailToken } from "../../src/lib/ads/lifecycle/tokens";

const cand: LifecycleCandidate = {
  userId: "u1", email: "jane@yahoo.com", name: "Jane Roe", workspaceId: "w1", adsSignup: true, signedUpAt: new Date("2026-11-19T00:00:00Z"),
  emailVerifiedAt: new Date("2026-11-19T00:10:00Z"), paid: false, unsubscribed: false, trialRunId: "r1", trialCompletedAt: new Date("2026-11-20T01:00:00Z"), readyAdCount: 10, downloaded: true, startedRun: true, sent: [],
};

function deps(now: string) {
  const mails: OutMail[] = [];
  const db = {
    adRun: { findUnique: async () => ({ isTrial: true, workspaceId: "w1", extraction: {}, brandProfile: { name: "Bloom Bakery", mainOffer: null, audience: null, pains: [] } }) },
    ad: { findMany: async () => [] },
    adAsset: { findFirst: async () => null },
    adsReferral: { findUnique: async () => null },
    adsWorkspace: { count: async () => 0, findUnique: async () => null },
    adsEvent: { create: async () => ({ id: "e1" }), delete: async () => ({}) },
  };
  const d = { db, provider: null, send: async (m: OutMail) => void mails.push(m), env: { LIFECYCLE_EMAIL_SECRET: "s", LIFECYCLE_APP_URL: "https://www.komendly.com" }, now: () => new Date(now) } as unknown as LifecycleDeps;
  return { d, mails };
}

describe("early fresh ad email (fresh_m1)", () => {
  const nurture = { state: "ready" as const, runId: "n1", adId: "a1", headline: "Bread worth waking up for" };

  it("sends the new ad's page, the $9 as the only ask, the real deadline, and a signed one-tap 'why not' link", async () => {
    const { d, mails } = deps("2026-12-02T18:00:00Z");
    expect((await sendLifecycleEmail(d, cand, "fresh_m1", { dryRun: false, nurture })).status).toBe("sent");
    const t = mails[0]!.text;
    expect(mails[0]!.subject).toContain("Bloom Bakery");
    expect(t).toContain("https://www.komendly.com/ads/runs/n1");
    expect(t).toContain("$9");
    expect(t).toContain("11:59 pm PT (Friday, Dec 4)");
    expect(t).not.toMatch(/\/month|Starter|\$29|\$97|\$197|\$297|launch offer/i);
    const link = t.match(/https:\/\/www\.komendly\.com\/api\/ads\/email-reason\?t=([^\s]+)/);
    expect(link).not.toBeNull();
    expect(verifyEmailToken(decodeURIComponent(link![1]!), "s")).toEqual({ p: "reason", u: "u1" });
    expect(t).toContain("Unsubscribe");
  });

  it("the new ad leads the email (the copy says it is above the text)", async () => {
    const { d, mails } = deps("2026-12-02T18:00:00Z");
    (d.db.adAsset as { findFirst: unknown }).findFirst = async () => ({ id: "p1", expiresAt: null });
    await sendLifecycleEmail(d, cand, "fresh_m1", { dryRun: false, nurture });
    const html = mails[0]!.html;
    expect(html.indexOf("/api/ads/email-img/")).toBeGreaterThan(-1);
    expect(html.indexOf("/api/ads/email-img/")).toBeLessThan(html.indexOf("<h1"));
  });

  it("after Cyber Week no deadline line", async () => {
    const { d, mails } = deps("2026-12-08T18:00:00Z");
    await sendLifecycleEmail(d, cand, "fresh_m1", { dryRun: false, nurture });
    expect(mails[0]!.text).toContain("$9");
    expect(mails[0]!.text).not.toMatch(/Cyber|11:59/);
  });

  it("the other monthly fresh emails keep their old shape (no reason link)", async () => {
    const { d, mails } = deps("2026-12-08T18:00:00Z");
    await sendLifecycleEmail(d, cand, "fresh_m2", { dryRun: false, nurture });
    expect(mails[0]!.text).not.toContain("email-reason");
  });

  it("skips when the ad could not be made; waits while it is being made; the later ones still send without an ad", () => {
    expect(skipEarlyFresh("fresh_m1", { state: "failed" })).toBe(true);
    expect(skipEarlyFresh("fresh_m1", { state: "ready" })).toBe(false);
    expect(skipEarlyFresh("fresh_m1", { state: "pending" })).toBe(false);
    expect(skipEarlyFresh("fresh_m1", undefined)).toBe(false);
    expect(skipEarlyFresh("fresh_m2", { state: "failed" })).toBe(false);
  });
});
