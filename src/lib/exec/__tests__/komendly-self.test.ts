/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import { EXEC_AUTHORITY } from "../authority-defaults";
import { SELF_AD_ACCOUNT, SELF_AD_HARD_CEILING_CENTS_PER_DAY, buildSelfAdProposal, checkSelfAdChange, effectiveSelfAdCap, foldSelfMandate, parseSelfMandate } from "../komendly-self";
import { buildGrowthActionProps, foldGrowthActions, judgeOutcome, readingFromMetrics, recordGrowthAction, settleGrowthActions, validateGrowthAction, type GrowthActionInput } from "../growth-action";

const mandate = (o: Record<string, unknown> = {}) => ({ status: "active", objective: "paid_signups_purchases", adAccountId: SELF_AD_ACCOUNT.id, adAccountName: "AI Consulting", dailyCapCents: 1000, setBy: "nolan", setAt: "2026-12-01T00:00:00Z", ...o });
const now = new Date("2026-12-10T12:00:00Z");

describe("komendly self mandate cap (fail closed)", () => {
  it("ships at $0 authority, so even an active $10 mandate cannot spend", () => {
    expect(EXEC_AUTHORITY.metaSpendCents).toBe(0);
    expect(effectiveSelfAdCap(parseSelfMandate(mandate())).enabled).toBe(false);
  });
  it("opens only when the owner opens BOTH keys, and never above $10/day", () => {
    expect(effectiveSelfAdCap(parseSelfMandate(mandate()), { metaSpendCents: 500 })).toMatchObject({ enabled: true, dailyCapCents: 500 });
    expect(effectiveSelfAdCap(parseSelfMandate(mandate()), { metaSpendCents: 5000 }).dailyCapCents).toBe(SELF_AD_HARD_CEILING_CENTS_PER_DAY);
  });
  it("rejects (does not clamp) a record above the ceiling, wrong account/objective, paused status or garbage", () => {
    expect(parseSelfMandate(mandate({ dailyCapCents: 1001 }))).toBeNull();
    expect(parseSelfMandate(mandate({ adAccountId: "act_1" }))).toBeNull();
    expect(parseSelfMandate(mandate({ objective: "local_leads" }))).toBeNull();
    expect(parseSelfMandate(mandate({ dailyCapCents: 10.5 }))).toBeNull();
    expect(effectiveSelfAdCap(parseSelfMandate(mandate({ status: "paused" })), { metaSpendCents: 1000 }).enabled).toBe(false);
    expect(effectiveSelfAdCap(null, { metaSpendCents: 1000 }).enabled).toBe(false);
    expect(effectiveSelfAdCap(parseSelfMandate(mandate()), { metaSpendCents: Number.NaN }).enabled).toBe(false);
  });
  it("newest record wins and an invalid newest record closes it", () => {
    expect(foldSelfMandate([{ props: mandate({ status: "stopped" }) }, { props: mandate() }])?.status).toBe("stopped");
    expect(foldSelfMandate([{ props: { junk: 1 } }, { props: mandate() }])).toBeNull();
  });
  it("own-ad proposals are never executable and always need the owner", () => {
    const cap = effectiveSelfAdCap(parseSelfMandate(mandate()), { metaSpendCents: 1000 });
    const p = buildSelfAdProposal({ kind: "launch_purchase_campaign", title: "t", rationale: "r", dailyBudgetCents: 2000, hypothesis: "h", evidence: ["e"] }, cap, now);
    expect(p).toMatchObject({ status: "proposed", ownerApprovalRequired: true, executableByCode: false, withinCap: false, adAccountId: SELF_AD_ACCOUNT.id });
    expect(checkSelfAdChange(0, cap).allowed).toBe(true);
    expect(checkSelfAdChange(1000, { enabled: false, dailyCapCents: 0, reasons: ["closed"] }).allowed).toBe(false);
  });
});

const input = (o: Partial<GrowthActionInput> = {}): GrowthActionInput => ({ source: "exec_dispatch", sourceId: "k1", kind: "start_experiment", summary: "Start experiment x", hypothesis: "Shorter form should raise finished packs", before: readingFromMetrics({ signups: 40 }, "signups", now), windowDays: 14, revert: { kind: "experiment", ref: "x" }, ...o });
function memDb() {
  const rows: Array<{ id: string; name: string; props: any; createdAt: Date }> = [];
  return { rows, adsEvent: {
    create: async ({ data }: any) => { const r = { id: `e${rows.length}`, name: data.name, props: data.props, createdAt: new Date() }; rows.push(r); return r; },
    findFirst: async ({ where }: any) => rows.find((r) => r.name === where.name && (!where.props || r.props[where.props.path[0]] === where.props.equals)) ?? null,
    findMany: async ({ where }: any) => rows.filter((r) => r.name === where.name),
  } };
}
describe("growth_action ledger", () => {
  it("requires a hypothesis, a window and a revert reference", () => {
    expect(validateGrowthAction(input({ hypothesis: "x" })).length).toBeGreaterThan(0);
    expect(validateGrowthAction(input({ windowDays: 0 })).length).toBeGreaterThan(0);
    expect(validateGrowthAction(input({ revert: { kind: "flag", ref: "" } })).length).toBeGreaterThan(0);
    expect(validateGrowthAction(input())).toEqual([]);
    expect(buildGrowthActionProps(input(), now)).toMatchObject({ measureAfter: "2026-12-24T12:00:00.000Z", autonomous: true });
  });
  it("is idempotent per (source, sourceId)", async () => {
    const db = memDb();
    expect((await recordGrowthAction(db, input(), now)).recorded).toBe(true);
    expect((await recordGrowthAction(db, input(), now)).recorded).toBe(false);
    expect(db.rows).toHaveLength(1);
  });
  it("never reads an outcome before the window ends and never invents one", async () => {
    const db = memDb();
    await recordGrowthAction(db, input(), now);
    const early = new Date(now.getTime() + 5 * 86_400_000);
    expect((await settleGrowthActions(db, early, () => null, async () => true)).settled).toBe(0);
    const late = new Date(now.getTime() + 15 * 86_400_000);
    await settleGrowthActions(db, late, () => null, async () => true);
    const out = db.rows.find((r) => r.name === "growth_action_outcome");
    expect(out?.props.verdict).toBe("insufficient"); // after-metric unreadable: no claim
    const folded = foldGrowthActions(db.rows.filter((r) => r.name === "growth_action"), db.rows.filter((r) => r.name === "growth_action_outcome"), late);
    expect(folded[0]?.state).toBe("measured");
  });
  it("judges improvement only with enough events, and marks never-run proposals not_executed", async () => {
    const m = (v: number) => ({ metric: "signups_30d", value: v, n: v, confidence: "measured" as const, at: "x" });
    expect(judgeOutcome(m(2), m(3)).verdict).toBe("insufficient");
    expect(judgeOutcome(m(40), m(60)).verdict).toBe("improved");
    expect(judgeOutcome(m(40), m(20)).verdict).toBe("worse");
    expect(judgeOutcome(m(40), m(42)).verdict).toBe("flat");
    const db = memDb();
    await recordGrowthAction(db, input({ source: "ozzy_for_komendly", sourceId: "p1", executed: false }), now);
    await settleGrowthActions(db, new Date(now.getTime() + 20 * 86_400_000), () => m(99), async () => false);
    expect(db.rows.find((r) => r.name === "growth_action_outcome")?.props.verdict).toBe("not_executed");
  });
});
