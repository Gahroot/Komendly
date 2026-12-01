import { describe, expect, it, vi } from "vitest";
// Growth Autopilot is paused (AUTOPILOT_ON_SALE false); these tests cover the on-sale copy for when it returns.
vi.hoisted(() => { process.env.ADS_AUTOPILOT_ON_SALE_TEST = "1"; });
import { sendLifecycleEmail, type LifecycleDeps } from "../src/lifecycle/send";
import type { OutMail } from "../src/lifecycle/mail";
import type { LifecycleCandidate } from "../../src/lib/ads/lifecycle/select";

const cand: LifecycleCandidate = {
  userId: "u1", email: "jane@yahoo.com", name: "Jane Roe", workspaceId: "w1", adsSignup: true, signedUpAt: new Date("2026-10-20T00:00:00Z"),
  emailVerifiedAt: null, paid: false, unsubscribed: false, trialRunId: "r1", trialCompletedAt: new Date("2026-10-20T01:00:00Z"), readyAdCount: 3, startedRun: true, sent: [],
};

function deps(now: string, env: Record<string, string> = {}) {
  const mails: OutMail[] = [];
  const db = {
    adRun: { findUnique: async () => ({ isTrial: true, workspaceId: "w1", extraction: {}, brandProfile: { name: "Acme", mainOffer: null, audience: null, pains: [] } }) },
    ad: { findMany: async () => [] },
    adsReferral: { findUnique: async () => null },
    adsWorkspace: { count: async () => 0 },
    adsEvent: { create: async () => ({ id: "e1" }), delete: async () => ({}) },
  };
  const d = { db, provider: null, send: async (m: OutMail) => void mails.push(m), env: { LIFECYCLE_EMAIL_SECRET: "s", LIFECYCLE_APP_URL: "https://www.komendly.com", ...env }, now: () => new Date(now) } as unknown as LifecycleDeps;
  return { d, mails };
}

describe("Cyber Week with expired pack files", () => {
  it("free pack available: start link, never 'waiting'", async () => {
    const { d, mails } = deps("2026-12-04T21:00:00Z");
    expect((await sendLifecycleEmail(d, { ...cand, packHasFiles: false, trialUsed: false }, "cyber_week_last_day", { dryRun: false })).status).toBe("sent");
    expect(mails[0]!.text).toContain("Make a fresh free pack here:\nhttps://www.komendly.com/ads/app");
    expect(mails[0]!.text).not.toMatch(/waiting/i);
  });
  it("trial used: the pack link (the unlock re-makes the files), never 'waiting'", async () => {
    const { d, mails } = deps("2026-12-04T21:00:00Z");
    await sendLifecycleEmail(d, { ...cand, packHasFiles: false, trialUsed: true }, "cyber_week_last_day", { dryRun: false });
    expect(mails[0]!.text).toContain("https://www.komendly.com/ads/runs/r1");
    expect(mails[0]!.text).not.toMatch(/waiting/i);
  });
});

describe("unlock emails", () => {
  const buyer = { ...cand, paid: true, subscribed: false, unlockBoughtAt: new Date("2026-12-01T10:00:00Z"), trialCompletedAt: new Date("2026-12-01T00:00:00Z") };
  it("click-tracked links when tracking is on; open Autopilot offer shows its real deadline", async () => {
    const { d, mails } = deps("2026-12-04T11:00:00Z", { LIFECYCLE_CLICK_TRACKING: "1", LIFECYCLE_AUTOPILOT_FIRST_MONTH: "1" });
    expect((await sendLifecycleEmail(d, buyer, "unlock_day3", { dryRun: false })).status).toBe("sent");
    const t = mails[0]!.text;
    expect(t).toContain("https://www.komendly.com/api/ads/email-click/");
    expect(t).not.toContain("https://www.komendly.com/ads/runs/r1");
    expect(t).toContain("$97 your first month");
    expect(t).toContain("open until Mon, Dec 7, 4:00 pm PT");
  });
  it("offer_extended reopens it on day 7; without it the real price only", async () => {
    const until = new Date("2026-12-10T00:00:00Z");
    const { d, mails } = deps("2026-12-08T11:00:00Z", { LIFECYCLE_AUTOPILOT_FIRST_MONTH: "1" });
    await sendLifecycleEmail(d, { ...buyer, offerExtendedUntil: until }, "unlock_day7", { dryRun: false });
    expect(mails[0]!.text).toContain("open until Wed, Dec 9, 4:00 pm PT");
    await sendLifecycleEmail(d, buyer, "unlock_day7", { dryRun: false });
    expect(mails[1]!.text).not.toContain("$97");
    expect(mails[1]!.text).toContain("$197/month");
  });
});
