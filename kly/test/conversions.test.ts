import { describe, expect, it } from "vitest";
import { conversionUpdate, isPaidWorkspace, revenueFromEvents, syncConversions } from "../src/conversions";
import { fakeDb } from "./fakes";

const t1 = new Date("2026-10-01T00:00:00Z");
const t2 = new Date("2026-11-01T00:00:00Z");
const now = new Date("2026-11-10T00:00:00Z");

describe("revenue from AdsEvent", () => {
  it("sums paid_converted + renewed amountCents and takes the first paid time", () => {
    const r = revenueFromEvents([
      { name: "renewed", props: { amountCents: 4900 }, createdAt: t2 },
      { name: "paid_converted", props: { amountCents: 4900 }, createdAt: t1 },
      { name: "signed_up", props: { amountCents: 999 }, createdAt: t1 },
      { name: "renewed", props: {}, createdAt: t2 },
    ]);
    expect(r).toEqual({ revenueCents: 9800, firstPaidAt: t1 });
  });
  it("paid workspace needs a non-trial plan with a live subscription", () => {
    expect(isPaidWorkspace({ adsPlan: "pro", subscriptionStatus: "active", suspendedAt: null })).toBe(true);
    expect(isPaidWorkspace({ adsPlan: "trial", subscriptionStatus: "active", suspendedAt: null })).toBe(false);
    expect(isPaidWorkspace({ adsPlan: "pro", subscriptionStatus: "canceled", suspendedAt: null })).toBe(false);
  });
  it("lead update: signup -> paid with revenue; never downgrades; no-op when unchanged", () => {
    const base = { status: "signed_up", signedUpAt: t1, paidAt: null, revenueCents: 0 };
    expect(conversionUpdate(base, { revenueCents: 4900, firstPaidAt: t2 }, null, now)).toEqual({ status: "paid", paidAt: t2, revenueCents: 4900 });
    expect(conversionUpdate({ ...base, status: "paid", paidAt: t2, revenueCents: 4900 }, { revenueCents: 4900, firstPaidAt: t2 }, null, now)).toBeNull();
    expect(conversionUpdate({ ...base, status: "paid", paidAt: t2 }, { revenueCents: 0, firstPaidAt: null }, null, now)).toBeNull();
  });
});

describe("syncConversions", () => {
  it("writes the lead and bumps daily revenue by the delta", async () => {
    const f = fakeDb({
      outboundLead: { findMany: (a) => ((a as { where: { workspaceId: unknown } }).where.workspaceId === null ? [] : [{ id: "L1", workspaceId: "W1", status: "signed_up", signedUpAt: t1, paidAt: null, revenueCents: 1000 }]) },
      adsEvent: { findMany: () => [{ name: "paid_converted", props: { amountCents: 4900 }, createdAt: t2 }] },
      adsWorkspace: { findUnique: () => ({ adsPlan: "pro", subscriptionStatus: "active", suspendedAt: null }) },
    });
    expect(await syncConversions(f.db, now)).toBe(1);
    expect(f.of("outboundLead", "update")).toEqual([{ where: { id: "L1" }, data: { status: "paid", paidAt: t2, revenueCents: 4900 } }]);
    expect(f.of("klyDaily", "upsert")).toContainEqual(expect.objectContaining({ update: { revenueCents: { increment: 3900 } } }));
  });
});

describe("domain-match fallback", () => {
  it("only matches a workspace created after Kly found the lead (not Komendly's own older workspace)", async () => {
    const found = new Date("2026-11-13T00:00:00Z");
    let where: unknown = null;
    const f = fakeDb({
      outboundLead: { findMany: (a) => ((a as { where: { workspaceId: unknown } }).where.workspaceId === null ? [{ id: "L2", domain: "shop.test", status: "clicked", signedUpAt: null, paidAt: null, createdAt: found }] : []) },
      brandProfile: { findFirst: (a) => { where = (a as { where: unknown }).where; return null; } },
    });
    expect(await syncConversions(f.db, now)).toBe(0);
    expect(where).toMatchObject({ workspace: { createdAt: { gt: found } } });
    expect(f.of("outboundLead", "update")).toEqual([]);
  });

  it("batches multiple linked workspaces and multiple unlinked domain matches while preserving per-lead creation-time order", async () => {
    const oldLead = new Date("2026-10-01T00:00:00Z");
    const newLead = new Date("2026-11-20T00:00:00Z");
    const brandCreated = new Date("2026-11-10T00:00:00Z");
    const f = fakeDb({
      outboundLead: {
        findMany: (a) => {
          const w = (a as { where: { workspaceId: unknown } }).where;
          if (w.workspaceId !== null) {
            return [
              { id: "L1", workspaceId: "W1", status: "signed_up", signedUpAt: t1, paidAt: null, revenueCents: 0 },
              { id: "L2", workspaceId: "W2", status: "signed_up", signedUpAt: t1, paidAt: null, revenueCents: 0 },
            ];
          }
          return [
            { id: "U1", domain: "early-lead.com", status: "clicked", signedUpAt: null, paidAt: null, createdAt: oldLead },
            { id: "U2", domain: "late-lead.com", status: "clicked", signedUpAt: null, paidAt: null, createdAt: newLead },
          ];
        },
      },
      adsEvent: {
        findMany: () => [{ workspaceId: "W1", name: "paid_converted", props: { amountCents: 2900 }, createdAt: t2 }],
      },
      adsWorkspace: {
        findMany: () => [
          { id: "W1", adsPlan: "pro", subscriptionStatus: "active", suspendedAt: null },
          { id: "W2", adsPlan: "starter", subscriptionStatus: "trialing", suspendedAt: null },
        ],
      },
      brandProfile: {
        findMany: () => [
          { domain: "www.early-lead.com", workspaceId: "W_EARLY", workspace: { createdAt: brandCreated, adsPlan: "pro", subscriptionStatus: "active", suspendedAt: null } },
          { domain: "late-lead.com", workspaceId: "W_LATE", workspace: { createdAt: brandCreated, adsPlan: "pro", subscriptionStatus: "active", suspendedAt: null } },
        ],
      },
    });
    expect(await syncConversions(f.db, now)).toBe(3);
    expect(f.of("adsWorkspace", "findUnique")).toHaveLength(0);
    expect(f.of("adsWorkspace", "findMany")).toHaveLength(1);
    expect(f.of("brandProfile", "findFirst")).toHaveLength(0);
    expect(f.of("brandProfile", "findMany")).toHaveLength(1);
    expect(f.of("outboundLead", "update")).toEqual([
      { where: { id: "L1" }, data: { status: "paid", paidAt: t2, revenueCents: 2900 } },
      { where: { id: "L2" }, data: { status: "paid", paidAt: now } },
      { where: { id: "U1" }, data: { workspaceId: "W_EARLY", status: "paid", signedUpAt: now, paidAt: now } },
    ]);
  });

  it("uses a single SQL JOIN via $queryRaw when available and deduplicates per lead", async () => {
    const f = fakeDb({
      outboundLead: { findMany: () => [] },
    });
    const $queryRaw = async () => [
      { id: "U1", status: "clicked", signedUpAt: null, paidAt: null, matchedWorkspaceId: "W1", adsPlan: "pro", subscriptionStatus: "active", suspendedAt: null },
      { id: "U1", status: "clicked", signedUpAt: null, paidAt: null, matchedWorkspaceId: "W2", adsPlan: "trial", subscriptionStatus: "active", suspendedAt: null },
    ];
    const dbWithRaw = new Proxy(f.db, { get: (t, k) => (k === "$queryRaw" ? $queryRaw : Reflect.get(t, k)) });
    expect(await syncConversions(dbWithRaw, now)).toBe(1);
    expect(f.of("brandProfile", "findMany")).toHaveLength(0);
    expect(f.of("outboundLead", "update")).toEqual([
      { where: { id: "U1" }, data: { workspaceId: "W1", status: "paid", signedUpAt: now, paidAt: now } },
    ]);
  });
});
