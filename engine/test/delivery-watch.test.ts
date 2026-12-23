import { describe, expect, it, vi } from "vitest";
import {
  DELIVERY_ALERT_TO, alertEmail, isStorySourceDeath, requeueAd, detectDeadJobs, detectMissingObjects, detectNoAssets, detectStuckAds, detectStuckRuns,
  detectShortPaidRuns, detectUndeliveredCheckouts, processFindings, type Finding,
} from "../src/jobs/delivery-watch";

const now = new Date("2026-11-28T12:00:00Z");
const ad = { id: "a1", kind: "static", runId: "r1", workspaceId: "w" };

/** db whose $transaction runs on itself; records created jobs/events. */
function fakeDb(over: Record<string, unknown> = {}) {
  const jobs: { type: string; adId: string; payload: unknown }[] = [];
  const events: { props: Record<string, unknown> }[] = [];
  const db: Record<string, unknown> = {
    ad: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), groupBy: vi.fn().mockResolvedValue([]), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    adAsset: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
    adJob: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), groupBy: vi.fn().mockResolvedValue([]), create: vi.fn(async (a: { data: (typeof jobs)[number] }) => (jobs.push(a.data), { id: "j" })) },
    adRun: { findMany: vi.fn().mockResolvedValue([]) },
    creditLedger: { findMany: vi.fn().mockResolvedValue([]) },
    adsEvent: {
      findMany: vi.fn(async () => events.map((e) => ({ props: e.props })).reverse()),
      create: vi.fn(async (a: { data: { props: Record<string, unknown> } }) => (events.push(a.data), { id: "e" })),
    },
    adsWorkspace: { findMany: vi.fn().mockResolvedValue([{ id: "w", name: "Acme", ownerId: "u" }]) },
    user: { findMany: vi.fn().mockResolvedValue([{ id: "u", email: "buyer@acme.com" }]) },
    ...over,
  };
  db.$transaction = (f: (t: unknown) => unknown) => f(db);
  return { db: db as never, jobs, events, raw: db as Record<string, Record<string, ReturnType<typeof vi.fn>>> };
}

describe("delivery watch detectors", () => {
  it("(a) re-queues a ready ad with no files with a fresh QC budget", async () => {
    const f = fakeDb();
    f.raw.ad!.findMany!.mockResolvedValue([{ ...ad, visualBrief: {} }]);
    const [x] = await detectNoAssets({ db: f.db, now }, ["w"]);
    expect(x).toMatchObject({ kind: "no_assets", adId: "a1" });
    expect(await x!.heal!()).toBe(true);
    expect(f.raw.ad!.updateMany!.mock.calls[0]![0]).toEqual({ where: { id: "a1", status: { in: ["ready"] } }, data: { status: "planned", qcAttempts: 0 } });
    expect(f.jobs[0]).toMatchObject({ type: "render_static", adId: "a1" });
  });

  it("(b) flags only definite 404s and heals by re-render", async () => {
    const f = fakeDb();
    f.raw.adAsset!.findMany!.mockResolvedValue([{ id: "s1", storageKey: "ws/w/runs/r1/a.png", ad }, { id: "s2", storageKey: "ws/w/runs/r1/b.png", ad: { ...ad, id: "a2" } }]);
    const exists = vi.fn(async (k: string) => !k.endsWith("a.png"));
    const out = await detectMissingObjects({ db: f.db, now, storage: { exists } }, ["w"], 4, () => 0);
    expect(out.map((o) => o.key)).toEqual(["missing_object:a1"]);
    expect(await detectMissingObjects({ db: f.db, now, storage: { exists: async () => { throw new Error("timeout"); } } }, ["w"])).toEqual([]);
    expect(await detectMissingObjects({ db: f.db, now }, ["w"])).toEqual([]); // no HEAD support: skip
  });

  it("(c) stuck run: finalize only when nothing is left", async () => {
    const f = fakeDb();
    f.raw.adRun!.findMany!.mockResolvedValue([{ id: "r1", workspaceId: "w", status: "generating" }]);
    f.raw.adJob!.groupBy!.mockResolvedValue([{ runId: "r1", _count: { _all: 2 } }]);
    const [x] = await detectStuckRuns({ db: f.db, now }, ["w"]);
    expect(x).toMatchObject({ kind: "stuck_run", runId: "r1" });
    expect(x!.heal).toBeUndefined();
    const where = f.raw.adRun!.findMany!.mock.calls[0]![0].where;
    expect(where.OR[0].confirmedAt.lt).toEqual(new Date(now.getTime() - 45 * 60_000));
  });

  it("(d) stuck ad without an open job is re-queued; one with a job is left alone", async () => {
    const f = fakeDb();
    f.raw.ad!.findMany!.mockResolvedValue([{ ...ad, status: "rendering", visualBrief: {}, qcReport: null }, { ...ad, id: "a2", status: "qc", visualBrief: {}, qcReport: null }]);
    f.raw.adJob!.findMany!.mockResolvedValue([{ adId: "a2" }]);
    const out = await detectStuckAds({ db: f.db, now }, ["w"]);
    expect(out.map((o) => o.adId)).toEqual(["a1"]);
    expect(f.raw.adJob!.findMany).toHaveBeenCalledTimes(1);
    expect(await out[0]!.heal!()).toBe(true);
    expect(f.raw.ad!.updateMany!.mock.calls[0]![0].where.status).toEqual({ in: ["planned", "rendering", "qc"] });
  });

  it("(e) dead jobs are reported, not healed", async () => {
    const f = fakeDb();
    f.raw.adJob!.findMany!.mockResolvedValue([{ id: "j1", type: "render_static", runId: "r1", adId: "a1", workspaceId: null, lastError: "boom", run: { workspaceId: "w" } }]);
    const [x] = await detectDeadJobs({ db: f.db, now }, ["w"]);
    expect(x).toMatchObject({ kind: "dead_job", workspaceId: "w", jobId: "j1", detail: "render_static dead: boom" });
    expect(x!.heal).toBeUndefined();
  });

  it("(d) a locked bonus story waiting for its source image is neither alerted nor re-queued", async () => {
    const f = fakeDb();
    const story = { locked: true, bonusKind: "story", bonusOf: "src1" };
    f.raw.ad!.findMany!.mockResolvedValue([{ ...ad, status: "planned", visualBrief: story, qcReport: null }]);
    expect(await detectStuckAds({ db: f.db, now }, ["w"])).toEqual([]); // source has 0 assets (count mock = 0)
    expect(f.raw.ad!.updateMany!).not.toHaveBeenCalled();
  });

  it("requeueAd refuses a bonus story whose source has no image, but re-queues a normal ad", async () => {
    const f = fakeDb();
    const story = { locked: true, bonusKind: "story", bonusOf: "src1" };
    expect(await requeueAd(f.db, { ...ad, visualBrief: story }, ["failed"], "ops-agent qc refill")).toBe(false);
    expect(f.jobs).toHaveLength(0);
    expect(await requeueAd(f.db, { ...ad, visualBrief: {} }, ["failed"], "ops-agent qc refill")).toBe(true);
    expect(f.jobs).toHaveLength(1);
  });

  it("(e) dead jobs from a bonus story giving up on its source image are not reported", async () => {
    const f = fakeDb();
    f.raw.adJob!.findMany!.mockResolvedValue([
      { id: "j1", type: "render_static", runId: "r1", adId: "a1", workspaceId: null, lastError: "bonus story source s1 has no image yet (planned) (gave up after 60 waits)", run: { workspaceId: "w" } },
      { id: "j2", type: "render_static", runId: "r1", adId: "a2", workspaceId: null, lastError: "bonus story source ended failed_qc", run: { workspaceId: "w" } },
      { id: "j3", type: "render_static", runId: "r1", adId: "a3", workspaceId: null, lastError: "boom", run: { workspaceId: "w" } },
    ]);
    expect((await detectDeadJobs({ db: f.db, now }, ["w"])).map((x) => x.jobId)).toEqual(["j3"]);
    expect(isStorySourceDeath("bonus story source x has no image yet")).toBe(true);
    expect(isStorySourceDeath("render_static failed: bonus story source")).toBe(false);
  });

  it("(f) purchase with no completed run with ready ads", async () => {
    const f = fakeDb();
    f.raw.creditLedger!.findMany!.mockResolvedValue([
      { id: "l1", workspaceId: "w", reason: "topup", delta: 10, createdAt: now },
      { id: "l2", workspaceId: "w", reason: "topup", delta: 10, createdAt: now },
      { id: "l3", workspaceId: "ok", reason: "subscription_grant", delta: 40, createdAt: now },
    ]);
    f.raw.ad!.findMany!.mockResolvedValue([{ workspaceId: "ok" }]);
    const out = await detectUndeliveredCheckouts({ db: f.db, now }, ["w", "ok"]);
    expect(f.raw.ad!.findMany).toHaveBeenCalledTimes(1);
    expect(out.map((o) => o.key)).toEqual(["undelivered_checkout:w"]);
  });
});

describe("processFindings: heal, record, alert once per 6h", () => {
  it("first sighting heals + alerts; repeat is silent; a healed issue that comes back alerts once as unresolved", async () => {
    const f = fakeDb();
    const send = vi.fn().mockResolvedValue(undefined);
    const heal = vi.fn().mockResolvedValue(true);
    const stuck: Finding = { kind: "stuck_ad", key: "stuck_ad:a1", workspaceId: "w", adId: "a1", runId: "r1", detail: "x", heal };
    const dead: Finding = { kind: "dead_job", key: "dead_job:j1", workspaceId: "w", jobId: "j1", detail: "y" };
    const d = { db: f.db, now, send, env: {} };

    const r1 = await processFindings(d, [stuck, dead]);
    expect(r1).toMatchObject({ found: 2, recorded: 2, healed: 1, alerted: true });
    expect(f.events.map((e) => [e.props.key, e.props.healed])).toEqual([["stuck_ad:a1", true], ["dead_job:j1", false]]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].to).toBe(DELIVERY_ALERT_TO);
    expect(send.mock.calls[0]![0].text).toContain("buyer@acme.com");

    const r2 = await processFindings(d, [dead]);
    expect(r2.recorded).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);

    const r3 = await processFindings(d, [stuck]);
    expect(heal).toHaveBeenCalledTimes(1);
    expect(r3).toMatchObject({ recorded: 1, healed: 0 });
    expect(f.events.at(-1)!.props.key).toBe("stuck_ad:a1#unresolved");
    expect(send).toHaveBeenCalledTimes(2);

    await processFindings(d, [stuck]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("only one healing finding per ad", async () => {
    const f = fakeDb();
    const h1 = vi.fn().mockResolvedValue(true), h2 = vi.fn().mockResolvedValue(true);
    const r = await processFindings({ db: f.db, now, send: vi.fn() }, [
      { kind: "no_assets", key: "no_assets:a1", workspaceId: "w", adId: "a1", detail: "", heal: h1 },
      { kind: "missing_object", key: "missing_object:a1", workspaceId: "w", adId: "a1", detail: "", heal: h2 },
    ]);
    expect(r.found).toBe(1);
    expect(h2).not.toHaveBeenCalled();
  });

  it("alert subject says when someone needs to act", () => {
    const m = alertEmail([{ kind: "dead_job", key: "k", workspaceId: "w", detail: "d", healed: false }], new Map(), "https://x");
    expect(m.subject).toBe("Komendly delivery: 1 paid issue needs you");
    expect(m.text).toContain("[NEEDS YOU] Job dead");
  });
});

describe("(g) paid pack failed, reaped or short", () => {
  const run = (id: string, status: string, error: string | null = null, workspaceId = "w") => ({ id, workspaceId, status, error, staticCount: 10, motionCount: 1 });
  const ready = (runId: string, n: number, extra: Record<string, unknown> = {}) => Array.from({ length: n }, () => ({ runId, qcReport: null, visualBrief: null, ...extra }));
  function setup() {
    const f = fakeDb({
      adsWorkspace: { findMany: vi.fn().mockResolvedValue([{ id: "w", name: "Acme", ownerId: "u" }, { id: "int", name: "Us", ownerId: "ui" }]) },
      user: { findMany: vi.fn().mockResolvedValue([{ id: "u", email: "buyer@acme.com" }, { id: "ui", email: "ops@komendly.com" }]) },
    });
    f.raw.adRun!.findMany!.mockResolvedValue([
      run("full", "completed"),
      run("short", "partial"),
      run("failed", "failed", "no ad passed QC"),
      run("reaped", "completed", "reaped: run abandoned or stuck"),
      run("internal", "failed", "no ad passed QC", "int"),
    ]);
    f.raw.ad!.findMany!.mockResolvedValue([
      ...ready("full", 11),
      ...ready("short", 5), ...ready("short", 3, { qcReport: { replacedBy: "x" } }), ...ready("short", 2, { visualBrief: { locked: true, bonus: { kind: "story" } } }),
      ...ready("reaped", 11),
    ]);
    return f;
  }

  it("flags failed, reaped and short paid runs with promised vs ready, skips full and internal runs", async () => {
    const f = setup();
    const out = await detectShortPaidRuns({ db: f.db, now }, ["w", "int"]);
    expect(out.map((o) => o.key)).toEqual(["short_pack:short", "short_pack:failed", "short_pack:reaped"]);
    expect(out[0]).toMatchObject({ kind: "short_pack", runId: "short", workspaceId: "w" });
    expect(out[0]!.detail).toMatch(/short pack; 5\/11 ads ready \(workspace w\)/);
    expect(out[1]!.detail).toMatch(/^run failed: no ad passed QC; 0\/11/);
    expect(out[2]!.detail).toMatch(/^run reaped: reaped: run abandoned or stuck; 11\/11/);
    const where = f.raw.adRun!.findMany!.mock.calls[0]![0].where;
    expect(where).toMatchObject({ isTrial: false, kind: { notIn: ["gift", "nurture"] } });
  });

  it("alerts the owner once per run, even after the 6h dedupe window", async () => {
    const f = setup();
    const sent: { subject: string; text: string }[] = [];
    const send = vi.fn(async (m: { subject: string; text: string }) => void sent.push(m));
    const first = await processFindings({ db: f.db, now, send: send as never }, await detectShortPaidRuns({ db: f.db, now }, ["w"]));
    expect(first).toMatchObject({ recorded: 3, alerted: true });
    expect(sent[0]!.text).toMatch(/Paid pack failed or short: Acme <buyer@acme.com> \(w\) run short/);
    // The detector sees the recorded events (all-time, by run) and stays silent a week later.
    f.raw.adsEvent!.findMany!.mockImplementation(async () => f.events.map((e) => ({ props: e.props })));
    const later = new Date(now.getTime() + 7 * 86_400_000);
    expect(await detectShortPaidRuns({ db: f.db, now: later }, ["w"])).toEqual([]);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
