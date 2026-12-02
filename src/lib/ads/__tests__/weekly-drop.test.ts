import { describe, expect, it } from "vitest";
import {
  isAdDepartment, isoWeekKey, weeklyAttempts, weeklyAvoidList, weeklyAwarenessMix, weeklyDropDecision, weeklyDropEmailCopy, weeklyDropFailedEmailCopy, weeklyEmailPath, weeklyEmailStage, weeklyDropTitle,
  weeklyFailState, weeklyRetryCheck, weeklyRetryDue, WEEKLY_FAIL_COPY,
} from "../weekly-drop";

// 2026-11-16 is a Monday. 13:00Z = 08:00 New York (EST), 15:00Z = 10:00.
const MON_8 = new Date("2026-11-16T13:00:00Z");
const MON_10 = new Date("2026-11-16T15:00:00Z");
const base = { enabled: true, subscribed: true, tz: null };

describe("weekly drop schedule", () => {
  it("keys ISO weeks in the local zone", () => {
    expect(isoWeekKey(MON_10)).toBe("2026-W47");
    expect(isoWeekKey(new Date("2026-11-16T03:00:00Z"))).toBe("2026-W46"); // still Sunday night in New York
    expect(isoWeekKey(new Date("2027-01-01T17:00:00Z"))).toBe("2026-W53");
  });
  it("first drop right away, then Monday 9am, once per week", () => {
    expect(weeklyDropDecision({ ...base, now: MON_8, weeksDone: [] })).toMatchObject({ due: true, reason: "first_drop" });
    expect(weeklyDropDecision({ ...base, now: MON_8, weeksDone: ["2026-W46"] })).toMatchObject({ due: false, reason: "before_monday_9am" });
    expect(weeklyDropDecision({ ...base, now: MON_10, weeksDone: ["2026-W46"] })).toMatchObject({ due: true, week: "2026-W47", reason: "monday" });
    expect(weeklyDropDecision({ ...base, now: MON_10, weeksDone: ["2026-W46", "2026-W47"] })).toMatchObject({ due: false, reason: "already_this_week" });
  });
  it("kill switch and plan gate", () => {
    expect(weeklyDropDecision({ ...base, enabled: false, now: MON_10, weeksDone: [] }).due).toBe(false);
    expect(weeklyDropDecision({ ...base, subscribed: false, now: MON_10, weeksDone: [] }).due).toBe(false);
    expect(isAdDepartment({ adsPlan: "ad_department", subscriptionStatus: "trialing" })).toBe(true);
    expect(isAdDepartment({ adsPlan: "ad_department", subscriptionStatus: "canceled" })).toBe(false);
    expect(isAdDepartment({ adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: new Date() })).toBe(false);
    expect(isAdDepartment({ adsPlan: "growth", subscriptionStatus: "active" })).toBe(false);
  });
});

describe("weekly drop content", () => {
  it("dedupes earlier angles/headlines, newest first", () => {
    expect(weeklyAvoidList([{ angle: "Morning rush", headline: "Coffee in 2 min" }, { angle: "morning  rush", headline: "coffee in 2 min" }, { angle: null, headline: "Gift it" }, { headline: "" }])).toEqual(["Morning rush | Coffee in 2 min", "Gift it"]);
    expect(weeklyAvoidList(Array.from({ length: 50 }, (_, i) => ({ headline: `h${i}` })), 3)).toEqual(["h0", "h1", "h2"]);
  });
  it("rotates awareness mixes of 5", () => {
    for (let i = 0; i < 4; i++) expect(Object.values(weeklyAwarenessMix(i)).reduce((a, b) => a + (b ?? 0), 0)).toBe(5);
    expect(weeklyAwarenessMix(0)).not.toEqual(weeklyAwarenessMix(1));
  });
  it("titles and copy", () => {
    expect(weeklyDropTitle(new Date("2026-11-17T15:00:00Z"))).toBe("Weekly Drop · Nov 17");
    const c = weeklyDropEmailCopy({ firstName: "Ana", brandName: "Brew", ready: 6 });
    expect(c.subject).toBe("Your new ads are ready");
    expect(c.paragraphs.join(" ")).not.toContain("video");
    expect(c.paragraphs.join(" ")).not.toContain("focus:");
    const v = weeklyDropEmailCopy({ firstName: "Ana", brandName: "Brew", ready: 6, focus: "push the Black Friday sale", videoReady: true });
    expect(v.subject).toBe("Your new ads and video are ready");
    expect(v.paragraphs).toContain("This week's focus: push the Black Friday sale");
    expect(v.paragraphs.join(" ")).toContain("Monday video");
  });
});

describe("Monday email stages", () => {
  const copy = (stage: "first" | "download" | "swap") => weeklyDropEmailCopy({ firstName: "Ana", brandName: "Brew", ready: 6, stage });
  it("first drop, last week not downloaded, last week downloaded", () => {
    expect(weeklyEmailStage({ priorDrops: 0 })).toBe("first");
    expect(weeklyEmailStage({ priorDrops: 0, lastWeekDownloaded: true })).toBe("first");
    expect(weeklyEmailStage({ priorDrops: 3, lastWeekDownloaded: false })).toBe("download");
    expect(weeklyEmailStage({ priorDrops: 3 })).toBe("download");
    expect(weeklyEmailStage({ priorDrops: 3, lastWeekDownloaded: true })).toBe("swap");
  });
  it("first: 'Your first ads are ready', download then post with the guide; no swap", () => {
    const c = copy("first");
    expect(c.subject).toBe("Your first ads are ready");
    expect(c.paragraphs.join(" ")).toMatch(/download the ones you like, then post them/);
    expect(c.paragraphs.join(" ")).not.toMatch(/swap|turn off/i);
  });
  it("not downloaded: leads with 'Download one and post it', no swap", () => {
    const c = copy("download");
    expect(c.ctaLabel).toBe("Download one and post it");
    expect(c.paragraphs.join(" ")).toContain("Download one and post it");
    expect(c.paragraphs.join(" ")).not.toMatch(/swap|turn off|Ad Coach/i);
  });
  it("downloaded: the swap, titled without an unmeasured time claim, same title as the dashboard card", async () => {
    const { WEEKLY_SWAP_TITLE } = await import("../launch-guide");
    const c = copy("swap");
    expect(WEEKLY_SWAP_TITLE).toBe("Your Monday swap");
    expect(c.paragraphs.join(" ")).toContain(`${WEEKLY_SWAP_TITLE}: upload last week's Ads Manager results`);
  });
  it("no unmeasured time claim or promise in any stage", () => {
    for (const st of ["first", "download", "swap"] as const) {
      const c = copy(st);
      expect(`${c.subject} ${c.preheader} ${c.paragraphs.join(" ")} ${c.ctaLabel}`).not.toMatch(/\d-?\s?minutes?|unlimited|one-click|guarantee/i);
    }
  });
  it("button: guide for first/download, plain pack for the swap; unknown = never the swap", () => {
    expect(weeklyEmailPath("r1", "first")).toBe("/ads/runs/r1#launch-guide");
    expect(weeklyEmailPath("r1", "download")).toBe("/ads/runs/r1#launch-guide");
    expect(weeklyEmailPath("r1", "swap")).toBe("/ads/runs/r1");
    expect(weeklyDropEmailCopy({ firstName: null, brandName: null, ready: 1 }).paragraphs.join(" ")).not.toMatch(/swap/i);
  });
});

describe("autopilot schedule", () => {
  it("honours a custom day/hour and catches up later in the week", () => {
    const wed = { ...base, weeksDone: ["2026-W46"], dayOfWeek: 3, hour: 14 };
    expect(weeklyDropDecision({ ...wed, now: MON_10 })).toMatchObject({ due: false, reason: "before_drop_time" });
    expect(weeklyDropDecision({ ...wed, now: new Date("2026-11-18T18:00:00Z") })).toMatchObject({ due: false, reason: "before_drop_time" }); // Wed 13:00 NY
    expect(weeklyDropDecision({ ...wed, now: new Date("2026-11-18T19:00:00Z") })).toMatchObject({ due: true }); // Wed 14:00 NY
    expect(weeklyDropDecision({ ...wed, now: new Date("2026-11-20T19:00:00Z") })).toMatchObject({ due: true }); // Friday catch-up
  });
});

describe("failed drop retry (RF-028)", () => {
  const W = "2026-W47";
  const ev = (p: Record<string, unknown>) => ({ props: { week: W, ...p } });
  const failed = { status: "failed", ready: 0 };
  it("first failure: one automatic retry, shown as retrying", () => {
    const a = weeklyAttempts([ev({ runId: "r1" }), { props: { week: "2026-W46", runId: "old" } }], W);
    expect(a).toHaveLength(1);
    expect(weeklyRetryDue(a, { r1: failed })).toBe("auto_retry");
    expect(weeklyFailState(a, { r1: failed })).toBe("retrying");
  });
  it("no retry while running, when ads are ready, or for a cost-cap skip", () => {
    const a = weeklyAttempts([ev({ runId: "r1" })], W);
    expect(weeklyRetryDue(a, { r1: { status: "generating", ready: 0 } })).toBeNull();
    expect(weeklyRetryDue(a, { r1: { status: "partial", ready: 2 } })).toBeNull();
    expect(weeklyFailState(a, { r1: { status: "partial", ready: 2 } })).toBeNull();
    expect(weeklyRetryDue(weeklyAttempts([ev({ skipped: "over cost cap" })], W), {})).toBeNull();
  });
  it("after the auto retry fails: owner may try once, then it's final", () => {
    const two = weeklyAttempts([ev({ runId: "r1" }), ev({ runId: "r2", trigger: "auto_retry" })], W);
    const runs = { r1: failed, r2: failed };
    expect(weeklyRetryDue(two, runs)).toBeNull();
    expect(weeklyFailState(two, runs)).toBe("failed_can_try");
    expect(weeklyRetryCheck(two, runs, "owner")).toEqual({ ok: true });
    const asked = weeklyAttempts([ev({ runId: "r1" }), ev({ runId: "r2", trigger: "auto_retry" }), ev({ trigger: "owner", requested: true })], W);
    expect(weeklyRetryDue(asked, runs)).toBe("owner");
    expect(weeklyFailState(asked, runs)).toBe("retrying");
    expect(weeklyRetryCheck(asked, runs, "owner")).toEqual({ ok: false, reason: "already_tried" });
    const made = weeklyAttempts([ev({ runId: "r1" }), ev({ runId: "r2", trigger: "auto_retry" }), ev({ trigger: "owner", requested: true }), ev({ runId: "r3", trigger: "owner" })], W);
    expect(weeklyRetryDue(made, { ...runs, r3: failed })).toBeNull();
    expect(weeklyFailState(made, { ...runs, r3: failed })).toBe("failed_final");
  });
  it("plain copy, no 'one-click', no promises", () => {
    const all = [...Object.values(WEEKLY_FAIL_COPY), ...weeklyDropFailedEmailCopy({ firstName: "Sam", canTry: true }).paragraphs].join(" ");
    expect(all).toMatch(/didn't come out/);
    expect(all).not.toMatch(/one-click|guarantee|leads|sales/i);
  });
});
