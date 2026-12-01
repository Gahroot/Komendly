import { describe, expect, it } from "vitest";
import { dueEmail, FRESH_EARLY, freshEarlyWindow, scheduleFor, type LifecycleCandidate } from "../lifecycle/select";
import { buildCopyPrompt, checkCopy, cyberWeekUnlockFact, fallbackCopy, type CopyContext } from "../lifecycle/copy";
import { signEmailToken, verifyEmailToken } from "../lifecycle/tokens";
import { winbackReason, WINBACK_REASONS } from "../lifecycle/reasons";

const H = 3_600_000;
const D = 24 * H;
const START = new Date("2026-11-10T00:00:00Z");
const T = new Date("2026-11-20T00:00:00Z"); // trial finished 12 days before the wave starts
const cand = (o: Partial<LifecycleCandidate> = {}): LifecycleCandidate => ({
  userId: "u1", email: "jane@yahoo.com", name: "Jane", workspaceId: "w1", adsSignup: true,
  signedUpAt: new Date("2026-11-19T22:00:00Z"), emailVerifiedAt: new Date("2026-11-19T22:30:00Z"), paid: false, unsubscribed: false,
  trialRunId: "r1", trialCompletedAt: T, readyAdCount: 10, downloaded: true, sent: [{ kind: "ads_ready", runId: null, at: new Date("2026-11-20T00:05:00Z") }], ...o,
});
const kindAt = (c: LifecycleCandidate, iso: string) => dueEmail(c, new Date(iso), START)?.kind;
const sendsFresh = (c: LifecycleCandidate, from: string, to: string) => {
  for (let t = new Date(from).getTime(); t <= new Date(to).getTime(); t += 10 * 60_000) if (dueEmail(c, new Date(t), START)?.kind === "fresh_m1") return new Date(t);
  return null;
};

describe("early fresh ad (fresh_m1) for people who opened their free ads", () => {
  it("not before the wave starts, then once inside the 9h spread on 2 Dec", () => {
    const ids = Array.from({ length: 40 }, (_, i) => `user-${i}`);
    for (const id of ids) {
      const c = cand({ userId: id });
      expect(sendsFresh(c, "2026-12-01T00:00:00Z", "2026-12-02T13:59:00Z"), id).toBeNull();
      const at = sendsFresh(c, "2026-12-02T14:00:00Z", "2026-12-04T00:00:00Z");
      expect(at, id).not.toBeNull();
      expect(at!.getTime()).toBeGreaterThanOrEqual(FRESH_EARLY.start.getTime());
      expect(at!.getTime()).toBeLessThan(FRESH_EARLY.start.getTime() + FRESH_EARLY.spreadHours * H + 10 * 60_000);
    }
  });

  it("a new user gets it at day 12 after their free ads, not on the wave start", () => {
    const t = new Date("2026-12-10T00:00:00Z");
    const w = freshEarlyWindow(cand({ trialCompletedAt: t }));
    expect(w?.from.getTime()).toBe(t.getTime() + 12 * D);
    expect(w?.until.getTime()).toBe(t.getTime() + 15 * D);
  });

  it("only people who did not skip the download, and only trials since 1 Oct (everyone else keeps the day-60 slot)", () => {
    for (const c of [cand({ downloaded: false }), cand({ trialCompletedAt: new Date("2026-09-20T00:00:00Z") })]) {
      expect(freshEarlyWindow(c)).toBeNull();
      const m1 = scheduleFor(c, START).find((s) => s.kind === "fresh_m1");
      expect(m1?.from.getTime()).toBe(c.trialCompletedAt!.getTime() + 60 * D);
    }
    expect(freshEarlyWindow(cand({ downloaded: undefined }))).not.toBeNull();
  });

  it("never for paid ($9 buyers count as paid), unsubscribed, replied or test users; once only", () => {
    for (const o of [{ paid: true }, { unsubscribed: true }, { replied: true }, { email: "x@prestyj.com" }, { email: "e2e+a@gmail.com" }]) {
      expect(sendsFresh(cand(o), "2026-12-02T14:00:00Z", "2026-12-05T00:00:00Z"), JSON.stringify(o)).toBeNull();
    }
    const done = cand({ sent: [{ kind: "ads_ready", runId: null, at: T }, { kind: "fresh_m1", runId: null, at: new Date("2026-12-02T15:00:00Z") }] });
    expect(sendsFresh(done, "2026-12-02T16:00:00Z", "2026-12-20T00:00:00Z")).toBeNull();
  });

  it("waits for the shared 24h gap", () => {
    const c = cand({ sent: [{ kind: "ads_ready", runId: null, at: T }, { kind: "day7_downsell", runId: null, at: new Date("2026-12-02T20:00:00Z") }] });
    expect(sendsFresh(c, "2026-12-02T14:00:00Z", "2026-12-03T19:50:00Z")).toBeNull();
    expect(sendsFresh(c, "2026-12-03T20:00:00Z", "2026-12-04T10:00:00Z")).not.toBeNull();
  });

  it("day14_tip and day21_examples are no longer scheduled", () => {
    const kinds = scheduleFor(cand(), START).map((s) => s.kind);
    expect(kinds).not.toContain("day14_tip");
    expect(kinds).not.toContain("day21_examples");
    expect(kindAt(cand({ trialCompletedAt: new Date("2026-11-10T00:00:00Z") }), "2026-11-24T10:00:00Z")).not.toBe("day14_tip");
  });
});

const ctx = (o: Partial<CopyContext> = {}): CopyContext => ({
  kind: "fresh_m1", firstName: "Jane", brandName: "Bloom Bakery", offer: "Fresh sourdough", audience: null, pains: [], headlines: ["Bread worth waking up for"], readyAdCount: 10, offerExpiresAt: null, freshAd: true, ...o,
});

describe("fresh_m1 copy: the new ad is the gift, the $9 unlock is the only ask", () => {
  const during = new Date("2026-12-02T18:00:00Z");
  const after = new Date("2026-12-06T18:00:00Z");
  it("fallback leads with the new ad, asks $9 only, says the real Cyber Week deadline while it is on", () => {
    const c = fallbackCopy(ctx(), during);
    const all = [c.subject, c.preheader, ...c.paragraphs].join(" ");
    expect(c.subject).toContain("Bloom Bakery");
    expect(all).toContain("$9");
    expect(all).toContain("10 credits instead of 3");
    expect(all).toContain("11:59 pm PT (Friday, Dec 4)");
    expect(all).not.toMatch(/\/month|Starter|Ad Department|launch offer|\$29|\$97|\$197|\$297|unlimited|guarantee/i);
    expect(checkCopy(c, ctx(), )).toBeNull();
  });
  it("after Cyber Week the bonus line is gone; the ask stays $9", () => {
    const c = fallbackCopy(ctx(), after);
    const all = c.paragraphs.join(" ");
    expect(all).toContain("$9");
    expect(all).not.toMatch(/instead of|Cyber|11:59/);
    expect(checkCopy(c, ctx())).toBeNull();
  });
  it("AI prompt: one offer, no monthly plans, bonus only while real", () => {
    const p = buildCopyPrompt(ctx(), during);
    expect(p).toContain("only offer in this email");
    expect(p).not.toContain("Starter");
    expect(p).toContain("10 credits instead of 3");
    expect(buildCopyPrompt(ctx(), after)).not.toContain("Cyber Week");
    expect(cyberWeekUnlockFact(after)).toBe("");
  });
  it("no ad made: never claims one", () => {
    const bad = { subject: "Ozzy made you a new ad", preheader: "p", paragraphs: ["Hi Jane,", "I made a new ad for you."], ctaLabel: "See it" };
    expect(checkCopy(bad, ctx({ freshAd: false }))).toBe("claims a fresh ad that wasn't made");
  });
});

describe("reason link", () => {
  it("round-trips, and an unsubscribe token cannot answer it", () => {
    const secret = "s3cret";
    expect(verifyEmailToken(signEmailToken({ p: "reason", u: "u1" }, secret), secret)).toEqual({ p: "reason", u: "u1" });
    expect(verifyEmailToken(signEmailToken({ p: "reason", u: "u1" }, secret), "other")).toBeNull();
    expect(verifyEmailToken(signEmailToken({ p: "unsub", u: "u1" }, secret), secret)?.p).toBe("unsub");
  });
  it("only the listed answers are accepted", () => {
    expect(WINBACK_REASONS.map((r) => r.key)).toEqual(["no_time", "dont_know_how", "too_expensive", "ads_not_right", "not_now"]);
    expect(winbackReason("no_time")).toBe("no_time");
    expect(winbackReason("<script>")).toBeNull();
    expect(winbackReason(null)).toBeNull();
  });
});
