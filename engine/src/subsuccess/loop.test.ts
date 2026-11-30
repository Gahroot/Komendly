import { describe, expect, it, vi } from "vitest";
import { lintCustomerReply } from "../../../src/lib/ops/agent/copy-lint";
import { touchFacts, touchSubject, type TouchContext } from "./draft";
import { subscriberSuccessTick } from "./loop";

const ctx = (o: Partial<TouchContext> = {}): TouchContext => ({
  kind: "start_here", appUrl: "https://www.komendly.com", businessName: "R Hill", paidAt: new Date("2026-11-30T17:56:00Z"), readySincePaid: 22, keptSincePaid: 0,
  topAds: [{ headline: "Care costs can go beyond a health plan", runId: "r1", score: 88 }, { headline: "B", runId: "r1", score: null }],
  weekly: { runId: "w1", ready: 5, promised: 6 }, month: { ads: 22, packs: 2, videos: 1, weeklyDrops: 1, bonuses: ["website_checkup"] },
  renewal: { at: new Date("2026-12-30T17:56:00Z"), priceUsd: 197, planName: "Ozzy Ad Department" }, lastActiveAt: new Date("2026-11-30T18:06:00Z"),
  niche: "insurance_health", boost: null, remaking: 0, ...o,
});

describe("touchFacts", () => {
  it("start_here lists the top ads with komendly links and no result claims", () => {
    const { facts, actions } = touchFacts(ctx());
    const top = facts.find((f) => f.id === "sub.top1")?.text ?? "";
    expect(top).toContain("https://www.komendly.com/ads/runs/r1");
    expect(top).toContain("not a prediction of results");
    expect(facts.some((f) => f.id === "sub.renewal")).toBe(false);
    expect(actions).toEqual([]);
    expect(lintCustomerReply(facts.map((f) => f.text).join("\n"), { facts: "" }).filter((i) => i.rule === "foreign_link")).toEqual([]);
  });
  it("renewal recap carries the real date + price; niche help carries the Meta facts", () => {
    expect(touchFacts(ctx({ kind: "renewal_recap" })).facts.find((f) => f.id === "sub.renewal")?.text).toMatch(/Dec 30 at \$197\/month/);
    expect(touchFacts(ctx({ kind: "niche_help" })).facts.some((f) => f.id === "niche.medicare_wording")).toBe(true);
    expect(touchSubject(ctx({ kind: "niche_help" }))).toBe("keeping Medicare ads within Meta's rules");
  });
  it("a boost and queued remakes become ACTIONS (the verifier only accepts them from there)", () => {
    const b = touchFacts(ctx({ boost: { moment: "quiet_week", pct: 25, credits: 300, expiresAt: new Date("2026-12-14T00:00:00Z"), key: "k", reason: "" }, remaking: 1 }));
    expect(b.actions[0]).toMatch(/\+300 credits.*expire on Dec 14/);
    expect(b.actions[1]).toMatch(/made again at no cost/);
  });
});

describe("subscriberSuccessTick", () => {
  it("does nothing but a heartbeat when the flag is off", async () => {
    const upsert = vi.fn().mockResolvedValue({});
    const findMany = vi.fn();
    const db = { adsFeatureFlag: { findUnique: vi.fn().mockResolvedValue(null) }, engineHeartbeat: { upsert }, adsWorkspace: { findMany } };
    const r = await subscriberSuccessTick({ db: db as never, provider: {} as never, send: vi.fn(), env: {} });
    expect(r.skipped).toBe("flag off");
    expect(findMany).not.toHaveBeenCalled();
    expect(upsert.mock.calls[0]?.[0].create.meta).toMatchObject({ dry: true, remake: false });
  });
});
