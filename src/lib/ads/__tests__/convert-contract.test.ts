import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONVERT_DAILY_LIMIT_PER_WORKSPACE,
  CONVERT_PASS_LIMIT,
  CONVERT_PASS_PERIOD_DAYS,
  CONVERT_ERROR_CODES,
  CONVERT_ERROR_TEXT,
  CONVERT_JOB_TYPE,
  ConvertJobPayloadSchema,
  ConvertJobResultSchema,
  MAKE_EDITABLE_FLAG,
  buildConvertJobPayload,
  convertAlreadyDone,
  convertFail,
  convertOk,
  isFlatAd,
  mapConvertJob,
  parseConvertJobPayload,
} from "../convert-contract";

const SPEC = { headline: "h", visual: { layout: "minimal_type", assetKeys: [] } };
const flat = (over: Record<string, unknown> = {}) => ({ kind: "static", visualBrief: { render: { path: "composed" }, spec: SPEC, ...over } });

describe("constants", () => {
  it("job type, flag key and the daily limit are the agreed ones", () => {
    expect(CONVERT_JOB_TYPE).toBe("convert_flat");
    expect(MAKE_EDITABLE_FLAG).toBe("make_editable");
    expect(CONVERT_DAILY_LIMIT_PER_WORKSPACE).toBe(10);
  });
  it("the editor pass allows 20 conversions over its 30 days (about $2 of image cost), and says so in plain words", () => {
    expect(CONVERT_PASS_LIMIT).toBe(20);
    expect(CONVERT_PASS_PERIOD_DAYS).toBe(30);
    expect(CONVERT_ERROR_TEXT.pass_limit).toContain("20 ads");
    expect(CONVERT_ERROR_TEXT.pass_limit).not.toMatch(/unlimited|no such limit/i);
  });
  it("every error code has a plain-words message: no jargon, no promises, nothing 'unlimited'", () => {
    expect(Object.keys(CONVERT_ERROR_TEXT).sort()).toEqual([...CONVERT_ERROR_CODES].sort());
    expect(CONVERT_ERROR_TEXT.erase_failed).toBe("We couldn't clean this one up. Nothing was changed.");
    for (const t of Object.values(CONVERT_ERROR_TEXT)) {
      expect(t).not.toMatch(/plate|layer|render|unlimited|guarantee|api|json|erase/i);
      expect(t.length).toBeGreaterThan(20);
    }
    for (const c of ["erase_failed", "text_left", "render_failed"] as const) expect(CONVERT_ERROR_TEXT[c]).toMatch(/Nothing was changed/);
  });
});

describe("payload + result", () => {
  it("build and parse round-trip; ids must be safe inside a storage key", () => {
    const p = buildConvertJobPayload({ adId: "a1", convertId: "c_1-x", requestedBy: "u1" });
    expect(p).toEqual({ adId: "a1", convertId: "c_1-x", requestedBy: "u1" });
    expect(parseConvertJobPayload(JSON.parse(JSON.stringify(p)))).toEqual(p);
    for (const bad of [{ adId: "", convertId: "c", requestedBy: "u" }, { adId: "a", convertId: "../x", requestedBy: "u" }, { adId: "a", convertId: "c", requestedBy: "" }, { adId: "a", convertId: "x".repeat(81), requestedBy: "u" }, { adId: "a", requestedBy: "u" }]) {
      expect(ConvertJobPayloadSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
  it("results: ok carries the version, a failure carries its code and the plain message", () => {
    expect(convertOk(3, "c1")).toEqual({ ok: true, convertId: "c1", version: 3 });
    expect(ConvertJobResultSchema.safeParse(convertOk(1)).success).toBe(true);
    for (const code of CONVERT_ERROR_CODES) {
      const f = convertFail(code, "c1");
      expect(f).toEqual({ ok: false, convertId: "c1", code, message: CONVERT_ERROR_TEXT[code] });
      expect(ConvertJobResultSchema.safeParse(f).success).toBe(true);
    }
    expect(ConvertJobResultSchema.safeParse({ ok: false, code: "nope", message: "x" }).success).toBe(false);
  });
});

describe("isFlatAd", () => {
  it("only a still, composed ad with a stored spec", () => {
    expect(isFlatAd(flat())).toBe(true);
    expect(isFlatAd({ kind: "motion", visualBrief: flat().visualBrief })).toBe(false);
    expect(isFlatAd(flat({ render: { path: "template" } }))).toBe(false);
    expect(isFlatAd(flat({ render: undefined }))).toBe(false);
    expect(isFlatAd(flat({ spec: undefined }))).toBe(false);
    expect(isFlatAd(flat({ locked: true }))).toBe(false);
    expect(isFlatAd(flat({ bonusKind: "story" }))).toBe(false);
    expect(isFlatAd({ kind: "static", visualBrief: null })).toBe(false);
  });
});

describe("convertAlreadyDone", () => {
  it("true when the history or the marker carries the id", () => {
    expect(convertAlreadyDone({ edits: [{ id: "c1" }] }, "c1")).toBe(true);
    expect(convertAlreadyDone({ converted: { convertId: "c1" } }, "c1")).toBe(true);
    expect(convertAlreadyDone({ edits: [{ id: "c0" }], converted: { convertId: "c0" } }, "c1")).toBe(false);
    expect(convertAlreadyDone(null, "c1")).toBe(false);
  });
});

describe("mapConvertJob", () => {
  const job = (o: Partial<{ status: string; attempts: number; maxAttempts: number; result: unknown }> = {}) => ({ status: "queued", attempts: 0, maxAttempts: 2, result: null, ...o });
  it("queue states in plain terms; a written result wins over the row status", () => {
    expect(mapConvertJob(job())).toEqual({ state: "queued" });
    expect(mapConvertJob(job({ status: "running" }))).toEqual({ state: "running" });
    expect(mapConvertJob(job({ status: "succeeded" }))).toEqual({ state: "done" });
    expect(mapConvertJob(job({ status: "succeeded", result: convertOk(2, "c") }))).toEqual({ state: "done", result: convertOk(2, "c") });
    const f = convertFail("text_left", "c");
    expect(mapConvertJob(job({ status: "succeeded", result: f }))).toEqual({ state: "failed", result: f, error: CONVERT_ERROR_TEXT.text_left });
  });
  it("a failed row the engine will retry still reads as running; a dead one is a plain failure", () => {
    expect(mapConvertJob(job({ status: "failed", attempts: 1 }))).toEqual({ state: "running" });
    expect(mapConvertJob(job({ status: "dead", attempts: 2 }))).toMatchObject({ state: "failed", error: CONVERT_ERROR_TEXT.erase_failed });
    expect(mapConvertJob(job({ status: "failed", attempts: 2 }))).toMatchObject({ state: "failed" });
  });
});

describe("shared with the engine image", () => {
  it("the contract file is pure (zod only) and engine/Dockerfile copies it", () => {
    const src = readFileSync(path.join(__dirname, "../convert-contract.ts"), "utf8");
    const imports = [...src.matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1]);
    expect(imports).toEqual(["zod"]);
    const docker = readFileSync(path.join(__dirname, "../../../../engine/Dockerfile"), "utf8");
    expect(docker).toContain("COPY src/lib/ads/convert-contract.ts src/lib/ads/convert-contract.ts");
  });
});
