// Growth Autopilot paused fallback (simulated via ADS_AUTOPILOT_ON_SALE_TEST=0): even with LIFECYCLE_AUTOPILOT_FIRST_MONTH=1
// and an open window, the $9 unlock emails pitch only Ozzy Ad Department and record autopilotOffered false.
import { describe, expect, it, vi } from "vitest";
vi.hoisted(() => { process.env.ADS_AUTOPILOT_ON_SALE_TEST = "0"; });
import { sendLifecycleEmail, type LifecycleDeps } from "../src/lifecycle/send";
import type { OutMail } from "../src/lifecycle/mail";
import type { LifecycleCandidate } from "../../src/lib/ads/lifecycle/select";

const buyer: LifecycleCandidate = {
  userId: "u1", email: "jane@yahoo.com", name: "Jane Roe", workspaceId: "w1", adsSignup: true, signedUpAt: new Date("2026-11-30T00:00:00Z"),
  emailVerifiedAt: null, paid: true, subscribed: false, unsubscribed: false, trialRunId: "r1", trialCompletedAt: new Date("2026-12-01T00:00:00Z"), readyAdCount: 3, startedRun: true, sent: [],
  unlockBoughtAt: new Date("2026-12-01T10:00:00Z"),
} as LifecycleCandidate;

function deps(now: string) {
  const mails: OutMail[] = [];
  const events: unknown[] = [];
  const db = {
    adRun: { findUnique: async () => ({ isTrial: true, workspaceId: "w1", extraction: {}, brandProfile: { name: "Acme", mainOffer: null, audience: null, pains: [] } }) },
    ad: { findMany: async () => [] },
    adsReferral: { findUnique: async () => null },
    adsWorkspace: { count: async () => 0 },
    adsEvent: { create: async (a: unknown) => (events.push(a), { id: "e1" }), delete: async () => ({}) },
  };
  const d = { db, provider: null, send: async (m: OutMail) => void mails.push(m), env: { LIFECYCLE_EMAIL_SECRET: "s", LIFECYCLE_APP_URL: "https://www.komendly.com", LIFECYCLE_AUTOPILOT_FIRST_MONTH: "1" }, now: () => new Date(now) } as unknown as LifecycleDeps;
  return { d, mails, events };
}

describe("unlock emails while Growth Autopilot is paused", () => {
  for (const kind of ["unlock_thanks", "unlock_day3", "unlock_day7"] as const) {
    it(`${kind}: Ozzy Ad Department only, never done for you`, async () => {
      const { d, mails, events } = deps("2026-12-02T11:00:00Z");
      expect((await sendLifecycleEmail(d, buyer, kind, { dryRun: false })).status).toBe("sent");
      const t = mails[0]!.text;
      expect(t).not.toMatch(/Growth Autopilot|done for you|run them for you|\$297|offer=autopilot/i);
      expect(t).toContain("Ozzy Ad Department");
      expect(t).toMatch(/You post the ads yourself/);
      expect(t).toContain("/ads/pricing");
      expect(JSON.stringify(events)).toContain('"autopilotOffered":false');
    });
  }
});
