// heartbeatTick against a small in-memory stand-in: flag fail-closed, ONE remediation email, deduped + suppressed afterwards.
import { describe, expect, it } from "vitest";
import { heartbeatTick, type HeartbeatDb } from "../heartbeat-server";

const DAY = 86_400_000;
const T0 = Date.parse("2026-12-10T12:00:00Z");

function world(o: { flag: boolean; metaConnected?: boolean }) {
  const events: Array<{ id: string; name: string; workspaceId: string; createdAt: Date; props: unknown }> = [];
  const actions: unknown[] = [];
  let clock = T0;
  const db = {
    adsFeatureFlag: { findUnique: async () => (o.flag ? { enabled: true } : null) },
    growthService: { findMany: async () => [{ workspaceId: "w1" }], findUnique: async () => ({ status: "active", brief: { offer: "Drain cleaning", successDefinition: "paid_job" }, createdAt: new Date(T0 - 60 * DAY) }) },
    marketingMandate: { findMany: async () => [{ workspaceId: "w1" }], findUnique: async () => ({ status: "active", state: "live", createdAt: new Date(T0 - 60 * DAY), currency: "USD" }) },
    adsWorkspace: { findUnique: async () => ({ id: "w1", ownerId: "u1", adsPlan: "starter", subscriptionStatus: "active", suspendedAt: null, createdAt: new Date(T0 - 60 * DAY) }) },
    metaConnection: { findUnique: async () => (o.metaConnected ? { id: "c" } : null) },
    marketingAction: { count: async () => 0, create: async ({ data }: { data: unknown }) => (actions.push(data), data) },
    growthActionAttempt: { count: async () => 0, findMany: async () => [] },
    metaPublish: { count: async () => 0 },
    googlePublish: { count: async () => 0 },
    growthReport: { count: async () => 0 },
    growthPolicy: { findFirst: async () => null },
    growthOpportunity: { count: async () => 0 },
    user: { findUnique: async () => ({ email: "owner@x.com" }) },
    adsEvent: {
      createMany: async ({ data }: { data: Array<{ id: string; name: string; workspaceId: string; props: unknown }> }) => {
        let count = 0;
        for (const d of data) if (!events.some((e) => e.id === d.id)) { events.push({ ...d, createdAt: new Date(clock) }); count++; }
        return { count };
      },
      update: async ({ where, data }: { where: { id: string }; data: { props: unknown } }) => { events.find((e) => e.id === where.id)!.props = data.props; },
      findMany: async ({ where }: { where: { name: string } }) => events.filter((e) => e.name === where.name).map((e) => ({ createdAt: e.createdAt, props: e.props })),
      findFirst: async () => null,
      deleteMany: async ({ where }: { where: { id: string } }) => { const i = events.findIndex((e) => e.id === where.id); if (i >= 0) events.splice(i, 1); return { count: 1 }; },
    },
  } as unknown as HeartbeatDb;
  const mails: Array<{ to: string; subject: string; text: string }> = [];
  const deps = { db, appUrl: "https://app.test", send: async (m: { to: string; subject: string; text: string }) => { mails.push(m); }, now: () => clock };
  return { deps, mails, events, advance: (ms: number) => { clock += ms; } };
}

describe("heartbeatTick", () => {
  it("flag off = does nothing at all (fail closed)", async () => {
    const w = world({ flag: false });
    expect(await heartbeatTick(w.deps)).toMatchObject({ checked: 0, emailed: 0 });
    expect(w.mails).toEqual([]);
    expect(w.events).toEqual([]);
  });
  it("blocked by a disconnected Meta: ONE specific email, then deduped, then suppressed for weeks", async () => {
    const w = world({ flag: true, metaConnected: false });
    const first = await heartbeatTick(w.deps);
    expect(first).toMatchObject({ checked: 1, blocked: 1, emailed: 1 });
    expect(w.mails).toHaveLength(1);
    expect(w.mails[0]!.text).toContain("https://app.test/ads/team");
    // same day again: the daily claim stops it
    expect(await heartbeatTick(w.deps)).toMatchObject({ checked: 0, emailed: 0 });
    // next days: still blocked, but no second email within the suppression window
    w.advance(DAY);
    expect(await heartbeatTick(w.deps)).toMatchObject({ blocked: 1, emailed: 0, suppressed: { recent_remediation: 1 } });
    w.advance(10 * DAY);
    expect(await heartbeatTick(w.deps)).toMatchObject({ emailed: 0, suppressed: { same_reason_recently: 1 } });
    expect(w.mails).toHaveLength(1);
  });
  it("a failed send releases the claim so a later day can retry", async () => {
    const w = world({ flag: true, metaConnected: false });
    let fail = true;
    const deps = { ...w.deps, send: async (m: { to: string; subject: string; text: string }) => { if (fail) throw new Error("smtp down"); w.mails.push(m); } };
    expect(await heartbeatTick(deps)).toMatchObject({ emailed: 0 });
    fail = false;
    w.advance(DAY);
    expect(await heartbeatTick(deps)).toMatchObject({ emailed: 1 });
  });
  it("connected and nothing to act on = idle by design, no email", async () => {
    const w = world({ flag: true, metaConnected: true });
    expect(await heartbeatTick(w.deps)).toMatchObject({ checked: 1, idle: 1, emailed: 0 });
    expect(w.mails).toEqual([]);
  });
});
