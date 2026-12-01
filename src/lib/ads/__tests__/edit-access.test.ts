// WHO may edit ads (owner decision: paid, never free): the pure decision matrix and the Prisma read behind canEditAds.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ws: null as null | Record<string, unknown>,
  ledger: [] as Array<{ note: string; createdAt: Date }>,
  ledgerReads: 0,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    adsWorkspace: { findUnique: vi.fn(async () => h.ws) },
    creditLedger: {
      findMany: vi.fn(async (q: { where: { note: { in: string[] }; createdAt: { gte: Date } } }) => {
        h.ledgerReads += 1;
        return h.ledger.filter((r) => q.where.note.in.includes(r.note) && r.createdAt >= q.where.createdAt.gte).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      }),
    },
  },
}));

import { canEditAds, decideEditAccess, editPassEndsAt, passIsLive } from "../edit-access";
import { EDITOR_PASS_REFUNDED_NOTE } from "../billing-config";
import { EDIT_PASS_DAYS, EDIT_PASS_NOTE } from "../edit-contract";

const DAY = 86_400_000;
const now = new Date("2026-12-10T12:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * DAY);
const free = { adsPlan: "trial", subscriptionStatus: "none", suspendedAt: null, unlimitedUntil: null };
const plan = { adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null, unlimitedUntil: null };

describe("decideEditAccess matrix", () => {
  it("free trial, nothing bought: locked", () => {
    expect(decideEditAccess({ workspace: free, passBoughtAt: null, now })).toEqual({ allowed: false, reason: "none" });
  });
  it("live subscription (active, trialing, past_due during dunning): allowed as subscription", () => {
    for (const subscriptionStatus of ["active", "trialing", "past_due"]) {
      expect(decideEditAccess({ workspace: { ...plan, subscriptionStatus }, passBoughtAt: null, now })).toEqual({ allowed: true, reason: "subscription" });
    }
  });
  it("a plan wins over a running pass (reason subscription)", () => {
    expect(decideEditAccess({ workspace: plan, passBoughtAt: ago(2), now }).reason).toBe("subscription");
  });
  it("canceled / unpaid / incomplete subscription: no access (the downgrade removes editing)", () => {
    for (const subscriptionStatus of ["canceled", "unpaid", "incomplete", "none"]) {
      expect(decideEditAccess({ workspace: { ...plan, subscriptionStatus }, passBoughtAt: null, now })).toEqual({ allowed: false, reason: "none" });
    }
  });
  it("a plan row on a trial workspace never counts", () => {
    expect(decideEditAccess({ workspace: { ...plan, adsPlan: "trial" }, passBoughtAt: null, now }).allowed).toBe(false);
  });
  it("one-time pass: live inside its 30 days, over after", () => {
    expect(decideEditAccess({ workspace: free, passBoughtAt: ago(1), now })).toEqual({ allowed: true, reason: "pass" });
    expect(decideEditAccess({ workspace: free, passBoughtAt: ago(EDIT_PASS_DAYS - 0.01), now }).allowed).toBe(true);
    expect(decideEditAccess({ workspace: free, passBoughtAt: ago(EDIT_PASS_DAYS), now })).toEqual({ allowed: false, reason: "none" });
    expect(decideEditAccess({ workspace: free, passBoughtAt: ago(EDIT_PASS_DAYS + 5), now }).allowed).toBe(false);
  });
  it("refunded pass: ended at the refund; a pass bought after the refund is live again", () => {
    expect(decideEditAccess({ workspace: free, passBoughtAt: ago(5), passRefundedAt: ago(4), now })).toEqual({ allowed: false, reason: "none" });
    expect(decideEditAccess({ workspace: free, passBoughtAt: ago(1), passRefundedAt: ago(4), now })).toEqual({ allowed: true, reason: "pass" });
  });
  it("running Unlimited week: allowed as unlimited; an ended one is not", () => {
    expect(decideEditAccess({ workspace: { ...free, unlimitedUntil: new Date(now.getTime() + DAY) }, passBoughtAt: null, now })).toEqual({ allowed: true, reason: "unlimited" });
    expect(decideEditAccess({ workspace: { ...free, unlimitedUntil: new Date(now.getTime() - DAY) }, passBoughtAt: null, now }).allowed).toBe(false);
  });
  it("suspended workspace never edits, whatever it holds", () => {
    const suspendedAt = ago(1);
    expect(decideEditAccess({ workspace: { ...plan, suspendedAt }, passBoughtAt: ago(1), now }).allowed).toBe(false);
    expect(decideEditAccess({ workspace: { ...free, suspendedAt, unlimitedUntil: new Date(now.getTime() + DAY) }, passBoughtAt: ago(1), now }).allowed).toBe(false);
  });
  it("pass window helpers", () => {
    const at = new Date("2026-12-01T00:00:00Z");
    expect(editPassEndsAt(at).toISOString()).toBe("2026-12-31T00:00:00.000Z");
    expect(passIsLive(null, null, now)).toBe(false);
    expect(passIsLive(ago(1), ago(1), now)).toBe(false); // refund at the same instant
  });
});

describe("canEditAds (Prisma read)", () => {
  beforeEach(() => { h.ws = { ...free }; h.ledger = []; h.ledgerReads = 0; vi.useRealTimers(); });

  it("unknown workspace: not allowed", async () => {
    h.ws = null;
    expect(await canEditAds("nope")).toEqual({ allowed: false, reason: "none" });
  });
  it("a plan needs no ledger read; a canceled one falls through to the ledger and is locked", async () => {
    h.ws = { ...plan };
    expect(await canEditAds("w")).toEqual({ allowed: true, reason: "subscription" });
    expect(h.ledgerReads).toBe(0);
    h.ws = { ...plan, subscriptionStatus: "canceled" };
    expect(await canEditAds("w")).toEqual({ allowed: false, reason: "none" });
    expect(h.ledgerReads).toBe(1);
  });
  it("a pass row inside the window allows; outside it does not", async () => {
    h.ledger = [{ note: EDIT_PASS_NOTE, createdAt: new Date(Date.now() - 3 * DAY) }];
    expect(await canEditAds("w")).toEqual({ allowed: true, reason: "pass" });
    h.ledger = [{ note: EDIT_PASS_NOTE, createdAt: new Date(Date.now() - (EDIT_PASS_DAYS + 1) * DAY) }];
    expect(await canEditAds("w")).toEqual({ allowed: false, reason: "none" });
  });
  it("a later refund row voids the pass; a plain top-up row (other note) is not a pass", async () => {
    h.ledger = [{ note: EDIT_PASS_NOTE, createdAt: new Date(Date.now() - 3 * DAY) }, { note: EDITOR_PASS_REFUNDED_NOTE, createdAt: new Date(Date.now() - 2 * DAY) }];
    expect(await canEditAds("w")).toEqual({ allowed: false, reason: "none" });
    h.ledger = [{ note: "unlock_pack", createdAt: new Date(Date.now() - DAY) }, { note: "top-up (50)", createdAt: new Date(Date.now() - DAY) }];
    expect(await canEditAds("w")).toEqual({ allowed: false, reason: "none" });
  });
  it("suspended: locked without reading the ledger", async () => {
    h.ws = { ...free, suspendedAt: new Date() };
    h.ledger = [{ note: EDIT_PASS_NOTE, createdAt: new Date() }];
    expect(await canEditAds("w")).toEqual({ allowed: false, reason: "none" });
    expect(h.ledgerReads).toBe(0);
  });
});
