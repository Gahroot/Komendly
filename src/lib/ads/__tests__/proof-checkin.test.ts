// "How did your ads do?" check-in: who is asked, when, how often, and what stops it.
import { describe, expect, it } from "vitest";
import { dueEmail, LIFECYCLE_KINDS, scheduleFor, type LifecycleCandidate } from "../lifecycle/select";
import { PROOF_CHECKIN, hadRoughTime, isProofCheckinKind, proofBrake, proofCheckinAudience, proofCheckinEmail, proofCheckinWindows } from "../lifecycle/proof-checkin";
import { EMERGENCY_FLAGS } from "@/lib/ops/control/emergency";

const D = 86_400_000;
const H = 3_600_000;
const NOW = new Date("2026-12-09T15:00:00.000Z");
const DL = new Date("2026-11-25T10:00:00.000Z");

function cand(over: Partial<LifecycleCandidate> = {}): LifecycleCandidate {
  return {
    userId: "u1", email: "sam@sams-plumbing.com", name: "Sam Smith", workspaceId: "w1", adsSignup: true,
    signedUpAt: new Date("2026-11-20T10:00:00.000Z"), emailVerifiedAt: new Date("2026-11-20T10:05:00.000Z"),
    paid: false, unsubscribed: false, trialRunId: "r1", trialCompletedAt: new Date("2026-11-24T10:00:00.000Z"),
    readyAdCount: 10, packHasFiles: true, downloaded: true, trialUsed: true, startedRun: true,
    downloadCount: 4, downloadDays: 2, firstDownloadAt: DL, roughSignal: false, proofAnswered: false,
    sent: [],
    ...over,
  };
}

describe("who is asked", () => {
  it("someone who really used their ads", () => {
    expect(proofCheckinAudience(cand())).toBe(true);
    expect(proofCheckinAudience(cand({ downloadCount: 3, downloadDays: 1 }))).toBe(true);
    expect(proofCheckinAudience(cand({ downloadCount: 1, downloadDays: 2 }))).toBe(true);
  });
  it("not someone who downloaded one ad once, or never downloaded", () => {
    expect(proofCheckinAudience(cand({ downloadCount: 1, downloadDays: 1 }))).toBe(false);
    expect(proofCheckinAudience(cand({ firstDownloadAt: null, downloadCount: 0, downloadDays: 0 }))).toBe(false);
  });
  it("never anyone who had a rough time: failed pack, blocked trial, thin pack, a problem or a complaint signal", () => {
    for (const over of [{ failedTrialRunId: "r0" }, { trialBlocked: true }, { readyAdCount: PROOF_CHECKIN.minReadyAds - 1 }, { roughSignal: true }] as Partial<LifecycleCandidate>[]) {
      expect(hadRoughTime(cand(over))).toBe(true);
      expect(proofCheckinAudience(cand(over))).toBe(false);
      expect(proofCheckinWindows(cand(over))).toEqual([]);
    }
  });
  it("never a paying customer, a $9 buyer, someone who already answered", () => {
    expect(proofCheckinAudience(cand({ paid: true }))).toBe(false);
    expect(proofCheckinAudience(cand({ unlockBoughtAt: new Date("2026-11-26T00:00:00Z") }))).toBe(false);
    expect(proofCheckinAudience(cand({ proofAnswered: true }))).toBe(false);
  });
  it("no email at all for unsubscribed, replied, paid or internal addresses (shared suppression)", () => {
    for (const over of [{ unsubscribed: true }, { replied: true }, { paid: true }, { email: "x@getkomendly.com" }] as Partial<LifecycleCandidate>[]) {
      expect(dueEmail(cand(over), NOW)).toBeNull();
    }
  });
});

describe("when", () => {
  it("never before Mon 7 Dec 14:00 UTC, even for people who downloaded long ago", () => {
    const w = proofCheckinWindows(cand({ firstDownloadAt: new Date("2026-10-20T00:00:00Z") }));
    expect(w[0]?.kind).toBe("proof_checkin_d7");
    expect(w[0]!.from.getTime()).toBeGreaterThanOrEqual(PROOF_CHECKIN.start.getTime());
    expect(w[0]!.from.getTime()).toBeLessThan(PROOF_CHECKIN.start.getTime() + PROOF_CHECKIN.spreadHours * H);
    // (this sample person has another email due that Sunday: whatever is due, it is never the check-in)
    expect(dueEmail(cand({ firstDownloadAt: new Date("2026-10-20T00:00:00Z") }), new Date("2026-12-06T12:00:00Z"))?.kind ?? "").not.toMatch(/^proof_checkin/);
  });
  it("7 days after the first download, never sooner", () => {
    const first = new Date("2026-12-05T10:00:00.000Z");
    const w = proofCheckinWindows(cand({ firstDownloadAt: first }));
    expect(w[0]!.from.getTime()).toBe(first.getTime() + 7 * D);
  });
  it("a late send is fine inside the 3-day window and never after it", () => {
    const w = proofCheckinWindows(cand())[0]!;
    expect(w.until.getTime() - w.from.getTime()).toBe(3 * D);
    expect(dueEmail(cand(), new Date(w.from.getTime() + 2 * D))?.kind).toBe("proof_checkin_d7");
  });
  it("the reminder exists only after the first one went out, 7 days later, once", () => {
    expect(proofCheckinWindows(cand()).map((x) => x.kind)).toEqual(["proof_checkin_d7"]);
    const sentAt = new Date("2026-12-08T10:00:00.000Z");
    const w = proofCheckinWindows(cand({ sent: [{ kind: "proof_checkin_d7", runId: null, at: sentAt }] }));
    expect(w.map((x) => x.kind)).toEqual(["proof_checkin_d7", "proof_checkin_d14"]);
    expect(w[1]!.from.getTime()).toBe(sentAt.getTime() + 7 * D);
    const done = cand({ sent: [{ kind: "proof_checkin_d7", runId: null, at: sentAt }, { kind: "proof_checkin_d14", runId: null, at: new Date(sentAt.getTime() + 7 * D) }] });
    expect(dueEmail(done, new Date("2026-12-30T00:00:00Z"))).toBeNull();
  });
  it("an answer stops the reminder", () => {
    const sentAt = new Date("2026-12-08T10:00:00.000Z");
    const c = cand({ proofAnswered: true, sent: [{ kind: "proof_checkin_d7", runId: null, at: sentAt }] });
    expect(proofCheckinWindows(c)).toEqual([]);
  });
  it("needs 48 hours free of other mail (stricter than the shared 24h)", () => {
    const w = proofCheckinWindows(cand())[0]!;
    const t = new Date(w.from.getTime() + 1 * H);
    expect(dueEmail(cand({ sent: [{ kind: "fresh_m1", runId: null, at: new Date(t.getTime() - 30 * H) }] }), t)).toBeNull();
    expect(dueEmail(cand({ sent: [{ kind: "fresh_m1", runId: null, at: new Date(t.getTime() - 49 * H) }] }), t)?.kind).toBe("proof_checkin_d7");
  });
  it("is the last in the schedule: any other due email goes first", () => {
    const kinds = scheduleFor(cand()).map((s) => s.kind);
    expect(kinds[kinds.length - 1]).toBe("proof_checkin_d7");
  });
});

describe("the email", () => {
  const input = { firstName: "Sam", brandName: "Sam's Plumbing", answerUrl: "https://www.komendly.com/api/ads/proof-checkin?t=abc", unsubscribeUrl: "https://www.komendly.com/api/ads/email-unsubscribe?t=xyz" };
  const BANNED = [/unlimited/i, /guarantee/i, /\bROI\b/i, /more (leads|sales|customers)/i, /double your/i, /website2ads/i, /free month/i, /testimonial/i, /review/i];
  for (const kind of ["proof_checkin_d7", "proof_checkin_d14"] as const) {
    it(`${kind}: a question, one link, the thank-you stated up front, an unsubscribe line, no promises`, () => {
      const m = proofCheckinEmail({ ...input, kind });
      expect(m.text.split(input.answerUrl).length - 1).toBe(1);
      expect(m.text).toContain(input.unsubscribeUrl);
      expect(m.text).toContain("20 free credits");
      expect(m.text).toContain("whatever you say, good or bad");
      for (const re of BANNED) expect(`${m.subject}\n${m.text}`).not.toMatch(re);
      expect(m.text.endsWith(`Unsubscribe: ${input.unsubscribeUrl}`)).toBe(true);
    });
  }
  it("works without a name or brand", () => {
    const m = proofCheckinEmail({ ...input, kind: "proof_checkin_d7", firstName: null, brandName: null });
    expect(m.text.startsWith("Hi there,")).toBe(true);
    expect(m.subject).toBe("How did your ads do?");
  });
});

describe("the brake", () => {
  const sends = (n: number) => Array.from({ length: n }, (_, i) => ({ userId: `u${i}`, at: new Date("2026-12-08T10:00:00Z") }));
  const gone = (ids: number[], at = "2026-12-08T12:00:00Z") => ids.map((i) => ({ userId: `u${i}`, at: new Date(at) }));
  it("does nothing until enough have been sent", () => {
    expect(proofBrake(sends(7), gone([0, 1, 2]))).toBe(false);
  });
  it("stops at 2+ unsubscribes among 8+ sent when that is 8% or more", () => {
    expect(proofBrake(sends(8), gone([0, 1]))).toBe(true);
    expect(proofBrake(sends(30), gone([0, 1]))).toBe(false); // 2 of 30 = 6.7%
    expect(proofBrake(sends(30), gone([0, 1, 2]))).toBe(true); // 3 of 30 = 10%
  });
  it("one unsubscribe is not enough, and an unsubscribe from before the email does not count", () => {
    expect(proofCheckinAudience(cand())).toBe(true);
    expect(proofBrake(sends(8), gone([0]))).toBe(false);
    expect(proofBrake(sends(8), gone([0, 1], "2026-12-01T00:00:00Z"))).toBe(false);
  });
});

describe("wiring", () => {
  it("both kinds are real lifecycle kinds, and the flag is on the emergency-stop list", () => {
    for (const k of ["proof_checkin_d7", "proof_checkin_d14"]) {
      expect(isProofCheckinKind(k)).toBe(true);
      expect((LIFECYCLE_KINDS as readonly string[]).includes(k)).toBe(true);
    }
    expect((EMERGENCY_FLAGS as readonly string[]).includes("proof_checkin")).toBe(true);
    expect(isProofCheckinKind("fresh_m1")).toBe(false);
  });
});
