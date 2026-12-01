// style_previews job (jobs/style-previews.ts) against an in-memory db/storage and a fake renderer: no database, no browser, no AI.
// It must make thumbnails and change NOTHING about the ad.
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { RATIO_PIXELS, type AdSpec } from "../../src/lib/ads/contracts";
import { STYLE_PREVIEW_JOB_TYPE, STYLE_PREVIEW_WIDTH, StylePreviewResultSchema, buildStylePreviewPayload, type StylePreviewResult } from "../../src/lib/ads/edit-contract";
import { HIDDEN_LAYOUT_IDS } from "../../src/lib/ads/edit-layouts";
import type { EditDeps } from "../src/jobs/edit";
import type { JobContext } from "../src/jobs/context";
import { runStylePreviews } from "../src/jobs/style-previews";
import { isHeavyType } from "../src/queue/task-budget";
import type { ClaimedJob } from "../src/queue/queue";
import type { StaticRenderInput } from "../src/render/static/types";
import { HANDLERS, NON_AI_TYPES } from "../src/runner";

const WS = "w1";
const RUN = "r1";
const AD = "a1";
const spec = { index: 0, kind: "static", awareness: "problem_aware", angle: "a", hook: "h", headline: "Old headline", body: "Old body", cta: "Buy now", claims: [], visual: { concept: "c", assetKeys: [], layout: "minimal_type", generateImagery: false } } as unknown as AdSpec;

async function world(o: { render?: Record<string, unknown>; vb?: Record<string, unknown>; kind?: string; status?: string; earlier?: StylePreviewResult[] } = {}) {
  const storage = new Map<string, Buffer>();
  const puts: string[] = [];
  const deletes: string[] = [];
  const writes: string[] = [];
  const { width, height } = RATIO_PIXELS["4:5"];
  const png = await sharp({ create: { width, height, channels: 3, background: { r: 10, g: 80, b: 120 } } }).png().toBuffer();
  const ad = {
    id: AD, runId: RUN, workspaceId: WS, kind: o.kind ?? "static", status: o.status ?? "ready", headline: spec.headline, body: spec.body ?? null, cta: spec.cta ?? null,
    visualBrief: { ...spec.visual, spec, editVersion: 3, render: o.render ?? { path: "template", mode: "static", template: "minimal_type" }, ...(o.vb ?? {}) } as Record<string, unknown>,
  };
  const assets = [{ id: "row0", adId: AD, ratio: "4:5", storageKey: `ws/${WS}/runs/${RUN}/ads/${AD}/4x5-v1-1.png`, mime: "image/png", width, height, bytes: png.length }];
  const run = { id: RUN, extraction: {}, brandProfile: null as unknown, ratios: ["4:5"] };
  const earlierRows = (o.earlier ?? []).map((result, i) => ({ id: `old${i}`, result }));
  const db = {
    ad: {
      findUnique: async () => ({ ...JSON.parse(JSON.stringify(ad)), run, assets: assets.map((a) => ({ ...a })) }),
      update: async () => { writes.push("ad.update"); },
    },
    adAsset: { deleteMany: async () => { writes.push("adAsset.deleteMany"); }, createMany: async () => { writes.push("adAsset.createMany"); } },
    adJob: { findMany: async () => earlierRows },
  };
  const store = {
    put: async (key: string, body: Buffer) => { puts.push(key); storage.set(key, body); },
    get: async (key: string) => { const b = storage.get(key); if (!b) throw Object.assign(new Error("missing"), { name: "NoSuchKey" }); return b; },
    exists: async (key: string) => storage.has(key),
    deleteRunObjects: async (keys: string[]) => { for (const k of keys) { deletes.push(k); storage.delete(k); } return keys.length; },
    presignGet: async () => "",
    ping: async () => undefined,
  };
  return { ad, db, store, storage, puts, deletes, writes, snapshot: () => JSON.stringify({ ad, assets }) };
}
type World = Awaited<ReturnType<typeof world>>;

function fakeRenderer(behave: { throwsFor?: (layout: string) => unknown; drawn?: (layout: string) => string; flat?: (layout: string) => boolean } = {}) {
  const layouts: string[] = [];
  const inputs: StaticRenderInput[] = [];
  const render: EditDeps["render"] = async (input) => {
    const layout = input.spec.visual.layout;
    layouts.push(layout);
    inputs.push(input);
    const err = behave.throwsFor?.(layout);
    if (err) throw err;
    await mkdir(input.workDir, { recursive: true });
    const { width, height } = RATIO_PIXELS[input.ratios[0]!];
    // Plain grey pictures: far apart per call so the look-alike filter keeps them, or all the same when `flat`.
    const grey = behave.flat?.(layout) ? 2 : ((layouts.length * 20) % 240) + 20;
    const buf = await sharp({ create: { width, height, channels: 3, background: { r: grey, g: grey, b: grey } } }).png().toBuffer();
    const p = path.join(input.workDir, `f-${layouts.length}.png`);
    await writeFile(p, buf);
    return { files: [{ ratio: input.ratios[0]!, path: p, mime: "image/png", width, height, bytes: buf.length }], template: layout, reports: [{ field: "dark", bodyShown: true, template: behave.drawn ? behave.drawn(layout) : layout }] };
  };
  return { render, layouts, inputs };
}

let seq = 0;
const jobOf = (): ClaimedJob => ({ id: `j${++seq}`, type: STYLE_PREVIEW_JOB_TYPE as unknown as ClaimedJob["type"], runId: RUN, adId: AD, workspaceId: WS, payload: buildStylePreviewPayload({ adId: AD, previewId: "p1", requestedBy: "u1" }) as unknown as Record<string, unknown>, attempts: 1, maxAttempts: 2 });
function ctxOf(w: World, job: ClaimedJob) {
  const aiCalls: string[] = [];
  const provider = { name: "codex", text: async () => { aiCalls.push("text"); throw new Error("ai"); }, image: async () => { aiCalls.push("image"); throw new Error("ai"); }, health: async () => ({ ok: true }) };
  const ctx = { db: w.db, storage: w.store, provider, job, signal: new AbortController().signal, usage: [], now: () => new Date("2026-12-01T12:00:00Z"), config: { scratchDir: os.tmpdir(), assetTtlDays: 35, workerId: "w" }, shared: { renderBrowser: async () => { throw new Error("no browser in tests"); } } } as unknown as JobContext;
  return { ctx, aiCalls };
}
async function run(w: World, r = fakeRenderer()) {
  const job = jobOf();
  const { ctx, aiCalls } = ctxOf(w, job);
  const res = await runStylePreviews(ctx, job, { render: r.render });
  expect(StylePreviewResultSchema.safeParse(res).success).toBe(true);
  return { res, renderer: r, aiCalls };
}

describe("style_previews", () => {
  it("makes a 360px-wide JPEG for every layout this ad can use, leaves out the current and the look-alike ones, and changes nothing", async () => {
    const w = await world();
    const before = w.snapshot();
    const { res, renderer, aiCalls } = await run(w);
    if (!res.ok) throw new Error("expected ok");
    expect(res).toMatchObject({ previewId: "p1", version: 3, ratio: "4:5" });
    const ids = res.layouts.map((l) => l.id);
    expect(ids.length).toBeGreaterThan(3);
    expect(ids).not.toContain("minimal_type"); // the picture the customer already has
    for (const hidden of HIDDEN_LAYOUT_IDS) expect(ids).not.toContain(hidden);
    expect(ids).not.toContain("photo_fullbleed"); // no photo on this brand
    expect(ids).not.toContain("stat_card"); // no real number in the claims
    expect(ids).toContain("quote_thought");
    for (const l of res.layouts) {
      expect(l.key).toBe(`ws/${WS}/runs/${RUN}/ads/${AD}/style-v3-${l.id}.jpg`);
      expect(await sharp(w.storage.get(l.key)!).metadata()).toMatchObject({ width: STYLE_PREVIEW_WIDTH, height: 450, format: "jpeg" });
    }
    // one render per layout, one ratio each, the same brand look; no AI; nothing about the ad touched
    expect(renderer.layouts).toEqual(expect.arrayContaining(ids));
    expect(renderer.inputs.every((i) => i.ratios.length === 1 && i.ratios[0] === "4:5" && (i.usedTemplates ?? []).length === 0)).toBe(true);
    expect(aiCalls).toEqual([]);
    expect(w.writes).toEqual([]);
    expect(w.snapshot()).toBe(before);
  });
  it("leaves out a layout that can't render for this ad (text too long) and keeps the rest", async () => {
    const w = await world();
    const { res } = await run(w, fakeRenderer({ throwsFor: (l) => (l === "pain_list" ? Object.assign(new Error("overflows"), { code: "text_overflow" }) : null) }));
    if (!res.ok) throw new Error("expected ok");
    expect(res.layouts.map((l) => l.id)).not.toContain("pain_list");
    expect(res.layouts.length).toBeGreaterThan(2);
  });
  it("leaves out a layout the renderer quietly swapped for another one (it would carry the wrong name)", async () => {
    const w = await world();
    const { res } = await run(w, fakeRenderer({ drawn: (l) => (l === "testimonial" || l === "before_after" ? "quote_thought" : l) }));
    if (!res.ok) throw new Error("expected ok");
    const ids = res.layouts.map((l) => l.id);
    expect(ids).not.toContain("testimonial");
    expect(ids).not.toContain("before_after");
    expect(ids).toContain("quote_thought"); // the real one is still there
  });
  it("shows a look only once when several layouts come out as the same picture", async () => {
    const w = await world();
    const same = new Set(["before_after", "testimonial", "problem_scene"]);
    const { res } = await run(w, fakeRenderer({ flat: (l) => same.has(l) }));
    if (!res.ok) throw new Error("expected ok");
    const ids = res.layouts.map((l) => l.id);
    expect(ids.filter((id) => same.has(id))).toEqual(["before_after"]); // first one kept, look-alikes dropped
    expect(ids).toContain("quote_thought");
  });
  it("says render_failed when every layout fails for a non-network reason", async () => {
    const w = await world();
    const { res } = await run(w, fakeRenderer({ throwsFor: () => Object.assign(new Error("contrast"), { code: "low_contrast" }) }));
    expect(res).toMatchObject({ ok: false, code: "render_failed" });
    expect(w.puts).toEqual([]);
  });
  it("throws a network blip so the runner retries, and does not leave half a set behind", async () => {
    const w = await world();
    let n = 0;
    const r = fakeRenderer({ throwsFor: () => (++n === 3 ? Object.assign(new Error("fetch failed"), { code: "ECONNRESET" }) : null) });
    const job = jobOf();
    const { ctx } = ctxOf(w, job);
    await expect(runStylePreviews(ctx, job, { render: r.render })).rejects.toThrow(/fetch failed/);
    expect(w.puts.length).toBe(2);
    expect([...w.storage.keys()].filter((k) => k.includes("style-v"))).toEqual([]);
  });
  it("deletes the previous job's pictures (older version) and never a key it just wrote", async () => {
    const stale = `ws/${WS}/runs/${RUN}/ads/${AD}/style-v2-quote_thought.jpg`;
    const same = `ws/${WS}/runs/${RUN}/ads/${AD}/style-v3-quote_thought.jpg`;
    const w = await world({ earlier: [{ ok: true, previewId: "old", version: 2, ratio: "4:5", layouts: [{ id: "quote_thought", key: stale }, { id: "quote_thought", key: same }] }, { ok: false, previewId: "x", code: "render_failed", message: "m" }] });
    w.storage.set(stale, Buffer.from("old"));
    const { res } = await run(w);
    if (!res.ok) throw new Error("expected ok");
    expect(w.deletes).toEqual([stale]);
    expect(w.storage.has(same)).toBe(true);
  });
  it("refuses a flat (AI picture) ad, a not-ready ad and a non-static ad", async () => {
    expect((await run(await world({ render: { path: "composed" } }))).res).toMatchObject({ ok: false, code: "not_editable" });
    expect((await run(await world({ status: "failed" }))).res).toMatchObject({ ok: false, code: "not_editable" });
    expect((await run(await world({ kind: "motion" }))).res).toMatchObject({ ok: false, code: "not_editable" });
  });
  it("is registered with the runner as a no-AI job and counts as heavy (it launches the render browser)", () => {
    expect(HANDLERS[STYLE_PREVIEW_JOB_TYPE]).toBeTypeOf("function");
    expect(NON_AI_TYPES).toContain(STYLE_PREVIEW_JOB_TYPE);
    expect(isHeavyType(STYLE_PREVIEW_JOB_TYPE)).toBe(true);
  });
});
