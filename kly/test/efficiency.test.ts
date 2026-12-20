import { describe, expect, it } from "vitest";
import { seededRng } from "../src/arms";
import { blockedDomainsFor, findLeads } from "../src/finder";
import { clearWarmBackoff, discover, WARM_EMPTY_BACKOFF_MS } from "../src/loop";
import { createSourceRuntime } from "../src/sources";
import { pushLeads } from "../src/voice";
import { fakeDb } from "./fakes";

const now = new Date("2026-12-16T12:00:00Z");

describe("kly discovery & tick efficiency", () => {
  it("blockedDomainsFor returns empty sets with zero queries when given no domains", async () => {
    const f = fakeDb();
    const res = await blockedDomainsFor(f.db, []);
    expect(res.suppressed.size).toBe(0);
    expect(res.taken.size).toBe(0);
    expect(f.calls).toHaveLength(0);
  });

  it("findLeads skips blockedDomains and sourceStats lookups when sources yield zero candidates", async () => {
    const f = fakeDb();
    const rt = createSourceRuntime({ now: () => now.getTime(), sleep: async () => undefined });
    const res = await findLeads(
      { db: f.db, rt, sources: ["adlib"] },
      { runId: null, niche: "online stores", cities: ["Online, US"], count: 5 },
    );
    expect(res.created).toEqual([]);
    for (const model of ["outboundSuppression", "outboundLead", "user", "brandProfile", "klySettings"]) {
      expect(f.calls.filter((c) => c.model === model)).toHaveLength(0);
    }
  });

  it("findLeads scopes outboundLead queries to candidate domains while still preserving per-email suppression checks", async () => {
    const f = fakeDb({
      outboundSuppression: { findMany: () => [{ value: "owner@cleanroof.com" }] },
      outboundLead: { create: () => ({ id: "lead-1" }) },
    });
    const ddgHtml = `<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://cleanroof.com/")}&amp;rut=1">Clean Roof</a>`;
    const rt = createSourceRuntime({ now: () => now.getTime(), sleep: async () => undefined });
    const res = await findLeads(
      {
        db: f.db,
        rt,
        sources: ["search"],
        fetchText: async (u) => ({ status: 200, text: u.includes("duckduckgo") ? ddgHtml : "" }),
        fetchPage: async (u) => ({ url: u, html: `<a href="mailto:owner@cleanroof.com">email</a>` }),
      },
      { runId: null, niche: "roofers", cities: ["Denver, CO"], count: 5 },
    );
    expect(res.created).toEqual([]);
    expect(res.skipped.suppressed).toBe(1);
    const leadFindArgs = f.of("outboundLead", "findMany") as Array<{ where?: { domain?: { in?: string[] } } }>;
    expect(leadFindArgs).toHaveLength(1);
    expect(leadFindArgs[0]?.where).toEqual({ domain: { in: ["cleanroof.com"] } });
  });

  it("discover backs off empty warm adlib scans for WARM_EMPTY_BACKOFF_MS and resets cleanly via clearWarmBackoff", async () => {
    let clock = now.getTime();
    const rt = createSourceRuntime({ now: () => clock, sleep: async () => undefined });
    const arm = { id: "a1", dimension: "segment", key: "online stores", status: "active", content: { niche: "online stores", cities: ["Online, US"], audience: "online" }, sends: 1, clicks: 0, replies: 0, positiveReplies: 0, signups: 0, paid: 0, revenueCents: 0, createdAt: now };
    const f = fakeDb({ klyArm: { findMany: () => [arm] } });
    const settings = { id: 1, enabled: true, dailyVolume: 0, dailyGiftCap: 40, minLeadScore: 55, explorationPct: 20, sources: ["adlib"], voiceEnabled: false, codexSearchPerTick: 0, maxCodexWeeklyPct: 60, monthlyBudgetCents: 10000, autoReply: false, dailyCallCap: 0, hourlyCallCap: 0, voiceCursor: 0 } as never;

    await discover(f.db, null, settings, 5, seededRng(1), rt);
    expect(f.of("klyPlace", "groupBy")).toHaveLength(1);
    expect(f.of("klyPlace", "findMany")).toHaveLength(0);

    clock += 60_000;
    await discover(f.db, null, settings, 5, seededRng(1), rt);
    expect(f.of("klyPlace", "groupBy")).toHaveLength(1);

    clock += WARM_EMPTY_BACKOFF_MS;
    await discover(f.db, null, settings, 5, seededRng(1), rt);
    expect(f.of("klyPlace", "groupBy")).toHaveLength(2);

    clearWarmBackoff(rt);
    await discover(f.db, null, settings, 5, seededRng(1), rt);
    expect(f.of("klyPlace", "groupBy")).toHaveLength(3);
  });

  it("voice pushLeads skips suppression and customer table loads when no candidates have phone numbers", async () => {
    const f = fakeDb();
    const res = await pushLeads(
      { db: f.db, settings: { enabled: true, voiceEnabled: true, dailyCallCap: 100, hourlyCallCap: 50, voiceCursor: 0, minLeadScore: 55 } as never, killSwitch: null, sendingLive: false, fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }) },
      { url: "https://t", token: "t" },
      { enabled: true, mailboxes: [] } as never,
      now,
    );
    expect(res).toEqual({ pushed: 0, accepted: 0, rejected: 0, skipped: 0 });
    for (const model of ["outboundSuppression", "user", "brandProfile"]) {
      expect(f.calls.filter((c) => c.model === model)).toHaveLength(0);
    }
  });

  it("refreshArmStats uses SQL aggregation without loading OutboundLead and skips unchanged arm writes", async () => {
    const { refreshArmStats } = await import("../src/arms");
    const existingArms = [
      { id: "a1", dimension: "subject", assigned: 10, sends: 8, clicks: 2, replies: 1, positiveReplies: 1, signups: 0, paid: 0, revenueCents: 0, costMicros: 500n },
      { id: "a2", dimension: "followup", assigned: 5, sends: 1, clicks: 0, replies: 0, positiveReplies: 0, signups: 0, paid: 0, revenueCents: 0, costMicros: 100n },
      { id: "a3", dimension: "body", assigned: 3, sends: 3, clicks: 0, replies: 0, positiveReplies: 0, signups: 0, paid: 0, revenueCents: 0, costMicros: 0n },
    ];
    let leadFindManyCalls = 0;
    const updates: Array<{ id: string; data: Record<string, unknown> }> = [];
    const sqlDb = {
      klyArm: {
        findMany: async () => existingArms,
        update: async (args: { where: { id: string }; data: Record<string, unknown> }) => {
          updates.push({ id: args.where.id, data: args.data });
          return {};
        },
      },
      outboundLead: {
        findMany: async () => { leadFindManyCalls++; return []; },
      },
      $queryRaw: async () => [
        // a1 unchanged -> must NOT trigger update
        { id: "a1", assigned: 10, sends: 8, clicks: 2, replies: 1, positiveReplies: 1, signups: 0, paid: 0, revenueCents: 0, costMicros: 500n },
        // a2 gained a reply/cost -> MUST update
        { id: "a2", assigned: 5, sends: 2, clicks: 1, replies: 1, positiveReplies: 1, signups: 0, paid: 0, revenueCents: 0, costMicros: 250n },
        // a3 absent from leads -> reset to zeros
      ],
    };

    const count = await refreshArmStats(sqlDb as never);
    expect(count).toBe(3);
    expect(leadFindManyCalls).toBe(0);
    expect(updates.map((u) => u.id)).toEqual(["a2", "a3"]);
    expect(updates[0]?.data).toMatchObject({ sends: 2, clicks: 1, replies: 1, costMicros: 250n });
    expect(updates[1]?.data).toMatchObject({ assigned: 0, sends: 0, costMicros: 0n });
  });

  it("komendlyCustomersFor normalizes subdomains, skips webmail, and scopes User/BrandProfile queries", async () => {
    const { komendlyCustomersFor, suppressionsFor } = await import("../src/finder");
    const f = fakeDb({
      user: { findMany: () => [{ email: "owner@sub.acme.com" }, { email: "user@gmail.com" }] },
      brandProfile: { findMany: () => [{ domain: "www.beta.com" }] },
      outboundSuppression: { findMany: () => [{ value: "blocked@cleanroof.com" }] },
    });
    const cust = await komendlyCustomersFor(f.db, ["acme.com", "beta.com"]);
    expect([...cust.domains].sort()).toEqual(["acme.com", "beta.com"]);
    expect(cust.emails.has("owner@sub.acme.com")).toBe(true);
    expect(f.of("user", "findMany")[0]).toMatchObject({ where: { OR: expect.any(Array) } });
    expect(f.of("brandProfile", "findMany")[0]).toMatchObject({ where: { OR: expect.any(Array) } });
    const sup = await suppressionsFor(f.db, ["cleanroof.com"]);
    expect(sup.has("blocked@cleanroof.com")).toBe(true);
    expect(f.of("outboundSuppression", "findMany")[0]).toMatchObject({ where: { OR: expect.any(Array) } });
  });

  it("stockFor uses parallel groupBy queries when supported by Prisma", async () => {
    const { stockFor } = await import("../src/refill");
    let countCalls = 0;
    const db = {
      klyPlace: {
        groupBy: async () => [{ niche: "roofers", _count: { _all: 42 } }],
        count: async () => { countCalls++; return 0; },
      },
      outboundLead: {
        groupBy: async () => [{ niche: "roofers", _count: { _all: 7 } }, { niche: "hvac", _count: { _all: 3 } }],
        count: async () => { countCalls++; return 0; },
      },
    };
    const res = await stockFor(db as never, ["roofers", "hvac"]);
    expect(countCalls).toBe(0);
    expect(res).toEqual([
      { niche: "roofers", unusedPlaces: 42, verifiedLeads: 7 },
      { niche: "hvac", unusedPlaces: 0, verifiedLeads: 3 },
    ]);
  });

  it("deobfuscate and extractEmails handle obfuscated addresses cleanly", async () => {
    const { deobfuscate, extractEmails } = await import("../src/emails");
    expect(deobfuscate("reach john [at] acme [dot] com or jane AT acme DOT com")).toBe("reach john@acme.com or jane@acme.com");
    expect(extractEmails(`<div>logo@2x.png <a href="mailto:sales&#64;acme.com">email</a></div>`, "acme.com")).toEqual(["sales@acme.com"]);
  });

  it("promoteAndRetire loads all arms in one findMany query across dimensions", async () => {
    const { promoteAndRetire } = await import("../src/arms");
    let findManyCalls = 0;
    const f = fakeDb({
      klyArm: {
        findMany: () => {
          findManyCalls++;
          return [];
        },
      },
    });
    await promoteAndRetire(f.db, now);
    expect(findManyCalls).toBe(1);
    expect(f.of("klyArm", "findMany")[0]).toEqual({ orderBy: { id: "asc" } });
  });

  it("loadMailboxes decrypts sealed mailbox passwords with a single ADS_TOKEN_KEY decode", async () => {
    const { randomBytes } = await import("node:crypto");
    const { loadMailboxes, sealSecret } = await import("../src/mailboxes");
    const key = randomBytes(32).toString("base64");
    const rows = [
      { id: "m1", address: "a@d1.com", displayName: "A", smtpHost: "s", smtpPort: 587, smtpUser: "a@d1.com", imapHost: "i", imapPort: 993, dailyCap: 15, provider: "maildoso", domain: "d1.com", secretEnc: sealSecret("pw1", key) },
      { id: "m2", address: "b@d1.com", displayName: "B", smtpHost: "s", smtpPort: 587, smtpUser: "b@d1.com", imapHost: "i", imapPort: 993, dailyCap: 15, provider: "maildoso", domain: "d1.com", secretEnc: sealSecret("pw2", key) },
    ];
    const f = fakeDb({ outboundMailbox: { findMany: () => rows } });
    const ok = await loadMailboxes(f.db, { ADS_TOKEN_KEY: key });
    expect(ok.map((m) => m.appPassword)).toEqual(["pw1", "pw2"]);
    expect(await loadMailboxes(f.db, {})).toEqual([]);
  });

  it("planWarmupPairs prefers cross-domain receivers, falls back to same domain, and respects caps", async () => {
    const { pairKey, planWarmupPairs } = await import("../src/warmup");
    const senders = [{ id: "a1", domain: "a.com", want: 2 }, { id: "b1", domain: "b.com", want: 1 }];
    const receivers = [
      { id: "a1", domain: "a.com", cap: 5, receivedToday: 0 },
      { id: "a2", domain: "a.com", cap: 5, receivedToday: 0 },
      { id: "b1", domain: "b.com", cap: 5, receivedToday: 0 },
    ];
    const cross = planWarmupPairs([{ id: "a1", domain: "a.com", want: 1 }], receivers, new Set(), "salt");
    expect(cross).toEqual([{ senderId: "a1", recipientId: "b1" }]);
    const same = planWarmupPairs([{ id: "a1", domain: "a.com", want: 1 }], receivers, new Set([pairKey("a1", "b1")]), "salt");
    expect(same).toEqual([{ senderId: "a1", recipientId: "a2" }]);
    const multi = planWarmupPairs(senders, receivers, new Set(), "salt");
    // Undirected pairKey means whichever sender runs first claims a1|b1; for salt="salt" b1 runs first -> 2 valid pairs (a1->a2, b1->a1).
    expect(multi.length).toBeGreaterThanOrEqual(2);
    expect(multi.length).toBeLessThanOrEqual(3);
    expect(new Set(multi.map((p) => pairKey(p.senderId, p.recipientId))).size).toBe(multi.length);
    for (const p of multi) expect(p.senderId).not.toBe(p.recipientId);
    expect(multi.filter((p) => p.senderId === "a1").length).toBeLessThanOrEqual(2);
    expect(multi.filter((p) => p.senderId === "b1").length).toBeLessThanOrEqual(1);
  });
});
