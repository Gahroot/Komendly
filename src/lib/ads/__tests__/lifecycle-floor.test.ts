import { describe, expect, it, vi } from "vitest";
// Growth Autopilot is paused (AUTOPILOT_ON_SALE false); these tests cover the on-sale code paths for when it returns.
vi.hoisted(() => { process.env.ADS_AUTOPILOT_ON_SALE_TEST = "1"; });
import { dueEmail, GRACE_MS, notStarted, packFilesGone, windowLostToGap, type LifecycleCandidate } from "@/lib/ads/lifecycle/select";
import { cyberWeekEmail, cyberWeekVariant } from "@/lib/ads/lifecycle/cyber-week";
import { checkCopy, fallbackCopy, type CopyContext } from "@/lib/ads/lifecycle/copy";
import { autopilotOfferFor, deadlineWords, diyOfferFor } from "@/lib/ads/lifecycle/offers";
import { unlockEmail } from "@/lib/ads/lifecycle/unlock-emails";
import { autoReplyReason } from "@/lib/ads/lifecycle/auto-reply-detect";
import { loadLifecycleCandidates, type RawQueryDb } from "@/lib/ads/lifecycle/load";

const H = 3_600_000;
const D = 24 * H;
const T0 = new Date("2026-11-01T00:00:00Z");
const OLD = new Date("2020-01-01T00:00:00Z"); // free_ads_ways start long before sign-up: never scheduled
const at = (h: number) => new Date(T0.getTime() + h * H);
const cand = (o: Partial<LifecycleCandidate> = {}): LifecycleCandidate => ({
  userId: "u1", email: "jane@yahoo.com", name: "Jane", workspaceId: "w1", adsSignup: true,
  signedUpAt: at(-2), emailVerifiedAt: at(-1.5), paid: false, unsubscribed: false,
  trialRunId: "r1", trialCompletedAt: T0, readyAdCount: 3, startedRun: true, sent: [], ...o,
});
const noPack = { trialRunId: null, trialCompletedAt: null, readyAdCount: 0, startedRun: false } as const;
const ctx = (o: Partial<CopyContext>): CopyContext => ({ kind: "day7_downsell", firstName: "Jane", brandName: "Acme", offer: null, audience: null, pains: [], headlines: [], readyAdCount: 3, offerExpiresAt: null, ...o });

describe("RF-001 expired pack files", () => {
  it("packFilesGone only when the trial pack had ready ads and none still has files", () => {
    expect(packFilesGone(cand({ packHasFiles: false }))).toBe(true);
    expect(packFilesGone(cand({ packHasFiles: true }))).toBe(false);
    expect(packFilesGone(cand())).toBe(false); // unknown = assume files
    expect(packFilesGone(cand({ ...noPack, packHasFiles: false }))).toBe(false);
  });
  it("Cyber Week: files gone = 'expired' variant, still sent, never 'waiting'", () => {
    expect(cyberWeekVariant(cand({ packHasFiles: true }))).toBe("ready");
    expect(cyberWeekVariant(cand({ packHasFiles: false }))).toBe("expired");
    const now = new Date("2026-12-04T21:00:00Z");
    expect(dueEmail(cand({ signedUpAt: new Date("2026-10-20T00:00:00Z"), packHasFiles: false }), now, OLD)?.kind).toBe("cyber_week_last_day");
    const base = { firstName: "Jane", brandName: "Acme", unsubscribeUrl: "https://x/u" };
    const fresh = cyberWeekEmail({ ...base, variant: "expired", url: "https://x/ads/app", canStartFree: true });
    expect(fresh.text).toContain("Make a fresh free pack here:\nhttps://x/ads/app");
    const unlock = cyberWeekEmail({ ...base, variant: "expired", url: "https://x/ads/runs/r1", canStartFree: false });
    for (const e of [fresh, unlock]) {
      expect(e.text).not.toMatch(/waiting/i);
      expect(e.text).not.toMatch(/are ready/i);
      expect(e.text).toContain("Unsubscribe: https://x/u");
    }
    expect(cyberWeekEmail({ ...base, variant: "ready", url: "https://x/ads/runs/r1" }).text).toContain("waiting for you");
  });
  it("copy: day-7 fallback for an expired pack never says the ads are waiting; AI copy saying so is rejected", () => {
    const c = fallbackCopy(ctx({ packExpired: true, hasLockedBonus: true }));
    expect(c.paragraphs.join(" ")).not.toMatch(/waiting|still here|ready to download/i);
    expect(c.paragraphs.join(" ")).toContain("have expired");
    expect(fallbackCopy(ctx({ kind: "day21_examples", packExpired: true })).paragraphs.join(" ")).not.toContain("feature it");
    const ai = { subject: "Acme ads", preheader: "", paragraphs: ["Hi Jane,", "Your ads are still waiting for you."], ctaLabel: "See plans" };
    expect(checkCopy(ai, ctx({ kind: "day14_tip", packExpired: true }))).toBe("says expired ads are waiting");
    expect(checkCopy(ai, ctx({ kind: "day14_tip" }))).toBeNull();
  });
});

describe("RF-004 pack_failed", () => {
  const F = at(10);
  const failed = (o: Partial<LifecycleCandidate> = {}) => cand({ ...noPack, failedTrialRunId: "rf", failedTrialAt: F, trialUsed: false, ...o });
  it("goes 1-24h after the failure, then the start nudges count from the failure", () => {
    expect(dueEmail(failed(), new Date(F.getTime() + 0.5 * H), OLD)).toBeNull();
    expect(dueEmail(failed(), new Date(F.getTime() + 1.5 * H), OLD)?.kind).toBe("pack_failed");
    expect(dueEmail(failed(), new Date(F.getTime() + 23.9 * H), OLD)?.kind).toBe("pack_failed");
    expect(dueEmail(failed(), new Date(F.getTime() + 24.5 * H), OLD)?.kind).not.toBe("pack_failed");
    const sent = [{ kind: "pack_failed", runId: "rf", at: new Date(F.getTime() + 1.5 * H) }];
    expect(dueEmail(failed({ sent }), new Date(F.getTime() + 2 * H), OLD)).toBeNull(); // start_nudge_1h replaced by pack_failed
    expect(dueEmail(failed({ sent }), new Date(F.getTime() + 26 * H), OLD)?.kind).toBe("start_nudge_1d");
  });
  it("not when another run is going, the trial was refused, or they paid", () => {
    expect(dueEmail(failed({ startedRun: true }), new Date(F.getTime() + 2 * H), OLD)).toBeNull();
    expect(dueEmail(failed({ trialBlocked: true }), new Date(F.getTime() + 2 * H), OLD)).toBeNull();
    expect(dueEmail(failed({ paid: true }), new Date(F.getTime() + 2 * H), OLD)).toBeNull();
  });
  it("a failed pack counts as not started for Cyber Week 'start' (only if a free pack can be started)", () => {
    expect(notStarted(failed())).toBe(true);
    expect(cyberWeekVariant(failed())).toBe("start");
    expect(cyberWeekVariant(failed({ trialUsed: true }))).toBeNull();
  });
  it("fixed plain copy: couldn't read the site, reply with services page, try again", () => {
    const c = fallbackCopy(ctx({ kind: "pack_failed", readyAdCount: 0, canRetry: true }));
    const all = [c.subject, ...c.paragraphs].join(" ");
    expect(all).toContain("couldn't read your website");
    expect(all).toContain("services page");
    expect(c.ctaLabel).toBe("Try again");
    expect(fallbackCopy(ctx({ kind: "pack_failed", canRetry: false })).paragraphs.join(" ")).not.toMatch(/try again/i);
  });
});

describe("RF-021 first-month offers from the server window", () => {
  const fin = new Date("2026-12-01T00:00:00Z");
  it("Autopilot: 7 days from the finished pack, reopened by offer_extended, never after use", () => {
    expect(autopilotOfferFor({ trialCompletedAt: fin }, new Date(fin.getTime() + 6 * D))).toEqual({ open: true, expiresAt: new Date(fin.getTime() + 7 * D) });
    const late = new Date(fin.getTime() + 9 * D);
    expect(autopilotOfferFor({ trialCompletedAt: fin }, late).open).toBe(false);
    const until = new Date(late.getTime() + D);
    expect(autopilotOfferFor({ trialCompletedAt: fin, offerExtendedUntil: until }, late)).toEqual({ open: true, expiresAt: until });
    expect(autopilotOfferFor({ trialCompletedAt: fin, offerExtendedUntil: until, autopilotLaunchUsed: true }, late).open).toBe(false);
    expect(autopilotOfferFor({ trialCompletedAt: null, offerExtendedUntil: until }, late).open).toBe(false);
  });
  it("Ad Department: 72h from offerReadyAt, extension reopens it", () => {
    expect(diyOfferFor({ offerReadyAt: fin, trialCompletedAt: fin }, new Date(fin.getTime() + 71 * H)).open).toBe(true);
    const late = new Date(fin.getTime() + 5 * D);
    expect(diyOfferFor({ offerReadyAt: fin, trialCompletedAt: fin }, late).open).toBe(false);
    const until = new Date(late.getTime() + 2 * D);
    expect(diyOfferFor({ offerReadyAt: fin, trialCompletedAt: fin, offerExtendedUntil: until }, late)).toEqual({ open: true, expiresAt: until });
  });
  it("deadline words in Los Angeles time", () => {
    expect(deadlineWords(new Date("2026-12-05T23:00:00Z"))).toBe("Sat, Dec 5, 3:00 pm PT");
  });
  const base = { firstName: "Sam", brandName: "Acme", packUrl: "https://x/p", offerUrl: "https://x/p?offer=autopilot", pricingUrl: "https://x/pricing", unsubscribeUrl: "https://x/u" };
  const dl = new Date("2026-12-05T23:00:00Z");
  it("day 3 / day 7 show the open $97 offer with its real deadline", () => {
    const d3 = unlockEmail({ ...base, kind: "unlock_day3", autopilotOpen: true, autopilotExpiresAt: dl, diyFirstMonthOpen: false });
    expect(d3.text).toContain("$97 your first month");
    expect(d3.text).toContain("open until Sat, Dec 5, 3:00 pm PT");
    const d7 = unlockEmail({ ...base, kind: "unlock_day7", autopilotOpen: false, diyFirstMonthOpen: true, diyExpiresAt: dl });
    expect(d7.text).toContain("$97 the first month, then $197/month. The first-month price is open until Sat, Dec 5, 3:00 pm PT");
  });
  it("closed offers: the real current price and no deadline", () => {
    for (const kind of ["unlock_day3", "unlock_day7"] as const) {
      const e = unlockEmail({ ...base, kind, autopilotOpen: false, diyFirstMonthOpen: false });
      expect(e.text).not.toContain("$97");
      expect(e.text).not.toMatch(/open until/);
    }
    expect(unlockEmail({ ...base, kind: "unlock_day3", autopilotOpen: false, diyFirstMonthOpen: false }).text).toContain("$297/month");
  });
});

describe("RF-022 auto-replies", () => {
  it("detects headers, subjects and out-of-office bodies; a person's reply is not automatic", () => {
    expect(autoReplyReason({ subject: "Re: your ads", headers: { "auto-submitted": "auto-replied" } })).toBe("auto-submitted");
    expect(autoReplyReason({ subject: "Re: your ads", headers: { "auto-submitted": "no" } })).toBeNull();
    expect(autoReplyReason({ subject: "Re: your ads", headers: { "x-autoreply": "yes" } })).toBe("x-autoreply");
    expect(autoReplyReason({ subject: "Re: your ads", headers: { precedence: "auto_reply" } })).toBe("precedence");
    expect(autoReplyReason({ subject: "Out of Office: Re: your ads" })).toBe("subject");
    expect(autoReplyReason({ subject: "Automatic reply: your ads" })).toBe("subject");
    expect(autoReplyReason({ subject: "Re: your ads", text: "Hi, I am currently out of the office until Monday." })).toBe("body");
    expect(autoReplyReason({ subject: "Re: your ads", text: "How much is the Autopilot plan?" })).toBeNull();
  });

  function fakeDb(events: Array<Record<string, unknown>>): RawQueryDb {
    return {
      async $queryRawUnsafe(q: string) {
        if (q.includes('FROM "User" u')) return [{ id: "u1", email: "jane@yahoo.com", name: "Jane", createdAt: T0, emailVerifiedAt: T0, workspaceId: "w1", adsPlan: "trial", subscriptionStatus: "inactive", suspendedAt: null, trialUsedAt: T0 }];
        if (q.includes('FROM "AdsEvent"')) return events;
        if (q.includes('"withFiles"')) return [{ id: "r1", workspaceId: "w1", completedAt: T0, ready: 3, withFiles: 0 }];
        return [];
      },
    };
  }
  const ev = (name: string, props: Record<string, unknown> = {}) => ({ name, userId: "u1", workspaceId: "w1", runId: null, props, createdAt: at(1) });
  it("auto replies don't set replied; a person's reply does", async () => {
    const [a] = await loadLifecycleCandidates(fakeDb([ev("email_replied", { auto: true })]), at(48), ["u1"]);
    expect(a?.replied).toBe(false);
    const [b] = await loadLifecycleCandidates(fakeDb([ev("email_replied", {})]), at(48), ["u1"]);
    expect(b?.replied).toBe(true);
  });
  it("loader also reads file presence, downloads and offer_extended", async () => {
    const [c] = await loadLifecycleCandidates(fakeDb([ev("offer_extended", { until: "2026-11-09T00:00:00.000Z" })]), at(48), ["u1"]);
    expect(c?.packHasFiles).toBe(false);
    expect(c?.downloaded).toBe(false);
    expect(c?.trialUsed).toBe(true);
    expect(c?.offerExtendedUntil?.toISOString()).toBe("2026-11-09T00:00:00.000Z");
    const [d] = await loadLifecycleCandidates(fakeDb([ev("export_downloaded")]), at(48), ["u1"]);
    expect(d?.downloaded).toBe(true);
  });
});

describe("RF-023 ready but never downloaded", () => {
  it("how_to_run and day 7 lead with 'Your ads are ready to download'", () => {
    for (const kind of ["how_to_run", "day7_downsell"] as const) {
      const c = fallbackCopy(ctx({ kind, notDownloaded: true, hasLockedBonus: true }));
      expect(c.paragraphs[1]).toMatch(/^Your ads are ready to download\./);
      const ai = { subject: "Acme ads", preheader: "", paragraphs: ["Hi Jane,", "Here is a tip for Acme."], ctaLabel: "See my ads" };
      expect(checkCopy(ai, ctx({ kind, notDownloaded: true }))).toBe("no ready-to-download lead");
    }
    // Files gone: never "ready to download".
    expect(fallbackCopy(ctx({ notDownloaded: true, packExpired: true, hasLockedBonus: true })).paragraphs.join(" ")).not.toMatch(/ready to download/i);
  });
});

describe("RF-024 grace for emails lost to the 24h gap", () => {
  const ext = (h: number) => ({ kind: "ext:rl", runId: null, at: at(h) });
  // day10_free_ads window: day 10-12 after the trial.
  const blocked = [ext(9.9 * 24), ext(10.9 * 24), ext(11.9 * 24)];
  it("windowLostToGap only when gap-covered end to end", () => {
    expect(windowLostToGap(blocked, at(240), at(288))).toBe(true);
    expect(windowLostToGap([ext(9.9 * 24)], at(240), at(288))).toBe(false);
  });
  it("sends at the next free slot within GRACE_MS, never otherwise", () => {
    const c = cand({ sent: blocked });
    expect(dueEmail(c, at(12.5 * 24), OLD)).toBeNull(); // still inside the gap
    expect(dueEmail(c, at(13 * 24), OLD)?.kind).toBe("day10_free_ads");
    expect(dueEmail(cand(), at(13 * 24), OLD)).toBeNull(); // missed for another reason: stays missed
    expect(dueEmail(c, new Date(at(288).getTime() + GRACE_MS + H), OLD)?.kind).not.toBe("day10_free_ads");
  });
});
