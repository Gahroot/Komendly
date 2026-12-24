import { describe, expect, it } from "vitest";
import { governorCheck, governorTick, governorVerdict, NO_POSITIVE_LIMIT } from "../src/governor";
import { autoPauseReason, MAX_BOUNCE_RATE } from "../../src/lib/ads/outbound/policy";
import { nextVolume } from "../src/autoscale";
import { fakeDb } from "./fakes";

const clean = { complaints: 0, sends7d: 500, bounces7d: 5, sendsSinceCopy: 500, positiveSinceCopy: 0 };
const now = new Date("2026-12-01T15:00:00Z");

/** A db stuck at 2,400 sends with no positive reply; KlyDecision rows kept in memory. */
function govDb() {
  const rows: Array<{ id: string; data: Record<string, unknown> }> = [];
  return Object.assign(fakeDb({
    klyArm: { findMany: () => [{ createdAt: new Date("2026-11-21T00:00:00Z"), content: { template: "x" } }] },
    outboundSend: { count: (a) => ((a as { where: { complained?: boolean; bounced?: boolean } }).where.complained || (a as { where: { bounced?: boolean } }).where.bounced ? 0 : 2400) },
    outboundLead: { count: () => 0 },
    klyDecision: {
      findFirst: () => rows[rows.length - 1] ?? null,
      create: (a) => (rows.push({ id: `D${rows.length}`, data: (a as { data: { data: Record<string, unknown> } }).data.data }), {}),
      update: (a) => {
        const x = a as { where: { id: string }; data: { data: Record<string, unknown> } };
        const r = rows.find((r) => r.id === x.where.id);
        if (r) r.data = x.data.data;
        return r;
      },
    },
  }), { rows });
}

describe("hard-rule governors", () => {
  it("bounce limit is 2%", () => {
    expect(MAX_BOUNCE_RATE).toBe(0.02);
    expect(governorVerdict(clean)).toBeNull(); // 1.0%
    expect(governorVerdict({ ...clean, bounces7d: 10 })).toBeNull(); // exactly 2%
    expect(governorVerdict({ ...clean, bounces7d: 11 })?.rule).toBe("bounce");
    const ok = { bounced: false, complained: false };
    const b = { bounced: true, complained: false };
    const spread = (n: number) => Array.from({ length: 100 }, (_, i) => (i % 30 === 10 && i / 30 < n ? b : ok));
    expect(autoPauseReason(spread(3))).toMatch(/bounce rate 3\.0%/);
    expect(autoPauseReason(spread(2))).toBeNull();
    expect(nextVolume(100, 200, { sends: 100, bounces: 3, complaints: 0, replyRate: 0, baselineReplyRate: 0 }).volume).toBe(50);
  });
  it("any spam complaint stops all sending", () => {
    expect(governorVerdict({ ...clean, complaints: 1 })?.rule).toBe("complaint");
  });
  it("2,000 sends with no positive reply stops; one positive reply keeps going", () => {
    expect(governorVerdict({ ...clean, sendsSinceCopy: NO_POSITIVE_LIMIT - 1 })).toBeNull();
    expect(governorVerdict({ ...clean, sendsSinceCopy: NO_POSITIVE_LIMIT })?.rule).toBe("no_positive");
    expect(governorVerdict({ ...clean, sendsSinceCopy: 5000, positiveSinceCopy: 1 })).toBeNull();
  });
  it("logs to KlyDecision and alerts once, saying the message needs rewriting", async () => {
    const alerts: Array<{ subject: string; text: string }> = [];
    const alert = async (subject: string, text: string) => void alerts.push({ subject, text });
    const f = govDb();
    const r = await governorCheck(f.db, alert, now, {});
    expect(r).toMatch(/needs rewriting/);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.subject).toMatch(/needs rewriting/);
    const created = f.of("klyDecision", "create")[0] as { data: { kind: string; data: { rule: string } } };
    expect(created.data.kind).toBe("governor");
    expect(created.data.data.rule).toBe("no_positive");
    // Still stopped next tick, but no second alert.
    expect(await governorCheck(f.db, alert, now, {})).toMatch(/needs rewriting/);
    expect(alerts).toHaveLength(1);
  });
  it("RF-034: a failed governor alert is retried next tick, then marked done", async () => {
    const f = govDb();
    let fail = true;
    const sent: string[] = [];
    const alert = async (subject: string) => {
      if (fail) throw new Error("smtp down");
      sent.push(subject);
    };
    expect(await governorCheck(f.db, alert, now, {})).toMatch(/needs rewriting/);
    expect(f.rows).toHaveLength(1);
    expect(f.rows[0]?.data.alerted).toBe(false);
    fail = false;
    await governorCheck(f.db, alert, now, {});
    expect(sent).toHaveLength(1);
    expect(f.rows[0]?.data.alerted).toBe(true);
    await governorCheck(f.db, alert, now, {});
    expect(sent).toHaveLength(1);
    expect(f.rows).toHaveLength(1);
  });
  it("RF-031: the stop carries a heartbeat line with the count, the start and the exact resume step", async () => {
    const g = await governorTick(govDb().db, async () => undefined, now, {});
    expect(g?.status).toMatch(/^stopped: no positive reply in 2400 sends since 2026-11-21; to resume: rewrite the cold email .*KLY_GOVERNOR_RESUME_AFTER/);
  });
  it("KLY_GOVERNOR_RESUME_AFTER restarts the count", async () => {
    const f = fakeDb({ klyArm: { findMany: () => [] }, outboundSend: { count: (a) => ((a as { where: { sentAt: { gte: Date } } }).where.sentAt.gte >= new Date("2026-12-01T00:00:00Z") ? 0 : 9999) } });
    expect(await governorCheck(f.db, async () => undefined, now, { KLY_GOVERNOR_RESUME_AFTER: "2026-12-01T00:00:00Z" })).toBeNull();
  });
});

import { buildOutboundEmail, checkOutboundEmail, NOLAN_COPY } from "../../src/lib/ads/outbound/copy";
describe("identity, opt-out and attribution in every cold email", () => {
  it("founder variants are openly from Komendly, and carry the opt-out (utm_source=outbound is tested in src/lib/kly/__tests__/claim.test.ts)", () => {
    const base = { businessName: "Denver Gutter Co", city: "Denver, CO", niche: "gutter installers", senderName: "Ozzy at Komendly", claimUrl: "https://www.komendly.com/g/abcdefghijklmnopqrstuv", unsubscribeUrl: "https://www.komendly.com/u/abc", postalAddress: "2211 Cole St, Birmingham, MI 48009" };
    for (const v of NOLAN_COPY) {
      const ctx = { ...base, step: (v.dimension === "body" ? 1 : 2) as 1 | 2, variant: { [v.dimension]: v.template } };
      const e = buildOutboundEmail(ctx);
      expect(checkOutboundEmail(e, ctx), v.key).toBeNull();
      expect(e.text).toContain("Komendly");
      expect(e.text).toContain(base.unsubscribeUrl);
      expect(e.text).toMatch(/Reply "stop"/);
    }
  });
});

describe("the store message is judged on its own (21 Dec 2026)", () => {
  // Real situation: 2,680 cold sends in the window, 1 positive reply (a referral to a colleague, sent AGENCY copy), 1,173+ store-copy sends and none positive.
  const base = { ...clean, sendsSinceCopy: 2680, positiveSinceCopy: 1 };
  it("stops when the online-store copy has 2,000 sends and no positive reply, even if another copy got one", () => {
    expect(governorVerdict(base)).toBeNull();
    expect(governorVerdict({ ...base, copySends: NO_POSITIVE_LIMIT - 1, copyPositive: 0 })).toBeNull();
    const v = governorVerdict({ ...base, copySends: NO_POSITIVE_LIMIT, copyPositive: 0 });
    expect(v?.rule).toBe("no_positive");
    expect(v?.reason).toMatch(/online-store copy/);
  });
  it("keeps going when a lead that got the store copy replied positively, or when there is no store copy in the window", () => {
    expect(governorVerdict({ ...base, copySends: 5000, copyPositive: 1 })).toBeNull();
    expect(governorVerdict({ ...base, copySends: undefined, copyPositive: undefined })).toBeNull();
  });
  it("governorStats counts only sends that used online-audience body arms, and positives only from leads sent them", async () => {
    const f = fakeDb({
      klyArm: { findMany: () => [{ id: "S1", createdAt: new Date("2026-12-17T20:46:33Z"), content: { audience: "online", template: "x" } }, { id: "A1", createdAt: new Date("2026-11-26T00:00:00Z"), content: { audience: "agency", template: "x" } }] },
      outboundSend: {
        count: (a) => {
          const w = (a as { where: { lead?: { armIds: { hasSome: string[] } }; complained?: boolean; bounced?: boolean } }).where;
          return w.complained || w.bounced ? 0 : w.lead?.armIds.hasSome.join() === "S1" ? 2100 : 2680; // by lead, so follow-ups count
        },
      },
      outboundLead: {
        count: (a) => {
          const w = (a as { where: { armIds?: { hasSome: string[] }; sends?: { some?: unknown } } }).where;
          if (w.armIds?.hasSome.join() === "S1") {
            expect(w.sends?.some).toBeTruthy();
            return 0; // L1 (the one positive) was not sent store copy
          }
          return 1;
        },
      },
    });
    const { governorStats } = await import("../src/governor");
    const stats = await governorStats(f.db, now, {});
    expect(stats.sendsSinceCopy).toBe(2680);
    expect(stats.positiveSinceCopy).toBe(1);
    expect(stats.copySends).toBe(2100);
    expect(stats.copyPositive).toBe(0); // L1 (the one positive) was not sent store copy
    expect(governorVerdict(stats)?.rule).toBe("no_positive");
  });
  it("governorStats runs independent queries concurrently", async () => {
    let active = 0;
    let maxActive = 0;
    const wait = async <T,>(v: T): Promise<T> => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      return v;
    };
    const f = fakeDb({
      klyArm: { findMany: () => wait([{ id: "S1", createdAt: new Date("2026-12-17T20:46:33Z"), content: { audience: "online", template: "x" } }]) },
      outboundSend: { count: () => wait(10), findMany: () => wait([]) },
      outboundLead: { count: () => wait(1), findMany: () => wait([{ id: "L1" }]) },
    });
    const { governorStats } = await import("../src/governor");
    await governorStats(f.db, now, {});
    expect(maxActive).toBeGreaterThanOrEqual(4);
  });
});
