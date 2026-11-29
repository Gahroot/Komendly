import { describe, expect, it } from "vitest";
import {
  breachAlert, breachAlerted, buildCaseStudies, CLOCK_NOT_STARTED, CONNECTING_LINE, cancelSaveDue, firstWinDue, firstWinNote, guaranteeBreach, journey, latestConsents, measureWindow, nudgeDue, nudgeNote,
  proofDayDue, proofWindow, resultsNote, signConsent, verifyConsent, RESULTS_EMPTY, type ConsentRow, type Measured, type ReportSnapshot,
} from "../proof";

const D = 86_400_000;
const T0 = new Date("2026-11-01T10:00:00Z");
const at = (d: number) => new Date(T0.getTime() + d * D);
const j0 = { paidAt: T0, metaAt: null, budgetAt: null, liveAt: null };

describe("journey", () => {
  it("states only what data shows", () => {
    const j = journey({ ...j0, now: at(2.5) });
    expect(j.steps.map((s) => s.done)).toEqual([true, false, false, false]);
    expect(j.day).toBeNull(); // the 7 days start at connect, not at payment
    expect(j.clockNote).toBe(CLOCK_NOT_STARTED);
    expect(j.need).toMatch(/Connect your Meta/);
    expect(j.overdue).toBe(false);
  });
  it("overdue after 7 days, done when live", () => {
    expect(journey({ ...j0, metaAt: at(1), budgetAt: at(2), now: at(8) }).overdue).toBe(false);
    expect(journey({ ...j0, metaAt: at(1), budgetAt: at(2), now: at(8.5) }).overdue).toBe(true);
    expect(journey({ ...j0, metaAt: at(1), now: at(3.5) }).day).toBe(3);
    const done = journey({ paidAt: T0, metaAt: at(1), budgetAt: at(2), liveAt: at(4), now: at(9) });
    expect(done.done).toBe(true);
    expect(done.overdue).toBe(false);
    expect(done.need).toBeNull();
  });
  it("surfaces a blocker only after budget", () => {
    expect(journey({ ...j0, metaAt: at(1), budgetAt: at(2), blockedReason: "Add a payment method in Meta.", now: at(3) }).need).toBe("Add a payment method in Meta.");
  });
});

describe("nudges", () => {
  it("24h then 72h for Meta, 72h for budget; max 3, one per step", () => {
    expect(nudgeDue(j0, [], at(0.5))).toBeNull();
    expect(nudgeDue(j0, [], at(1))).toBe("meta_24h");
    expect(nudgeDue(j0, ["meta_24h"], at(2))).toBeNull();
    expect(nudgeDue(j0, ["meta_24h"], at(3))).toBe("meta_72h");
    expect(nudgeDue({ ...j0, metaAt: at(1) }, ["meta_24h", "meta_72h"], at(3))).toBe("budget_72h");
    expect(nudgeDue({ ...j0, metaAt: at(1) }, ["a", "b", "c"], at(9))).toBeNull();
  });
  it("no nudge when live or not paid; copy has opt-out and no promises", () => {
    expect(nudgeDue({ ...j0, liveAt: at(2) }, [], at(5))).toBeNull();
    expect(nudgeDue({ ...j0, paidAt: null }, [], at(5))).toBeNull();
    const n = nudgeNote("meta_24h", { firstName: "Sam", teamUrl: "https://x/t", unsubscribeUrl: "https://x/u" });
    expect(n.text).toContain("Unsubscribe: https://x/u");
    expect(n.text).toContain("Hi Sam,");
  });
});

describe("first wins", () => {
  it("lead wins over live; only recent; once", () => {
    expect(firstWinDue({ liveAt: at(1), firstLeadAt: null, sent: [], now: at(2) })).toBe("ads_live");
    expect(firstWinDue({ liveAt: at(1), firstLeadAt: at(2), sent: [], now: at(3) })).toBe("first_lead");
    expect(firstWinDue({ liveAt: at(1), firstLeadAt: at(2), sent: ["first_lead"], now: at(3) })).toBeNull();
    expect(firstWinDue({ liveAt: at(1), firstLeadAt: null, sent: ["first_lead"], now: at(3) })).toBeNull();
    expect(firstWinDue({ liveAt: at(1), firstLeadAt: null, sent: [], now: at(30) })).toBeNull();
  });
  it("adds the referral line only when a link exists", () => {
    const base = { firstName: null, businessName: "Ace Plumbing", teamUrl: "t", unsubscribeUrl: "u" };
    expect(firstWinNote("first_lead", { ...base, referralUrl: "https://www.komendly.com/r/ace" }).text).toContain("referral link: https://www.komendly.com/r/ace");
    expect(firstWinNote("ads_live", { ...base, referralUrl: null }).text).not.toContain("referral");
  });
});

describe("measured results", () => {
  const days = (n: number, leadsPer: number) => Array.from({ length: n }, (_, i) => ({ day: new Date(T0.getTime() + i * D).toISOString().slice(0, 10), spendMinor: 1000, leads: leadsPer }));
  it("too early with thin evidence; no cost per lead", () => {
    const m = measureWindow({ from: "2026-11-01", to: "2026-11-14", currency: "USD", days: days(3, 1), leadsReceived: 3 });
    expect(m.tooEarly).toBe(true);
    expect(m.costPerLeadMinor).toBeNull();
    const text = resultsNote(14, m, { firstName: null, teamUrl: "t", links: { yes: "Y", no: "N" }, referralUrl: null, unsubscribeUrl: "u" }).text;
    expect(text).toContain("too early to tell");
  });
  it("enough evidence: measured numbers, cost per lead from stored rows only", () => {
    const m = measureWindow({ from: "2026-11-01", to: "2026-11-14", currency: "USD", days: days(14, 1), leadsReceived: 13 });
    expect(m).toMatchObject({ spendMinor: 14000, leadsMeta: 14, dataDays: 14, tooEarly: false, costPerLeadMinor: 1000 });
    const text = resultsNote(14, m, { firstName: "Al", teamUrl: "t", links: { yes: "https://y", no: "https://n" }, referralUrl: "https://r", unsubscribeUrl: "u" }).text;
    expect(text).toContain("$140");
    expect(text).toContain("measured");
    expect(text).toContain("May we use your results (and your business name) as a case study?");
    expect(text).toContain("https://y");
    expect(text).toContain("https://r");
  });
  it("ignores days outside the window; no data says so", () => {
    const m = measureWindow({ from: "2026-12-01", to: "2026-12-14", currency: "USD", days: days(5, 2), leadsReceived: 0 });
    expect(m.dataDays).toBe(0);
    expect(resultsNote(30, m, { firstName: null, teamUrl: "t", links: { yes: "Y", no: "N" }, referralUrl: "https://r", unsubscribeUrl: "u" }).text).not.toContain("https://r");
  });
  it("day 14 / 30 timing relative to ads live", () => {
    expect(proofDayDue({ liveAt: T0, sentDays: [], now: at(13) })).toBeNull();
    expect(proofDayDue({ liveAt: T0, sentDays: [], now: at(14) })).toBe(14);
    expect(proofDayDue({ liveAt: T0, sentDays: [14], now: at(20) })).toBeNull();
    expect(proofDayDue({ liveAt: T0, sentDays: [14], now: at(30) })).toBe(30);
    expect(proofDayDue({ liveAt: T0, sentDays: [], now: at(90) })).toBeNull();
    expect(proofDayDue({ liveAt: null, sentDays: [], now: at(20) })).toBeNull();
    expect(proofWindow(T0, at(14))).toEqual({ from: "2026-11-01", to: "2026-11-14" });
  });
});

describe("consent token", () => {
  it("round-trips, rejects tampering and expiry", () => {
    const e = Math.floor(at(10).getTime() / 1000);
    const t = signConsent({ u: "u1", w: "w1", a: "yes", k: "k1", e }, "s3cret");
    expect(verifyConsent(t, "s3cret", T0)).toMatchObject({ a: "yes", w: "w1" });
    expect(verifyConsent(t, "other", T0)).toBeNull();
    expect(verifyConsent(t, "s3cret", at(11))).toBeNull();
    expect(verifyConsent(`${t}x`, "s3cret", T0)).toBeNull();
    expect(verifyConsent(t, "", T0)).toBeNull();
  });
});

describe("case studies", () => {
  const m = (tooEarly: boolean): Measured => ({ from: "a", to: "b", currency: "USD", spendMinor: 100, leadsMeta: 5, leadsReceived: 5, costPerLeadMinor: 20, dataDays: 14, tooEarly });
  const rep = (id: string, ws: string, tooEarly = false): ReportSnapshot => ({ id, workspaceId: ws, day: 14, businessName: "Ace", createdAt: T0, measured: m(tooEarly) });
  const c = (ws: string, answer: "yes" | "no", key: string, d: number): ConsentRow => ({ workspaceId: ws, answer, key, at: at(d) });
  it("empty without consent: nothing is invented", () => {
    expect(buildCaseStudies([], [rep("r1", "w1")])).toEqual([]);
    expect(RESULTS_EMPTY).toContain("will appear here as they're measured");
  });
  it("only yes, latest answer wins, snapshot must match workspace", () => {
    expect(buildCaseStudies([c("w1", "yes", "r1", 1)], [rep("r1", "w1")])).toHaveLength(1);
    expect(buildCaseStudies([c("w1", "yes", "r1", 1), c("w1", "no", "r1", 2)], [rep("r1", "w1")])).toEqual([]);
    expect(latestConsents([c("w1", "no", "r1", 1), c("w1", "yes", "r1", 2)])[0].answer).toBe("yes");
    expect(buildCaseStudies([c("w2", "yes", "r1", 1)], [rep("r1", "w1")])).toEqual([]);
  });
  it("too-early snapshots are not public but visible to admin", () => {
    expect(buildCaseStudies([c("w1", "yes", "r1", 1)], [rep("r1", "w1", true)])).toEqual([]);
    expect(buildCaseStudies([c("w1", "yes", "r1", 1)], [rep("r1", "w1", true)], { includeTooEarly: true })).toHaveLength(1);
  });
});

describe("cancel save", () => {
  const base = { openedAt: T0, now: new Date(T0.getTime() + 30 * 60_000), plan: "autopilot", active: true, recentPaymentFailure: false, sentWithinDays: false };
  it("within an hour-ish window, once, honest plans only", () => {
    expect(cancelSaveDue(base)).toBe(true);
    expect(cancelSaveDue({ ...base, now: new Date(T0.getTime() + 5 * 60_000) })).toBe(false);
    expect(cancelSaveDue({ ...base, now: at(1) })).toBe(false);
    expect(cancelSaveDue({ ...base, sentWithinDays: true })).toBe(false);
    expect(cancelSaveDue({ ...base, recentPaymentFailure: true })).toBe(false);
    expect(cancelSaveDue({ ...base, plan: "starter" })).toBe(false);
    expect(cancelSaveDue({ ...base, plan: "ad_department" })).toBe(true);
  });
});

describe("guarantee", () => {
  it("flags only paid >7 days with no live ads, with the cause", () => {
    expect(guaranteeBreach({ ...j0, now: at(30) })).toBeNull(); // never connected: the clock hasn't started
    expect(guaranteeBreach({ ...j0, metaAt: at(1), now: at(8) })).toBeNull();
    expect(guaranteeBreach({ ...j0, metaAt: at(1), now: at(10) })).toMatchObject({ cause: "budget_not_set", daysLate: 2, daysSinceStart: 9 });
    expect(guaranteeBreach({ ...j0, metaAt: at(1), budgetAt: at(2), now: at(9) })?.cause).toBe("not_live");
    expect(guaranteeBreach({ ...j0, liveAt: at(3), now: at(30) })).toBeNull();
    expect(guaranteeBreach({ ...j0, paidAt: null, now: at(30) })).toBeNull();
  });
  it("alert says nothing is auto-refunded", () => {
    const b = guaranteeBreach({ ...j0, metaAt: at(1), now: at(10) })!;
    expect(breachAlert({ workspaceId: "w1", businessName: "Ace", ownerEmail: "a@b.c", breach: b, adminUrl: "u" }).text).toContain("nothing is refunded automatically");
  });
});

describe("partner access pending (RF-025/026)", () => {
  const pend = { ...j0, partnerRequestedAt: at(1) };
  it("team page: we're connecting, nothing needed from the owner, clock running from the request", () => {
    const j = journey({ ...pend, now: at(2.5) });
    expect(j.line).toBe(CONNECTING_LINE);
    expect(j.need).toBeNull();
    expect(j.day).toBe(2);
    expect(j.clockNote).toBeNull();
  });
  it("no connect nudges once requested, nor while we pick the account", () => {
    expect(nudgeDue(pend, [], at(1.5))).toBeNull();
    expect(nudgeDue(pend, ["meta_24h"], at(4))).toBeNull();
    expect(nudgeDue({ ...j0, metaAt: at(2), accountPicked: false }, [], at(4))).toBeNull();
    expect(nudgeDue({ ...j0, metaAt: at(2), accountPicked: true }, [], at(4))).toBe("budget_72h");
  });
  it("breach while connecting is on our side; earliest of request and connect starts the clock", () => {
    const b = guaranteeBreach({ ...pend, now: at(9) })!;
    expect(b.cause).toBe("partner_pending");
    expect(breachAlert({ workspaceId: "w", businessName: "Ace", ownerEmail: "a@b.c", breach: b, adminUrl: "u" }).text).toContain("our side");
    expect(guaranteeBreach({ ...pend, metaAt: at(5), accountPicked: false, now: at(9) })?.cause).toBe("account_not_picked");
    expect(guaranteeBreach({ ...pend, metaAt: at(5), budgetAt: at(6), now: at(9) })?.startedAt).toBe(at(1).toISOString());
  });
  it("alerts once per breach: a later breach on our side alerts again", () => {
    const first = guaranteeBreach({ ...pend, metaAt: at(5), now: at(9) })!; // budget_not_set (customer)
    const later = guaranteeBreach({ ...pend, metaAt: at(5), budgetAt: at(9.5), now: at(10) })!; // not_live (ours)
    const sent = [{ cause: first.cause, key: first.key }];
    expect(breachAlerted(first, sent)).toBe(true);
    expect(breachAlerted(later, sent)).toBe(false);
    expect(breachAlerted(later, [{ cause: "not_live" }])).toBe(true); // old rows without a key
  });
  it("connect nudge no longer promises two minutes", () => {
    expect(nudgeNote("meta_24h", { firstName: null, teamUrl: "t", unsubscribeUrl: "u" }).text).not.toMatch(/two minutes/);
  });
});

describe("partner request rows", () => {
  it("only a request with our Business ID counts as 'access given'; earliest wins", async () => {
    const { partnerRequestedAt, partnerAccountPicked } = await import("../proof");
    expect(partnerRequestedAt([{ props: { businessId: null }, createdAt: at(1) }])).toBeNull();
    expect(partnerRequestedAt([{ props: { businessId: "123" }, createdAt: at(3) }, { props: { businessId: "123" }, createdAt: at(2) }])).toEqual(at(2));
    expect(partnerAccountPicked({ viaPartner: true, adAccountId: null, pageId: "p" })).toBe(false);
    expect(partnerAccountPicked({ viaPartner: false, adAccountId: null, pageId: null })).toBe(true);
  });
});
