// Where lifecycle email buttons land: the launch offer on the run page (a link only, never auto-checkout), fresh
// ads with no ready ad on the website box, and a verify email that names the button that works.
import { describe, expect, it } from "vitest";
import { sendLifecycleEmail, type LifecycleDeps } from "../src/lifecycle/send";
import { fallbackCopy, type CopyContext } from "../../src/lib/ads/lifecycle/copy";
import type { OutMail } from "../src/lifecycle/mail";
import type { LifecycleCandidate } from "../../src/lib/ads/lifecycle/select";

const cand: LifecycleCandidate = {
  userId: "u1", email: "jane@yahoo.com", name: "Jane Roe", workspaceId: "w1", adsSignup: true, signedUpAt: new Date("2026-11-19T00:00:00Z"),
  emailVerifiedAt: new Date("2026-11-19T00:10:00Z"), paid: false, unsubscribed: false, trialRunId: "r1", trialCompletedAt: new Date("2026-11-20T01:00:00Z"), readyAdCount: 10, downloaded: true, startedRun: true, sent: [],
};

function deps() {
  const mails: OutMail[] = [];
  const db = {
    adRun: { findUnique: async () => ({ isTrial: true, workspaceId: "w1", extraction: {}, brandProfile: { name: "Bloom Bakery", mainOffer: null, audience: null, pains: [] } }) },
    ad: { findMany: async () => [] },
    adAsset: { findFirst: async () => null },
    adsReferral: { findUnique: async () => null },
    adsWorkspace: { count: async () => 0, findUnique: async () => null },
    adsEvent: { create: async () => ({ id: "e1" }), delete: async () => ({}) },
  };
  const d = { db, provider: null, send: async (m: OutMail) => void mails.push(m), env: { LIFECYCLE_EMAIL_SECRET: "s", LIFECYCLE_APP_URL: "https://www.komendly.com" }, now: () => new Date("2026-11-20T20:00:00Z") } as unknown as LifecycleDeps;
  return { d, mails };
}

describe("lifecycle landing paths", () => {
  it.each(["offer_24h", "last_chance"] as const)("%s opens the run page at the offer card, not billing/checkout", async (kind) => {
    const { d, mails } = deps();
    expect((await sendLifecycleEmail(d, cand, kind, { dryRun: false })).status).toBe("sent");
    const t = mails[0]!.text;
    expect(t).toContain("/ads/runs/r1?utm_source=email&utm_medium=lifecycle&utm_campaign=" + kind + "#trial-upsell");
    expect(t).not.toMatch(/\/ads\/billing|checkout/);
  });

  it("a monthly fresh email with no ready ad sends to the website box and says 'Make fresh ads'", async () => {
    const { d, mails } = deps();
    await sendLifecycleEmail(d, cand, "fresh_m2", { dryRun: false, nurture: { state: "none" } as never });
    const t = mails[0]!.text;
    expect(t).toContain("https://www.komendly.com/ads/app");
    expect(t).not.toContain("/ads/pricing");
    expect(t).toContain("Make fresh ads");
  });

  it("the verify emails name the button that works, not a code screen", () => {
    for (const kind of ["verify_nudge", "verify_nudge_2"] as const) {
      const c = fallbackCopy({ kind, code: "123456", brandName: "Bloom Bakery", headlines: [], pains: [] } as unknown as CopyContext, new Date("2026-11-20T20:00:00Z"));
      const t = c.paragraphs.join(" ");
      expect(t).toContain("Continue to my ads");
      expect(t).not.toContain("screen");
    }
  });
});
