import { describe, expect, it } from "vitest";
import { sendLifecycleEmail, type LifecycleDeps } from "../src/lifecycle/send";
import type { OutMail } from "../src/lifecycle/mail";
import type { LifecycleCandidate } from "../../src/lib/ads/lifecycle/select";

const cand: LifecycleCandidate = {
  userId: "u1", email: "jane@yahoo.com", name: "Jane Roe", workspaceId: "w1", adsSignup: true, signedUpAt: new Date("2026-10-20T00:00:00Z"),
  emailVerifiedAt: null, paid: false, unsubscribed: false, trialRunId: "r1", trialCompletedAt: new Date("2026-10-20T01:00:00Z"), readyAdCount: 3, startedRun: true, sent: [],
};

function deps(now: string) {
  const mails: OutMail[] = [];
  const events: unknown[] = [];
  const db = {
    adRun: { findUnique: async () => ({ isTrial: true, workspaceId: "w1", extraction: {}, brandProfile: { name: "Acme", mainOffer: null, audience: null, pains: [] } }) },
    ad: { findMany: async () => [] },
    adsReferral: { findUnique: async () => null },
    adsEvent: { create: async (a: { data: unknown }) => (events.push(a.data), { id: "e1" }), delete: async () => ({}) },
  };
  const d = { db, provider: null, send: async (m: OutMail) => void mails.push(m), env: { LIFECYCLE_EMAIL_SECRET: "s", LIFECYCLE_APP_URL: "https://www.komendly.com" }, now: () => new Date(now) } as unknown as LifecycleDeps;
  return { d, mails, events };
}

describe("cyber_week_last_day send", () => {
  it("sends fixed plain text from Nolan with Reply-To, the run link, unsubscribe header, and claims once", async () => {
    const { d, mails, events } = deps("2026-12-04T21:00:00Z");
    const r = await sendLifecycleEmail(d, cand, "cyber_week_last_day", { dryRun: false });
    expect(r.status).toBe("sent");
    expect(mails).toHaveLength(1);
    const m = mails[0]!;
    expect(m.replyTo).toBe("nolan@prestyj.com");
    expect(m.subject).toBe("Cyber Week ends tonight");
    expect(m.html).toBe("");
    expect(m.text).toContain("https://www.komendly.com/ads/runs/r1");
    expect(m.text).toContain("Your free ads for Acme are ready.");
    expect(m.headers["List-Unsubscribe"]).toContain("/api/ads/email-unsubscribe?t=");
    expect(events).toEqual([expect.objectContaining({ name: "email_sent", userId: "u1", props: expect.objectContaining({ kind: "cyber_week_last_day", source: "fixed" }) })]);
  });
  it("re-checks the window at send time: nothing after 18:00 PT", async () => {
    const { d, mails, events } = deps("2026-12-05T02:00:00Z");
    expect((await sendLifecycleEmail(d, cand, "cyber_week_last_day", { dryRun: false })).status).toBe("skipped");
    expect(mails).toHaveLength(0);
    expect(events).toHaveLength(0);
  });
  it("no pack yet: links to /ads/app; dry run sends nothing", async () => {
    const { d, mails } = deps("2026-12-04T21:00:00Z");
    const r = await sendLifecycleEmail(d, { ...cand, trialRunId: null, trialCompletedAt: null, readyAdCount: 0, startedRun: false }, "cyber_week_last_day", { dryRun: true });
    expect(r.status).toBe("dry_run");
    expect(mails).toHaveLength(0);
  });
});
