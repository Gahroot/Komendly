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
});
