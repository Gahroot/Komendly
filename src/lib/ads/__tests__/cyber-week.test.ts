import { describe, expect, it } from "vitest";
import { BFCM_ENDS_AT, BFCM_UNLOCK_BONUS_CREDITS } from "@/lib/ads/bfcm";
import { UNLOCK_PACK } from "@/lib/ads/billing-config";
import { CYBER_WEEK_DEADLINE_WORDS, CYBER_WEEK_LAST_DAY, cyberWeekEmail, cyberWeekWindowOpen } from "@/lib/ads/lifecycle/cyber-week";
import { dueEmail, isTestEmail, type LifecycleCandidate } from "@/lib/ads/lifecycle/select";

const START = new Date("2026-11-10T00:00:00Z");
const pt = (iso: string) => new Date(`${iso}-08:00`); // PST
const noon = pt("2026-12-04T12:00:00");
const cand = (o: Partial<LifecycleCandidate> = {}): LifecycleCandidate => ({
  userId: "u1", email: "jane@yahoo.com", name: "Jane Roe", workspaceId: "w1", adsSignup: true,
  signedUpAt: new Date("2026-10-20T00:00:00Z"), emailVerifiedAt: new Date("2026-10-20T00:10:00Z"), paid: false, subscribed: false, unsubscribed: false,
  trialRunId: "r1", trialCompletedAt: new Date("2026-10-20T01:00:00Z"), readyAdCount: 3, startedRun: true, downloaded: false, sent: [], ...o, // downloaded:false keeps the early fresh-ad email (fresh-early.test.ts) out of these checks
});
const due = (c: LifecycleCandidate, now = pt("2026-12-04T13:00:00")) => dueEmail(c, now, START)?.kind;

describe("cyber_week_last_day eligibility", () => {
  it("unpaid users with a ready pack or no pack yet get it", () => {
    expect(due(cand())).toBe("cyber_week_last_day");
    expect(due(cand({ trialRunId: null, trialCompletedAt: null, readyAdCount: 0, startedRun: false, emailVerifiedAt: null }))).toBe("cyber_week_last_day");
  });
  it("excludes paid ($9 unlock, plan, topup), unsubscribed, replied and old accounts", () => {
    expect(due(cand({ paid: true }))).toBeUndefined();
    expect(due(cand({ paid: true, subscribed: false, unlockBoughtAt: new Date("2026-11-28T00:00:00Z") }))).not.toBe("cyber_week_last_day");
    expect(due(cand({ unsubscribed: true }))).toBeUndefined();
    expect(due(cand({ replied: true }))).toBeUndefined();
    expect(due(cand({ signedUpAt: new Date("2026-09-30T23:00:00Z") }))).toBeUndefined();
    expect(due(cand({ signedUpAt: CYBER_WEEK_LAST_DAY.signedUpSince }))).toBe("cyber_week_last_day");
    expect(due(cand({ adsSignup: false }))).toBeUndefined();
  });
  it("excludes test and internal accounts", () => {
    for (const e of ["a@getkomendly.com", "nolan@komendly.com", "x@prestyj.com", "hello+chatgpt-review@getkomendly.com", "integration-testing@zapier.com", "ngrout70@gmail.com", "ngrout70+x@yahoo.com", "sold@nolangrout.com", "meta-reviewer@komendly.com", "meta-reviewer2@gmail.com"]) {
      expect(isTestEmail(e, ""), e).toBe(true);
      expect(due(cand({ email: e })), e).toBeUndefined();
    }
  });
  it("skips blocked or failed trials (no honest story) and sends once ever", () => {
    expect(due(cand({ readyAdCount: 0 }))).toBeUndefined();
    expect(due(cand({ trialRunId: null, trialCompletedAt: null, readyAdCount: 0, trialBlocked: true }))).toBeUndefined();
    expect(due(cand({ sent: [{ kind: "cyber_week_last_day", runId: "r1", at: noon }] }), pt("2026-12-04T17:00:00"))).toBeUndefined();
  });
  it("waits for the shared 24h cap", () => {
    expect(due(cand({ sent: [{ kind: "day14_tip", runId: null, at: pt("2026-12-03T14:00:00") }] }))).toBeUndefined();
    expect(due(cand({ sent: [{ kind: "day14_tip", runId: null, at: pt("2026-12-03T14:00:00") }] }), pt("2026-12-04T14:01:00"))).toBe("cyber_week_last_day");
  });
});

describe("cyber_week_last_day window", () => {
  it("only Fri 4 Dec 12:00-18:00 PT", () => {
    expect(due(cand(), pt("2026-12-04T11:59:59"))).toBeUndefined();
    expect(due(cand(), noon)).toBe("cyber_week_last_day");
    expect(due(cand(), pt("2026-12-04T17:59:59"))).toBe("cyber_week_last_day");
    expect(due(cand(), pt("2026-12-04T18:00:00"))).toBeUndefined();
    expect(due(cand(), pt("2026-12-03T13:00:00"))).toBeUndefined();
    expect(due(cand(), pt("2026-12-05T13:00:00"))).toBeUndefined();
  });
  it("never after BFCM_ENDS_AT, never before or after the window", () => {
    expect(cyberWeekWindowOpen(CYBER_WEEK_LAST_DAY.from)).toBe(true);
    expect(cyberWeekWindowOpen(new Date(CYBER_WEEK_LAST_DAY.from.getTime() - 1))).toBe(false);
    expect(cyberWeekWindowOpen(CYBER_WEEK_LAST_DAY.until)).toBe(false);
    expect(cyberWeekWindowOpen(BFCM_ENDS_AT)).toBe(false);
    expect(cyberWeekWindowOpen(new Date(BFCM_ENDS_AT.getTime() + 1))).toBe(false);
    expect(CYBER_WEEK_LAST_DAY.until.getTime()).toBeLessThan(BFCM_ENDS_AT.getTime());
  });
});

describe("cyber_week_last_day copy", () => {
  const base = { firstName: "Jane", brandName: "Acme", url: "https://x/ads/runs/r1", unsubscribeUrl: "https://x/api/ads/email-unsubscribe?t=abc" };
  it("deadline words match BFCM_ENDS_AT in Los Angeles", () => {
    const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(BFCM_ENDS_AT);
    expect(f).toBe("Friday, Dec 4, 11:59 PM");
    expect(CYBER_WEEK_DEADLINE_WORDS).toBe("11:59 pm PT (Friday, Dec 4)");
  });
  for (const variant of ["ready", "start"] as const) {
    it(`${variant}: subject, deadline, numbers, link, reply line, sign-off, unsubscribe`, () => {
      const e = cyberWeekEmail({ ...base, variant });
      expect(e.subject).toBe("Cyber Week ends tonight");
      expect(e.text).toContain("It ends tonight at 11:59 pm PT (Friday, Dec 4).");
      expect(e.text).toContain(`$${UNLOCK_PACK.priceCents / 100}`);
      expect(e.text).toContain(`get ${UNLOCK_PACK.credits + BFCM_UNLOCK_BONUS_CREDITS} credits`);
      expect(e.text).toContain(`(normally ${UNLOCK_PACK.credits})`);
      expect(e.text).toContain("get 10 credits for 10 brand-new ads (normally 3)");
      expect(e.text).toContain(base.url);
      expect(e.text).toContain("Hit reply. I read and answer each one myself.");
      expect(e.text).toContain("\nNolan\n");
      expect(e.text).toContain(`Unsubscribe: ${base.unsubscribeUrl}`);
      expect(e.text).not.toMatch(/verif|one[- ]click|leads|sales|ROI|guarantee|annual|year/i);
    });
  }
  it("ready names the brand; start says how to make the free ads", () => {
    expect(cyberWeekEmail({ ...base, variant: "ready" }).text).toContain("Your free ads for Acme are ready.");
    expect(cyberWeekEmail({ ...base, variant: "start", brandName: null }).text).toContain("There's still time to make your free ads.");
  });
});
