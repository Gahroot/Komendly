// Pure rules of the ad-edit server code: which image keys an edit may use, how a queue row reads to the customer,
// and which jobs count as "still in flight".
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("../edit-access", () => ({ canEditAds: vi.fn() }));

import { EDIT_ERROR_TEXT, EDIT_JOB_TYPE } from "../edit-contract";
import { EDIT_INFLIGHT_WINDOW_MS, findPendingEditJob, isOwnImageKey, mapEditJob } from "../edit-server";

describe("isOwnImageKey", () => {
  it("accepts this workspace's uploads and brand photos", () => {
    expect(isOwnImageKey("w1", "ws/w1/uploads/c123abc.jpg")).toBe(true);
    expect(isOwnImageKey("w1", "ws/w1/brand/bp_1/assets/9f8e7d.jpg")).toBe(true);
    expect(isOwnImageKey("w1", "ws/w1/brand/bp-1/logo/abc.png")).toBe(true);
  });
  it("refuses run files (rendered ads and the temporary homepage screenshot): the picker never offers them and they expire", () => {
    expect(isOwnImageKey("w1", "ws/w1/runs/r1/ads/a1/4x5-v1.png")).toBe(false);
    expect(isOwnImageKey("w1", "ws/w1/runs/r1/extract/home.jpg")).toBe(false);
  });
  it("refuses other workspaces, other folders, path tricks and odd characters", () => {
    expect(isOwnImageKey("w1", "ws/w2/uploads/x.jpg")).toBe(false);
    expect(isOwnImageKey("w1", "ws/w1x/uploads/x.jpg")).toBe(false);
    expect(isOwnImageKey("w1", "ws/w1/studio/x.jpg")).toBe(false);
    expect(isOwnImageKey("w1", "uploads/x.jpg")).toBe(false);
    expect(isOwnImageKey("w1", "ws/w1/")).toBe(false);
    expect(isOwnImageKey("w1", "ws/w1/uploads/")).toBe(false);
    expect(isOwnImageKey("w1", "ws/w1/uploads/../../w2/uploads/x.jpg")).toBe(false);
    expect(isOwnImageKey("w1", "ws/w1/uploads/./x.jpg")).toBe(false);
    expect(isOwnImageKey("w1", "ws/w1/uploads//x.jpg")).toBe(false);
    expect(isOwnImageKey("w1", "ws/w1/uploads/%2e%2e/x.jpg")).toBe(false);
    expect(isOwnImageKey("w1", "ws/w1/uploads/a b.jpg")).toBe(false);
    expect(isOwnImageKey("w1", "ws/w1/uploads/a\\b.jpg")).toBe(false);
    expect(isOwnImageKey("w1", "https://evil.example/x.jpg")).toBe(false);
  });
});

describe("mapEditJob (what the panel is told)", () => {
  const row = (o: Partial<Parameters<typeof mapEditJob>[0]>) => ({ status: "queued", attempts: 0, maxAttempts: 2, result: null, ...o });
  it("queued, running, succeeded", () => {
    expect(mapEditJob(row({ status: "queued" }))).toEqual({ state: "queued" });
    expect(mapEditJob(row({ status: "running", attempts: 1 }))).toEqual({ state: "running" });
    expect(mapEditJob(row({ status: "succeeded", attempts: 1 }))).toEqual({ state: "done" });
  });
  it("a failed row with attempts left is waiting for the engine's retry: running, not failed", () => {
    expect(mapEditJob(row({ status: "failed", attempts: 1, maxAttempts: 2 }))).toEqual({ state: "running" });
    expect(mapEditJob(row({ status: "failed", attempts: 0, maxAttempts: 2 }))).toEqual({ state: "running" });
  });
  it("out of attempts (the engine marks the row dead; a failed row at the limit is treated the same) or cancelled: failed, with the render_failed text", () => {
    const failed = { state: "failed", error: EDIT_ERROR_TEXT.render_failed };
    expect(mapEditJob(row({ status: "dead", attempts: 2 }))).toEqual(failed);
    expect(mapEditJob(row({ status: "failed", attempts: 2, maxAttempts: 2 }))).toEqual(failed);
    expect(mapEditJob(row({ status: "failed", attempts: 3, maxAttempts: 2 }))).toEqual(failed);
    expect(mapEditJob(row({ status: "canceled" }))).toEqual(failed);
  });
  it("a written result wins over the queue status", () => {
    const ok = { ok: true, editId: "e1", version: 2, ratios: ["4:5", "1:1"] };
    expect(mapEditJob(row({ status: "succeeded", result: ok }))).toEqual({ state: "done", result: ok });
    const bad = { ok: false, editId: "e1", code: "layout_unsupported", message: "raw engine text" };
    expect(mapEditJob(row({ status: "succeeded", result: bad }))).toEqual({ state: "failed", result: bad, error: EDIT_ERROR_TEXT.layout_unsupported });
    // plain failure recorded on a row that is still marked failed-with-retries: the answer is final, don't wait
    expect(mapEditJob(row({ status: "failed", attempts: 1, result: bad })).state).toBe("failed");
  });
  it("a result that doesn't match the contract is ignored (falls back to the queue status)", () => {
    expect(mapEditJob(row({ status: "succeeded", result: { ok: true } }))).toEqual({ state: "done" });
    expect(mapEditJob(row({ status: "running", result: { ok: false, editId: "e", code: "made_up", message: "x" } }))).toEqual({ state: "running" });
  });
});

describe("findPendingEditJob", () => {
  type J = { id: string; payload: unknown; status: string; attempts: number; maxAttempts: number; result: unknown };
  const db = (jobs: J[]) => {
    const findMany = vi.fn(async () => jobs);
    return { db: { adJob: { findMany } } as never, findMany };
  };
  const j = (o: Partial<J>): J => ({ id: "j", payload: { editId: "e1" }, status: "queued", attempts: 0, maxAttempts: 2, result: null, ...o });

  it("asks only for this ad's recent edit jobs that are queued, running or failed, newest first", async () => {
    const { db: d, findMany } = db([]);
    const now = Date.parse("2026-12-01T12:00:00Z");
    await findPendingEditJob(d, "ad1", now);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { adId: "ad1", type: EDIT_JOB_TYPE, status: { in: ["queued", "running", "failed"] }, createdAt: { gte: new Date(now - EDIT_INFLIGHT_WINDOW_MS) } },
      orderBy: { createdAt: "desc" },
    }));
    expect(EDIT_INFLIGHT_WINDOW_MS).toBe(10 * 60 * 1000);
  });
  it("queued and running count; a failed row counts only while it has attempts left and no plain result", async () => {
    expect((await findPendingEditJob(db([j({ id: "q", status: "queued" })]).db, "ad1"))?.id).toBe("q");
    expect((await findPendingEditJob(db([j({ id: "r", status: "running" })]).db, "ad1"))?.id).toBe("r");
    expect((await findPendingEditJob(db([j({ id: "f", status: "failed", attempts: 1 })]).db, "ad1"))?.id).toBe("f");
    expect(await findPendingEditJob(db([j({ status: "failed", attempts: 2 })]).db, "ad1")).toBeNull();
    const plain = { ok: false, editId: "e1", code: "text_too_long", message: "x" };
    expect(await findPendingEditJob(db([j({ status: "failed", attempts: 1, result: plain })]).db, "ad1")).toBeNull();
    expect(await findPendingEditJob(db([]).db, "ad1")).toBeNull();
  });
  it("skips a finished newest row and still finds an older live one", async () => {
    const plain = { ok: false, editId: "e2", code: "text_too_long", message: "x" };
    const found = await findPendingEditJob(db([j({ id: "newest", status: "failed", attempts: 1, result: plain }), j({ id: "older", status: "running", payload: { editId: "e1" } })]).db, "ad1");
    expect(found).toEqual({ id: "older", payload: { editId: "e1" } });
  });
});
