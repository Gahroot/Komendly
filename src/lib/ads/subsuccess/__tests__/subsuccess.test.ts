import { describe, expect, it } from "vitest";
import { BOOST_CAPS, boostRef, decideBoost, type BoostInput } from "../boost";
import { isSuccessDry, quietUntil, remakeLive, successOwnsSubscriberMail } from "../contract";
import { canSettleComplete, fullnessPlan, MAX_REMAKES_PER_AD, type FullAd, type FullRun } from "../fullness";
import { healthScore, type HealthSignals } from "../health";
import { detectNiche, nicheFacts } from "../niche";
import { decideTouch, TOUCH_CAPS, type TouchState } from "../touches";

const D = 86_400_000;
const now = new Date("2026-12-03T12:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * D);
const ahead = (days: number) => new Date(now.getTime() + days * D);

describe("contract switches", () => {
  it("is dry unless SUBSCRIBER_SUCCESS_DRY=0; remakes only with =1", () => {
    expect(isSuccessDry({})).toBe(true);
    expect(isSuccessDry({ SUBSCRIBER_SUCCESS_DRY: "0" })).toBe(false);
    expect(remakeLive({})).toBe(false);
    expect(remakeLive({ SUBSCRIBER_SUCCESS_REMAKE: "1" })).toBe(true);
    expect(successOwnsSubscriberMail(true, {})).toBe(false);
    expect(successOwnsSubscriberMail(true, { SUBSCRIBER_SUCCESS_DRY: "0" })).toBe(true);
    expect(quietUntil({}).toISOString()).toBe("2026-12-02T00:00:00.000Z");
    expect(quietUntil({ SUBSCRIBER_SUCCESS_QUIET_UNTIL: "bad" }).toISOString()).toBe("2026-12-02T00:00:00.000Z");
  });
});

describe("fullnessPlan", () => {
  const run: FullRun = { id: "r", kind: "weekly", status: "partial", staticCount: 5, motionCount: 1, isTrial: false };
  const ad = (o: Partial<FullAd>): FullAd => ({ id: Math.random().toString(36), kind: "static", status: "ready", locked: false, replaced: false, pending: false, remakes: 0, ...o });
  const five = Array.from({ length: 5 }, (_, i) => ad({ id: `s${i}` }));

  it("remakes the failed motion ad of a 5/6 weekly drop", () => {
    const p = fullnessPlan(run, [...five, ad({ id: "m", kind: "motion", status: "failed_qc" })]);
    expect(p?.short).toEqual({ static: 0, motion: 1 });
    expect(p?.remake).toEqual([{ adId: "m", kind: "motion", attempt: 1 }]);
  });
  it("ignores locked and replaced ads, and only fills the gap", () => {
    const p = fullnessPlan({ ...run, status: "completed", motionCount: 0 }, [...five, ad({ status: "failed_qc", replaced: true }), ad({ status: "failed_qc", locked: true })]);
    expect(p?.remake).toEqual([]);
  });
  it("waits for in-flight remakes and stops after the remake budget", () => {
    expect(fullnessPlan(run, [...five, ad({ kind: "motion", status: "rendering" })])?.remake).toEqual([]);
    const p = fullnessPlan(run, [...five, ad({ id: "m", kind: "motion", status: "failed_qc", remakes: MAX_REMAKES_PER_AD })]);
    expect(p?.remake).toEqual([]);
    expect(p?.exhausted).toEqual(["m"]);
  });
  it("skips unfinished runs; settles a partial run once full", () => {
    expect(fullnessPlan({ ...run, status: "generating" }, five)).toBeNull();
    expect(canSettleComplete(run, [...five, ad({ kind: "motion" })])).toBe(true);
    expect(canSettleComplete(run, [...five, ad({ kind: "motion", status: "qc" })])).toBe(false);
  });
});

describe("healthScore", () => {
  const base: HealthSignals = {
    now, paidAt: ago(3), renewsAt: ahead(27), priceStepAtRenewal: true, lastActiveAt: ago(3), logins30d: 2, readySincePaid: 22, keptSincePaid: 0, kept14d: 0,
    coachUses30d: 0, studioUses30d: 0, bonusViews30d: 0, emailClicks30d: 2, replies30d: 0, billingViews7d: 0, cancelIntent30d: 0, paymentFailed30d: 0, pastDue: false,
    unsubscribed: false, deliveryShort: 1,
  };
  it("credits linked service without a login and flags high activity without service", () => {
    const quiet = { ...base, deliveryShort: 0, lastActiveAt: null, logins30d: 0, paidAt: ago(25), renewsAt: ahead(5), verifiedService: true };
    expect(healthScore(quiet).band).toBe("healthy");
    expect(healthScore({ ...quiet, pastDue: true }).band).not.toBe("healthy");
    const busy = { ...quiet, verifiedService: false, lastActiveAt: ago(0), logins30d: 50, replies30d: 4, studioUses30d: 2, renewsAt: ahead(15) };
    expect(healthScore(busy).band).toBe("watch");
    expect(healthScore(busy).reasons.map(x => x.code)).toContain("no_recent_value");
  });
  it("explains every lost point", () => {
    const h = healthScore(base);
    expect(h.reasons.map((r) => r.code)).toEqual(["nothing_kept", "delivery_short", "quiet_3d", "no_extras"]);
    expect(h.score).toBe(100 - 15 - 10 - 5 - 5);
    expect(h.band).toBe("watch");
  });
  it("cancel intent + payment failure = at risk; healthy users get credit", () => {
    expect(healthScore({ ...base, cancelIntent30d: 1, pastDue: true }).band).toBe("at_risk");
    const good = healthScore({ ...base, keptSincePaid: 4, kept14d: 4, lastActiveAt: ago(0.5), deliveryShort: 0, coachUses30d: 1, logins30d: 5 });
    expect(good.band).toBe("healthy");
    expect(good.score).toBe(100);
  });
  it("flags the renewal price step in the last week", () => {
    expect(healthScore({ ...base, renewsAt: ahead(5) }).reasons.some((r) => r.code === "renewal_price_step")).toBe(true);
  });
});

describe("niche", () => {
  it("spots Medicare/insurance and gives sourced wording facts", () => {
    expect(detectNiche("Medigap / Medicare supplement insurance")).toBe("insurance_health");
    expect(detectNiche("roofing contractor")).toBeNull();
    const ids = nicheFacts("insurance_health").map((f) => f.id);
    expect(ids).toContain("niche.medicare_wording");
    expect(ids).toContain("niche.meta_decides");
    expect(nicheFacts(null)).toEqual([]);
  });
});

describe("decideTouch", () => {
  const base: TouchState = {
    now, paidAt: ago(3), renewsAt: ahead(27), readySincePaid: 22, keptSincePaid: 0, lastActiveAt: ago(3), weekly: null, niche: "insurance_health",
    unsubscribed: false, testUser: false, repliedAt: null, mails: [{ at: ago(3), kind: "founder_note" }], touches: [], quietUntil: new Date("2026-12-02T00:00:00Z"),
  };
  it("does not chase inactive owners receiving verified service", () => {
    const quiet = { ...base, paidAt: ago(22), lastActiveAt: ago(20), niche: null, verifiedService: true };
    expect(decideTouch(quiet).candidates).toEqual([]);
    expect(decideTouch({ ...quiet, renewsAt: ahead(5) }).touch?.kind).toBe("renewal_recap");
  });
  it("picks the start-here touch when nothing was downloaded", () => {
    const d = decideTouch(base);
    expect(d.touch?.kind).toBe("start_here");
    expect(d.candidates.map((c) => c.kind)).toEqual(["start_here", "niche_help"]);
  });
  it("blocks within 48h of ANY email, before the quiet date, after an opt-out, and while the customer is talking to support", () => {
    expect(decideTouch({ ...base, mails: [{ at: ago(1), kind: "weekly_drop" }] }).blockedBy[0]).toMatch(/cooldown_48h/);
    expect(decideTouch({ ...base, now: new Date("2026-12-01T12:00:00Z"), paidAt: new Date("2026-11-30T12:00:00Z") }).blockedBy.join()).toMatch(/quiet_period/);
    expect(decideTouch({ ...base, unsubscribed: true }).touch).toBeNull();
    expect(decideTouch({ ...base, repliedAt: ago(1) }).touch).toBeNull();
    const d = decideTouch({ ...base, mails: [{ at: ago(1), kind: "x" }] });
    expect(d.nextAllowedAt?.getTime()).toBe(ago(1).getTime() + TOUCH_CAPS.cooldownMs);
  });
  it("max 2 touches a week, never the same one twice", () => {
    const touches = [{ key: "a", kind: "niche_help" as const, at: ago(5) }, { key: "b", kind: "weekly_ready" as const, at: ago(3) }];
    expect(decideTouch({ ...base, touches }).blockedBy).toContain("max_2_per_week");
    const sent = decideTouch({ ...base, touches: [{ key: `start:${base.paidAt?.toISOString().slice(0, 10)}`, kind: "start_here", at: ago(10) }] });
    expect(sent.touch?.kind).toBe("niche_help");
  });
  it("renewal recap 4-7 days before renewal comes first", () => {
    expect(decideTouch({ ...base, renewsAt: ahead(5) }).touch?.kind).toBe("renewal_recap");
  });
});

describe("decideBoost", () => {
  const base: BoostInput = { now, monthlyCredits: 1200, band: "watch", balance: 1200, keptSincePaid: 0, periodStart: ago(3), renewsAt: ahead(27), lastActiveAt: ago(3), weeklyShortFinal: false, boosts: [] };
  it("no moment, no boost", () => {
    expect(decideBoost(base).boost).toBeNull();
  });
  it("quiet week = 25% with a 14-day expiry", () => {
    const b = decideBoost({ ...base, lastActiveAt: ago(8) }).boost;
    expect(b).toMatchObject({ moment: "quiet_week", pct: 25, credits: 300 });
    expect(b?.expiresAt.getTime()).toBe(now.getTime() + BOOST_CAPS.expiryDays * D);
  });
  it("heavy user out of credits = 50%", () => {
    expect(decideBoost({ ...base, keptSincePaid: 30, balance: 50 }).boost).toMatchObject({ moment: "heavy_user_limit", pct: 50, credits: 600 });
  });
  it("one boost per 14 days; at most 100% per billing month", () => {
    expect(decideBoost({ ...base, lastActiveAt: ago(8), boosts: [{ at: ago(5), pct: 25, moment: "weekly_short" }] }).boost).toBeNull();
    const capped = decideBoost({ ...base, lastActiveAt: ago(8), boosts: [{ at: ago(20), pct: 100, moment: "heavy_user_limit" as const }], periodStart: ago(25) });
    expect(capped.boost).toBeNull();
    expect(capped.why).toMatch(/cap/);
  });
  it("idempotency key is per workspace + moment + billing month", () => {
    const b = decideBoost({ ...base, renewsAt: ahead(5) }).boost;
    expect(b?.moment).toBe("pre_renewal");
    expect(boostRef("ws1", b?.key ?? "")).toBe(`ssboost:ws1:pre_renewal:${base.periodStart.toISOString().slice(0, 10)}`);
  });
});

describe("boost executor rules", async () => {
  const { boostRequestAllowed, boostNote, parseBoostNote } = await import("../boost");
  const { boostUnused } = await import("../../credits");
  const req = { workspaceId: "ws", key: "quiet_week:2026-11-30", moment: "quiet_week" as const, pct: 25, credits: 300, expiresAt: ahead(14) };
  const x = { now, paying: true, monthlyCredits: 1200, periodStart: ago(3), grants: [] as { at: Date; credits: number }[] };
  it("accepts an exact, in-cap request", () => {
    expect(boostRequestAllowed(req, x)).toEqual({ ok: true });
  });
  it("refuses wrong amounts, non-payers, long expiry, too-soon and over-cap boosts", () => {
    expect(boostRequestAllowed({ ...req, credits: 301 }, x).ok).toBe(false);
    expect(boostRequestAllowed({ ...req, pct: 30, credits: 360 }, x).ok).toBe(false);
    expect(boostRequestAllowed(req, { ...x, paying: false }).ok).toBe(false);
    expect(boostRequestAllowed({ ...req, expiresAt: ahead(30) }, x).ok).toBe(false);
    expect(boostRequestAllowed(req, { ...x, grants: [{ at: ago(5), credits: 300 }] }).ok).toBe(false);
    expect(boostRequestAllowed({ ...req, pct: 50, credits: 600 }, { ...x, periodStart: ago(29), grants: [{ at: ago(20), credits: 900 }] }).ok).toBe(false);
  });
  it("note round-trips (ledger notes are matched in queries)", () => {
    expect(boostNote(50, "pre_renewal")).toBe("success boost (50% of plan, pre_renewal)");
    expect(parseBoostNote(boostNote(50, "pre_renewal"))).toEqual({ pct: 50, moment: "pre_renewal" });
    expect(parseBoostNote("plan credits (1200)")).toBeNull();
  });
  it("expiry removes only the unused remainder, never more than the balance", () => {
    expect(boostUnused(600, 0, 1800)).toBe(600);
    expect(boostUnused(600, 250, 1550)).toBe(350);
    expect(boostUnused(600, 900, 900)).toBe(0);
    expect(boostUnused(600, -50, 1800)).toBe(600); // net refunds never grow the boost
    expect(boostUnused(600, 0, 100)).toBe(100);
  });
});
