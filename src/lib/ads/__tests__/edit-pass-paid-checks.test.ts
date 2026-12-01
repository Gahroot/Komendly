// An editor-pass-only buyer ($19, a 0-credit `topup` ledger row + a `purchased` event with key editor_pass) is REAL revenue but
// not a subscriber and not an unlock-pack buyer. One test per place that decides "paid".
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ledger: [] as Array<{ reason: string; delta: number; note: string }> }));
// Tiny evaluator for the `where` the web's workspaceEverPaid sends: reason IN, delta > 0 and/or note equality inside OR.
const matches = (r: { reason: string; delta: number; note: string }, w: Record<string, unknown>): boolean => {
  const reason = w.reason as { in: string[] } | string | undefined;
  if (reason && !(typeof reason === "string" ? r.reason === reason : reason.in.includes(r.reason))) return false;
  if (typeof w.note === "string" && r.note !== w.note) return false;
  const delta = w.delta as { gt: number } | undefined;
  if (delta && !(r.delta > delta.gt)) return false;
  const or = w.OR as Array<Record<string, unknown>> | undefined;
  return !or || or.some((o) => matches(r, o));
};
vi.mock("@/lib/prisma", () => ({
  prisma: {
    creditLedger: { findFirst: vi.fn(async (q: { where: Record<string, unknown> }) => h.ledger.find((r) => matches(r, q.where)) ?? null) },
    adsWorkspace: { findUnique: vi.fn(async () => ({ adsPlan: "trial", subscriptionStatus: "none", suspendedAt: null, unlimitedUntil: null })) },
    adRun: { findUnique: vi.fn(async () => ({ kind: "standard" })) },
  },
}));

import { workspaceEverPaid } from "../delivery-server";
import { loadLifecycleCandidates, type RawQueryDb } from "../lifecycle/load";
import { decideFirst10 } from "@/lib/exec/first10";
import { PAID_LEDGER_REASONS } from "../../../../engine/src/queue/fairness";
import { EDIT_PASS_NOTE } from "../edit-contract";
import { UNLOCK_PACK_NOTE } from "../billing-config";
import { isPaidWorkspace } from "../billing-gates";

describe("web: restoring expired files (delivery-server)", () => {
  it("a pass-only buyer's ads are restored (same as the engine keeping them); an empty ledger or a 0-credit unlimited-week row is not 'paid'", async () => {
    h.ledger = [];
    expect(await workspaceEverPaid("w1", "r1")).toBe(false);
    h.ledger = [{ reason: "topup", delta: 0, note: "unlimited week until 2026-12-08" }];
    expect(await workspaceEverPaid("w1", "r1")).toBe(false); // unchanged behaviour for the other 0-credit row
    h.ledger = [{ reason: "topup", delta: 0, note: EDIT_PASS_NOTE }];
    expect(await workspaceEverPaid("w1", "r1")).toBe(true);
    h.ledger = [{ reason: "topup", delta: 3, note: UNLOCK_PACK_NOTE }];
    expect(await workspaceEverPaid("w1", "r1")).toBe(true); // unchanged
  });
});

describe("engine: queue priority + file retention count a pass buyer as paid (decided: yes, they paid and need their files)", () => {
  it("PAID_LEDGER_REASONS has no delta filter, so the 0-credit topup row counts; a refund row alone does not", () => {
    expect([...PAID_LEDGER_REASONS]).toContain("topup");
    expect([...PAID_LEDGER_REASONS]).not.toContain("refund");
  });
});

describe("plan gates: a pass is not a plan", () => {
  it("isPaidWorkspace stays false for a free workspace that bought the pass (no paid ratios, no Meta publishing)", () => {
    expect(isPaidWorkspace({ adsPlan: "trial", subscriptionStatus: "none" })).toBe(false);
  });
});

describe("lifecycle emails: paid yes, subscribed no", () => {
  const T0 = new Date("2026-12-01T00:00:00Z");
  const db = (events: Array<Record<string, unknown>>, ws: Record<string, unknown> = {}): RawQueryDb => ({
    async $queryRawUnsafe(q: string) {
      if (q.includes('FROM "User" u')) return [{ id: "u1", email: "jane@yahoo.com", name: "Jane", createdAt: T0, emailVerifiedAt: T0, workspaceId: "w1", adsPlan: "trial", subscriptionStatus: "none", suspendedAt: null, trialUsedAt: T0, ...ws }];
      if (q.includes('FROM "AdsEvent"')) return events;
      return [];
    },
  });
  const ev = (name: string, props: Record<string, unknown>) => ({ name, userId: "u1", workspaceId: "w1", runId: null, props, createdAt: T0 });
  const load = async (events: Array<Record<string, unknown>>) => (await loadLifecycleCandidates(db(events), new Date(T0.getTime() + 86_400_000), ["u1"]))[0]!;

  it("editor pass only: paid (no sales emails to a payer), NOT subscribed (so the 'subscribe after your $9 unlock' follow-ups aren't skipped for an unlock buyer who also bought a pass)", async () => {
    const c = await load([ev("purchased", { key: "editor_pass", kind: "topup", amountCents: 1900 })]);
    expect(c.paid).toBe(true);
    expect(c.subscribed).toBe(false);
    expect(c.unlockBoughtAt ?? null).toBeNull(); // not an unlock-pack buyer
  });
  it("unlock + pass: still unlock buyer and unsubscribed; a plan purchase is subscribed; nothing bought is neither", async () => {
    const both = await load([ev("purchased", { key: "unlock_pack", kind: "topup" }), ev("purchased", { key: "editor_pass", kind: "topup" })]);
    expect(both.subscribed).toBe(false);
    expect(both.unlockBoughtAt).toBeTruthy();
    expect((await load([ev("purchased", { key: "starter", kind: "plan", mode: "subscription" })])).subscribed).toBe(true);
    const none = await load([]);
    expect([none.paid, none.subscribed]).toEqual([false, false]);
  });
});

describe("first-10 customers + revenue: a pass buyer is a Stripe-verified payer, not recurring", () => {
  const pay = (props: object) => ({ id: "e1", name: "purchased", workspaceId: "w1", props, createdAt: new Date("2026-12-01T00:00:00Z") });
  const base = { owners: { w1: { email: "buyer@gmail.com" } }, refundedWorkspaces: new Set<string>(), ownerExcluded: { workspaceIds: new Set<string>(), emails: new Set<string>() } };
  it("counts with its live Stripe session and $19; recurring=false; refunded is excluded", () => {
    const r = decideFirst10({ ...base, payments: [pay({ key: "editor_pass", kind: "topup", mode: "payment", amountCents: 1900, checkoutSessionId: "cs_live_abc" })] });
    expect(r.verified).toBe(1);
    expect(r.revenueCents).toBe(1900);
    expect(r.customers[0]).toMatchObject({ what: "editor_pass", recurring: false, stripeRef: "cs_live_abc" });
    const refunded = decideFirst10({ ...base, refundedWorkspaces: new Set(["w1"]), payments: [pay({ key: "editor_pass", kind: "topup", amountCents: 1900, checkoutSessionId: "cs_live_abc" })] });
    expect(refunded.verified).toBe(0);
  });
});
