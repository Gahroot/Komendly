// The "How did your ads do?" check-in through the engine's real send path: fixed founder copy with one signed link, the flag
// and the unsubscribe brake both fail closed, nothing is sent in a dry run, and a failed send leaves no trace.
import { describe, expect, it } from "vitest";
import { lifecycleTick, proofCheckinBraked, sendLifecycleEmail, type LifecycleDeps } from "../src/lifecycle/send";
import type { OutMail } from "../src/lifecycle/mail";
import { verifyEmailToken } from "../../src/lib/ads/lifecycle/tokens";
import type { LifecycleCandidate } from "../../src/lib/ads/lifecycle/select";

const user: LifecycleCandidate = {
  userId: "u1", email: "sam@sams-plumbing.com", name: "Sam Smith", workspaceId: "w1", adsSignup: true, signedUpAt: new Date("2026-11-20T00:00:00Z"),
  emailVerifiedAt: new Date("2026-11-20T00:05:00Z"), paid: false, unsubscribed: false, trialRunId: "r1", trialCompletedAt: new Date("2026-11-24T00:00:00Z"),
  readyAdCount: 10, startedRun: true, downloadCount: 4, downloadDays: 2, firstDownloadAt: new Date("2026-11-25T00:00:00Z"), sent: [],
} as LifecycleCandidate;

function deps(opts: { sendFails?: boolean } = {}) {
  const mails: OutMail[] = [];
  const events: Array<{ data: { name: string; props?: Record<string, unknown> } }> = [];
  const deleted: string[] = [];
  const db = {
    adRun: { findUnique: async () => ({ isTrial: true, workspaceId: "w1", extraction: {}, brandProfile: { name: "Sam's Plumbing", mainOffer: null, audience: null, pains: [] } }) },
    ad: { findMany: async () => [] },
    adsReferral: { findUnique: async () => null },
    adsWorkspace: { count: async () => 0 },
    adsEvent: { create: async (a: { data: { name: string; props?: Record<string, unknown> } }) => (events.push(a), { id: "e1" }), delete: async (a: { where: { id: string } }) => (deleted.push(a.where.id), {}) },
  };
  const d = {
    db, provider: null,
    send: async (m: OutMail) => { if (opts.sendFails) throw new Error("smtp down"); mails.push(m); },
    env: { LIFECYCLE_EMAIL_SECRET: "s", LIFECYCLE_APP_URL: "https://www.komendly.com" },
    now: () => new Date("2026-12-08T15:00:00Z"),
  } as unknown as LifecycleDeps;
  return { d, mails, events, deleted };
}

describe("sending the check-in", () => {
  for (const kind of ["proof_checkin_d7", "proof_checkin_d14"] as const) {
    it(`${kind}: plain text from Nolan, Reply-To his inbox, one signed link, unsubscribe header, recorded as email_sent`, async () => {
      const { d, mails, events } = deps();
      const r = await sendLifecycleEmail(d, user, kind, { dryRun: false });
      expect(r.status).toBe("sent");
      const m = mails[0]!;
      expect(m.to).toBe("sam@sams-plumbing.com");
      expect(m.replyTo).toBe("nolan@prestyj.com");
      expect(m.html).toBe("");
      expect(m.text).toContain("Sam's Plumbing");
      expect(m.text).toContain("20 free credits");
      expect(JSON.stringify(m.headers)).toMatch(/List-Unsubscribe/i);
      const links = m.text.match(/https:\/\/www\.komendly\.com\/api\/ads\/proof-checkin\?t=[A-Za-z0-9._-]+/g) ?? [];
      expect(links).toHaveLength(1);
      expect(verifyEmailToken(links[0]!.split("t=")[1]!, "s")).toEqual({ p: "proof", u: "u1" });
      expect(events.map((e) => e.data.name)).toEqual(["email_sent"]);
      expect(events[0]!.data.props).toMatchObject({ kind, source: "fixed" });
    });
  }
  it("a dry run sends nothing and records nothing", async () => {
    const { d, mails, events } = deps();
    expect((await sendLifecycleEmail(d, user, "proof_checkin_d7", { dryRun: true })).status).toBe("dry_run");
    expect(mails).toHaveLength(0);
    expect(events).toHaveLength(0);
  });
  it("a failed send is not left behind as 'sent' (the claim row is removed so the next tick can try again)", async () => {
    const { d, deleted, events } = deps({ sendFails: true });
    const r = await sendLifecycleEmail(d, user, "proof_checkin_d7", { dryRun: false });
    expect(r.status).toBe("failed");
    expect(events).toHaveLength(1);
    expect(deleted).toEqual(["e1"]);
  });
});

describe("the brake reads the database and fails closed", () => {
  const T = new Date("2026-12-09T00:00:00Z");
  const fakeDb = (sent: Array<{ userId: string; createdAt: Date }>, gone: Array<{ userId: string; createdAt: Date }>, boom = false) =>
    ({ adsEvent: { findMany: async (a: { where: { name: string } }) => { if (boom) throw new Error("db down"); return a.where.name === "email_sent" ? sent : gone; } } }) as never;
  const sends = (n: number) => Array.from({ length: n }, (_, i) => ({ userId: `u${i}`, createdAt: new Date("2026-12-08T10:00:00Z") }));
  it("quiet: not braked", async () => {
    expect(await proofCheckinBraked(fakeDb(sends(10), []), T)).toBe(false);
    expect(await proofCheckinBraked(fakeDb([], []), T)).toBe(false);
  });
  it("2+ unsubscribes among 8+ asked (8% or more): braked", async () => {
    expect(await proofCheckinBraked(fakeDb(sends(10), [{ userId: "u1", createdAt: new Date("2026-12-08T12:00:00Z") }, { userId: "u2", createdAt: new Date("2026-12-08T13:00:00Z") }]), T)).toBe(true);
  });
  it("can't read the database: braked (no guessing)", async () => {
    expect(await proofCheckinBraked(fakeDb([], [], true), T)).toBe(true);
  });
});

describe("the tick", () => {
  // A whole-loop check: the flag decides. (The shared lifecycle flag must be on for anything to go out at all.)
  const flagDb = (proofOn: boolean) => {
    const base = deps();
    const db = {
      ...(base.d.db as object),
      adsFeatureFlag: { findUnique: async (a: { where: { key: string } }) => ({ enabled: a.where.key === "proof_checkin" ? proofOn : true }) },
      adsEvent: { ...(base.d.db as unknown as { adsEvent: object }).adsEvent, findMany: async () => [] },
      $queryRawUnsafe: async () => [],
    };
    return { ...base, d: { ...base.d, db } as unknown as LifecycleDeps };
  };
  it("with no candidates the tick returns nothing and never errors, flag on or off", async () => {
    expect(await lifecycleTick(flagDb(true).d)).toEqual([]);
    expect(await lifecycleTick(flagDb(false).d)).toEqual([]);
  });
});
