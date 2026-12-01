// convert_flat job ("Make this ad editable", jobs/convert-flat.ts) against an in-memory db/storage, a fake provider and a fake renderer:
// no database, no browser, no real AI. Undo goes through the REAL edit_static job (jobs/edit.ts).
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { RATIO_PIXELS, type AdSpec, type Ratio } from "../../src/lib/ads/contracts";
import { CONVERT_DAILY_LIMIT_PER_WORKSPACE, CONVERT_ERROR_TEXT, CONVERT_JOB_TYPE, ConvertJobResultSchema, buildConvertJobPayload, type ConvertJobResult } from "../../src/lib/ads/convert-contract";
import { EDIT_JOB_TYPE, buildEditJobPayload } from "../../src/lib/ads/edit-contract";
import { runConvertFlat, pickSourceRow, verifiedClean, leftoverIsText, type ConvertDeps } from "../src/jobs/convert-flat";
import { runEditStatic, type EditRenderOut } from "../src/jobs/edit";
import { PermanentJobError, type JobContext } from "../src/jobs/context";
import type { ClaimedJob } from "../src/queue/queue";
import { isHeavyType } from "../src/queue/task-budget";
import { HANDLERS, AI_TYPES, NON_AI_TYPES } from "../src/runner";

const NOW = new Date("2026-12-01T12:00:00Z");
const WS = "w1";
const RUN = "r1";
const AD = "a1";

const spec = { index: 0, kind: "static", awareness: "problem_aware", angle: "a", hook: "h", headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now", claims: [], visual: { concept: "c", assetKeys: [], layout: "minimal_type", generateImagery: false } } as unknown as AdSpec;

type Row = { id: string; adId: string; ratio: string; storageKey: string; mime: string; width: number; height: number; bytes: number; expiresAt: Date | null };
const solid = (w: number, h: number, shade: number) => sharp({ create: { width: w, height: h, channels: 3, background: { r: shade % 256, g: 80, b: 120 } } });
const pngOf = (w: number, h: number, shade: number) => solid(w, h, shade).png().toBuffer();
const jpgOf = (w: number, h: number, shade: number) => solid(w, h, shade).jpeg().toBuffer();

async function world(o: { render?: Record<string, unknown>; ratios?: Ratio[]; vb?: Record<string, unknown>; status?: string; kind?: string; dayJobs?: number; noSpec?: boolean } = {}) {
  const storage = new Map<string, Buffer>();
  const puts: string[] = [];
  const deletes: string[] = [];
  const rows: Row[] = [];
  const ratios = o.ratios ?? ["4:5", "9:16"];
  let n = 0;
  for (const r of ratios) {
    const { width, height } = RATIO_PIXELS[r];
    for (const [mime, ext, body] of [["image/png", "png", await pngOf(width, height, 10)], ["image/jpeg", "jpg", await jpgOf(width, height, 10)]] as const) {
      const key = `ws/${WS}/runs/${RUN}/ads/${AD}/${r.replace(":", "x")}-v1-1.${ext}`;
      storage.set(key, body);
      rows.push({ id: `row${n++}`, adId: AD, ratio: r, storageKey: key, mime, width, height, bytes: body.length, expiresAt: null });
    }
  }
  const pv = await jpgOf(540, 960, 10);
  storage.set(`ws/${WS}/runs/${RUN}/ads/${AD}/preview-1.jpg`, pv);
  rows.push({ id: `row${n++}`, adId: AD, ratio: "preview", storageKey: `ws/${WS}/runs/${RUN}/ads/${AD}/preview-1.jpg`, mime: "image/jpeg", width: 540, height: 960, bytes: pv.length, expiresAt: null });
  const ad = {
    id: AD, runId: RUN, workspaceId: WS, kind: o.kind ?? "static", status: o.status ?? "ready", headline: spec.headline, body: spec.body ?? null, cta: spec.cta ?? null,
    visualBrief: { ...spec.visual, ...(o.noSpec ? {} : { spec }), render: o.render ?? { path: "composed", attempts: 1 }, branding: { required: true, applied: true, code: "abc" }, ...(o.vb ?? {}) } as Record<string, unknown>,
  };
  const run = { id: RUN, extraction: {}, brandProfile: null as unknown, ratios };
  const w = { ad, rows, storage, puts, deletes, run, hooks: { failCreate: false }, jobsCounted: [] as unknown[], tx: { open: false, outside: [] as string[] } };
  const mutate = (what: string) => { if (!w.tx.open) w.tx.outside.push(what); };
  const dbCore = {
    ad: {
      findUnique: async ({ where, include, select }: { where: { id: string }; include?: unknown; select?: Record<string, boolean> }) => {
        if (where.id !== AD) return null;
        const base = JSON.parse(JSON.stringify(ad)) as Record<string, unknown>;
        if (include) return { ...base, run, assets: rows.map((r) => ({ ...r })) };
        if (select) return Object.fromEntries(Object.keys(select).map((k) => [k, base[k]]));
        return base;
      },
      update: async ({ data }: { data: Record<string, unknown> }) => { mutate("ad.update"); Object.assign(ad, data); return ad; },
    },
    adAsset: {
      findMany: async ({ select }: { where: unknown; select?: Record<string, boolean> }) => rows.map((r) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, (r as Record<string, unknown>)[k]])) : { ...r })),
      deleteMany: async ({ where }: { where: { id?: { in: string[] } } }) => {
        mutate("adAsset.deleteMany");
        const ids = new Set(where.id?.in ?? rows.map((r) => r.id));
        for (let i = rows.length - 1; i >= 0; i--) if (ids.has(rows[i]!.id)) rows.splice(i, 1);
      },
      createMany: async ({ data }: { data: Array<Omit<Row, "id">> }) => {
        mutate("adAsset.createMany");
        if (w.hooks.failCreate) throw new Error("db write failed");
        for (const d of data) rows.push({ ...d, id: `row${n++}` });
      },
    },
    adJob: { count: async (args: unknown) => { w.jobsCounted.push(args); return o.dayJobs ?? 0; } },
    $executeRaw: async () => 0,
  };
  const db = {
    ...dbCore,
    $transaction: async <T>(fn: (tx: typeof dbCore) => Promise<T>): Promise<T> => {
      w.tx.open = true;
      const snap = JSON.parse(JSON.stringify({ ad, rows }));
      try {
        return await fn(dbCore);
      } catch (e) {
        Object.assign(ad, snap.ad);
        rows.splice(0, rows.length, ...snap.rows.map((r: Row) => ({ ...r, expiresAt: r.expiresAt ? new Date(r.expiresAt) : null })));
        throw e;
      } finally {
        w.tx.open = false;
      }
    },
  };
  const store = {
    put: async (key: string, body: Buffer) => { puts.push(key); storage.set(key, body); },
    get: async (key: string) => {
      const b = storage.get(key);
      if (!b) throw Object.assign(new Error("The specified key does not exist."), { name: "NoSuchKey" });
      return b;
    },
    exists: async (key: string) => storage.has(key),
    deleteRunObjects: async (keys: string[]) => { for (const k of keys) { deletes.push(k); storage.delete(k); } return keys.length; },
    presignGet: async () => "",
    ping: async () => undefined,
  };
  return { ...w, db, store, snapshot: () => JSON.stringify({ ad, rows: rows.map((r) => ({ ...r })) }) };
}
type World = Awaited<ReturnType<typeof world>>;

const READ = { textBlocks: [{ role: "headline", text: "Fresh bread\ndaily", box: { x: 0.08, y: 0.08, w: 0.84, h: 0.24 } }, { role: "subline", text: "Baked at 5am.", box: { x: 0.08, y: 0.34, w: 0.5, h: 0.04 } }, { role: "cta", text: "Order now", box: { x: 0.08, y: 0.42, w: 0.3, h: 0.04 } }], overlays: [{ kind: "watermark", box: { x: 0.7, y: 0.92, w: 0.27, h: 0.05 } }], textSide: "top", background: "light", hasPhoto: true };
const CLEAN = { designedText: [], incidentalText: [], overlayLeft: false, ghosting: false, addedSomething: false, sceneChanged: false, notes: "" };

interface Script { verify?: Array<Record<string, unknown>>; imageThrows?: (n: number) => unknown; read?: unknown }
/** Fake provider: counts calls, answers the vision read and the verification from a script; the "edited" picture is the same colour as the original (no drift). */
function fakeProvider(s: Script = {}) {
  const log = { image: [] as Array<{ prompt: string; size: string; refs: number }>, text: 0, verify: 0, read: 0 };
  const provider = {
    name: "codex" as const,
    text: async (req: { prompt: string }) => {
      log.text++;
      const usage = { costMicros: 100, latencyMs: 1 };
      if (req.prompt.startsWith("Image 1 is a finished social ad")) { log.read++; return { text: "", json: s.read ?? READ, usage }; }
      const v = s.verify?.[Math.min(log.verify, (s.verify?.length ?? 1) - 1)] ?? CLEAN;
      log.verify++;
      return { text: "", json: v, usage };
    },
    image: async (req: { prompt: string; size: string; references?: unknown[] }) => {
      log.image.push({ prompt: req.prompt, size: req.size, refs: req.references?.length ?? 0 });
      const err = s.imageThrows?.(log.image.length);
      if (err) throw err;
      return { png: await pngOf(1024, 1280, 10), width: 1024, height: 1280, usage: { costMicros: 90_000, latencyMs: 1 } };
    },
    health: async () => ({ ok: true }),
  };
  return { provider, log };
}

/** Fake renderer: real PNG+JPEG files at the exact ratio sizes; records its input. */
function fakeRenderer(behave: { template?: string } = {}) {
  const calls: Array<Parameters<NonNullable<ConvertDeps["render"]>>[0]> = [];
  const render: ConvertDeps["render"] = async (input) => {
    calls.push(input);
    await mkdir(input.workDir, { recursive: true });
    const files: EditRenderOut["files"] = [];
    for (const ratio of input.ratios) {
      const { width, height } = RATIO_PIXELS[ratio];
      for (const [mime, ext, buf] of [["image/png", "png", await pngOf(width, height, 200 + calls.length)], ["image/jpeg", "jpg", await jpgOf(width, height, 200 + calls.length)]] as const) {
        const p = path.join(input.workDir, `f-${ratio.replace(":", "x")}.${ext}`);
        await writeFile(p, buf);
        files.push({ ratio, path: p, mime, width, height, bytes: buf.length });
      }
    }
    return { files, template: behave.template ?? "plate_overlay", reports: [{ field: "dark", bodyShown: true }] };
  };
  return { render, calls };
}

let seq = 0;
const jobOf = (payload: unknown, type: string = CONVERT_JOB_TYPE): ClaimedJob => ({ id: `j${++seq}`, type: type as unknown as ClaimedJob["type"], runId: RUN, adId: AD, workspaceId: WS, payload: payload as Record<string, unknown>, attempts: 1, maxAttempts: 3 });
const convJob = (convertId = "c1") => jobOf(buildConvertJobPayload({ adId: AD, convertId, requestedBy: "u1" }));

function ctxOf(w: World, job: ClaimedJob, provider: unknown) {
  return {
    db: w.db, storage: w.store, provider, job, signal: new AbortController().signal, usage: [], now: () => NOW,
    config: { scratchDir: os.tmpdir(), assetTtlDays: 35, workerId: "w" },
    shared: { renderBrowser: async () => { throw new Error("no browser in tests"); } },
  } as unknown as JobContext;
}
async function convert(w: World, p: ReturnType<typeof fakeProvider>, job = convJob(), r = fakeRenderer()) {
  const res = await runConvertFlat(ctxOf(w, job, p.provider), job, { render: r.render });
  expect(ConvertJobResultSchema.safeParse(res).success).toBe(true);
  return { res, renderer: r };
}
const vbOf = (w: World) => w.ad.visualBrief as Record<string, any>;
const keysOf = (w: World) => [...w.storage.keys()].sort();
const code = (r: ConvertJobResult) => (r.ok ? null : r.code);

describe("convert_flat: happy path", () => {
  it("erases once, renders live text at every ratio, swaps png+jpeg+preview rows, keeps the original rows for Undo", async () => {
    const w = await world();
    const original = w.rows.map((r) => ({ ...r }));
    const p = fakeProvider();
    const { res, renderer } = await convert(w, p);
    expect(res).toEqual({ ok: true, convertId: "c1", version: 1 });
    // exactly one image edit, from the delivered 4:5 picture, through the job's provider
    expect(p.log.image).toHaveLength(1);
    expect(p.log.image[0]!.refs).toBe(1);
    expect(p.log.image[0]!.prompt).toMatch(/Remove every piece of designed ad text/);
    expect(p.log.image[0]!.prompt).toMatch(/pill/);
    // the renderer got the plate as the named background, the ad's own words, and a provider that refuses the image model
    const input = renderer.calls[0]!;
    const plateKey = input.spec.visual.assetKeys[0]!;
    expect(plateKey).toMatch(/^ws\/w1\/runs\/r1\/ads\/a1\/plate-cc1\.png$/);
    expect(input.spec.visual.layout).toBe("plate_overlay");
    expect(input.spec).toMatchObject({ headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now" });
    expect(input.brand.plates?.[plateKey]).toMatchObject({ zone: expect.stringMatching(/top|bottom|left/) });
    expect(input.ratios).toEqual(["4:5", "9:16"]);
    await expect(input.provider.image({} as never)).rejects.toThrow(/no AI/);
    // ad: now an editable plate ad, text columns kept, no brand mark owed
    const vb = vbOf(w);
    expect(vb.render).toMatchObject({ path: "template", template: "plate_overlay" });
    expect(vb.spec.visual).toMatchObject({ layout: "plate_overlay", assetKeys: [plateKey] });
    expect(vb.plate).toMatchObject({ zone: expect.any(String), frac: expect.any(Number) });
    expect(vb.plate.hpx).toBeGreaterThan(40); // headline size read from the original text box
    expect(vb.converted).toMatchObject({ convertId: "c1", plateKey, from: { render: { path: "composed" } } });
    expect(w.ad).toMatchObject({ headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now", status: "ready" });
    expect(vb.branding.required).toBe(false);
    // rows: same shape, swapped in the one transaction, nothing written outside it
    expect(w.rows.map((r) => `${r.ratio}:${r.mime}`).sort()).toEqual(original.map((r) => `${r.ratio}:${r.mime}`).sort());
    for (const r of w.rows) expect(original.some((o) => o.storageKey === r.storageKey)).toBe(false);
    expect(w.tx.outside).toEqual([]);
    // history: ONE entry (id = convertId) whose `before` is the flat original, files still in storage
    expect(vb.edits).toHaveLength(1);
    expect(vb.edits[0]).toMatchObject({ id: "c1", by: "u1" });
    expect(vb.edits[0].before.assets).toEqual(original.map(({ id, adId, expiresAt, ...a }) => a));
    expect(vb.edits[0].before.spec.visual.layout).toBe("minimal_type");
    for (const r of original) expect(w.storage.has(r.storageKey)).toBe(true);
    // the plate is stored, the helper sidecar is gone
    expect(w.storage.has(plateKey)).toBe(true);
    expect([...w.storage.keys()].some((k) => k.endsWith(".json"))).toBe(false);
    // delivered bytes are exactly the render's (nothing composited on top: no "Made with Komendly" mark)
    const live = w.rows.find((r) => r.ratio === "4:5" && r.mime === "image/png")!;
    expect(await sharp(w.storage.get(live.storageKey)!).metadata()).toMatchObject({ width: 1080, height: 1350 });
  });

  it("undo (the normal edit_static undo) brings the flat original back, exactly", async () => {
    const w = await world();
    const original = w.rows.map((r) => ({ ...r }));
    const beforeVb = JSON.parse(JSON.stringify(vbOf(w)));
    const p = fakeProvider();
    await convert(w, p);
    const plateKey = vbOf(w).converted.plateKey as string;
    const undo = jobOf(buildEditJobPayload({ adId: AD, editId: "c1", requestedBy: "u1", undo: true }), EDIT_JOB_TYPE);
    const ctx = ctxOf(w, undo, { name: "codex", text: async () => { throw new Error("ai"); }, image: async () => { throw new Error("ai"); } });
    const res = await runEditStatic(ctx, undo, {});
    expect(res).toMatchObject({ ok: true });
    expect(w.rows.map((r) => r.storageKey).sort()).toEqual(original.map((r) => r.storageKey).sort());
    const vb = vbOf(w);
    expect(vb.render).toEqual(beforeVb.render);
    expect(vb.plate).toBeUndefined();
    expect(vb.converted).toBeUndefined();
    expect(vb.edits).toEqual([]);
    expect(vb.spec.visual.layout).toBe("minimal_type");
    expect(vb.spec.visual.assetKeys).toEqual([]);
    expect(w.ad).toMatchObject({ headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now" });
    expect(w.storage.has(plateKey)).toBe(false); // nothing refers to the plate any more
    for (const r of original) expect(w.storage.has(r.storageKey)).toBe(true);
    expect(p.log.image).toHaveLength(1); // undo never calls the image model
  });

  it("the converted ad takes ordinary edits (the existing edit_static path sees a plate ad, not a flat one)", async () => {
    const w = await world();
    await convert(w, fakeProvider());
    const plateKey = vbOf(w).converted.plateKey as string;
    const edit = jobOf(buildEditJobPayload({ adId: AD, editId: "e1", requestedBy: "u1", patch: { headline: "Warm bread, every morning" } }), EDIT_JOB_TYPE);
    const r = fakeRenderer();
    const res = await runEditStatic(ctxOf(w, edit, {}), edit, { render: r.render });
    expect(res).toMatchObject({ ok: true, version: 2 });
    expect(r.calls[0]!.spec.visual.layout).toBe("plate_overlay");
    expect(r.calls[0]!.brand.plates?.[plateKey]).toBeTruthy();
    expect(vbOf(w).edits.map((e: { id: string }) => e.id)).toEqual(["c1", "e1"]);
    expect(w.ad.headline).toBe("Warm bread, every morning");
  });
});

describe("convert_flat: problems are ok:false results and change nothing", () => {
  async function expectUntouched(w: World, p: ReturnType<typeof fakeProvider>, want: string, job = convJob()) {
    const snap = w.snapshot();
    const keys = keysOf(w);
    const { res, renderer } = await convert(w, p, job);
    expect(code(res)).toBe(want);
    expect((res as { message: string }).message).toBe(CONVERT_ERROR_TEXT[want as keyof typeof CONVERT_ERROR_TEXT]);
    expect(w.snapshot()).toBe(snap);
    expect(keysOf(w)).toEqual(keys);
    expect(renderer.calls).toHaveLength(0);
    return res;
  }

  it("erase_failed: the image model refuses -> 'We couldn't clean this one up. Nothing was changed.'", async () => {
    const w = await world();
    const p = fakeProvider({ imageThrows: () => new Error("request refused by content policy") });
    const res = await expectUntouched(w, p, "erase_failed");
    expect((res as { message: string }).message).toBe("We couldn't clean this one up. Nothing was changed.");
    expect(p.log.image).toHaveLength(1); // a refusal is not asked again
  });

  it("erase_failed: both tries damage the picture (scene changed / smears)", async () => {
    const w = await world();
    const p = fakeProvider({ verify: [{ ...CLEAN, sceneChanged: true }, { ...CLEAN, ghosting: true }] });
    await expectUntouched(w, p, "erase_failed");
    expect(p.log.image).toHaveLength(2);
  });

  it("text_left: words still there after the one stricter retry", async () => {
    const w = await world();
    const p = fakeProvider({ verify: [{ ...CLEAN, designedText: ["FRESH BREAD"] }, { ...CLEAN, designedText: ["FRE"] }] });
    await expectUntouched(w, p, "text_left");
    expect(p.log.image).toHaveLength(2);
    expect(p.log.image[1]!.prompt).toMatch(/STRICT/);
    expect(p.log.image[1]!.prompt).toMatch(/text still visible "FRESH BREAD"/);
  });

  it("a stricter retry that comes out clean is a success (2 image edits)", async () => {
    const w = await world();
    const p = fakeProvider({ verify: [{ ...CLEAN, designedText: ["FRESH BREAD"] }, CLEAN] });
    const { res } = await convert(w, p);
    expect(res.ok).toBe(true);
    expect(p.log.image).toHaveLength(2);
  });

  it("a picture that drifted far from the original is not accepted", async () => {
    const w = await world();
    const p = fakeProvider();
    const orig = p.provider.image;
    p.provider.image = async (req) => ({ ...(await orig(req)), png: await pngOf(1024, 1280, 200) }) as never;
    await expectUntouched(w, p, "erase_failed");
  });

  it("not_flat: a template ad, a motion ad, an ad without a stored layout, a bonus (locked) ad", async () => {
    await expectUntouched(await world({ render: { path: "template", template: "minimal_type" } }), fakeProvider(), "not_flat");
    await expectUntouched(await world({ kind: "motion" }), fakeProvider(), "not_flat");
    await expectUntouched(await world({ noSpec: true }), fakeProvider(), "not_flat");
    await expectUntouched(await world({ vb: { locked: true, bonusKind: "story" } }), fakeProvider(), "not_flat");
  });

  it("not_ready: the ad is still rendering; the files are gone", async () => {
    await expectUntouched(await world({ status: "qc" }), fakeProvider(), "not_ready");
    const w = await world();
    for (const r of w.rows) w.storage.delete(r.storageKey);
    await expectUntouched(w, fakeProvider(), "not_ready");
  });

  it("daily_limit: re-checked by counting this workspace's convert_flat jobs of the last 24 h (the image model is never called)", async () => {
    const w = await world({ dayJobs: CONVERT_DAILY_LIMIT_PER_WORKSPACE });
    const p = fakeProvider();
    await expectUntouched(w, p, "daily_limit");
    expect(p.log.image).toHaveLength(0);
    expect(w.jobsCounted[0]).toMatchObject({ where: { type: CONVERT_JOB_TYPE, workspaceId: WS, createdAt: { gte: new Date(NOW.getTime() - 24 * 3_600_000) } } });
    const ok = await world({ dayJobs: CONVERT_DAILY_LIMIT_PER_WORKSPACE - 1 });
    expect((await convert(ok, fakeProvider())).res.ok).toBe(true);
  });

  it("render_failed: the renderer quietly fell back to another layout -> nothing is swapped, the new files are removed", async () => {
    const w = await world();
    const snap = w.snapshot();
    const { res } = await convert(w, fakeProvider(), convJob(), fakeRenderer({ template: "minimal_type" }));
    expect(code(res)).toBe("render_failed");
    expect(w.snapshot()).toBe(snap);
    expect(w.deletes.length).toBeGreaterThan(0);
  });

  it("another workspace's job / a missing ad / a bad payload", async () => {
    const w = await world();
    const bad = { ...convJob(), workspaceId: "other" };
    await expectUntouched(w, fakeProvider(), "not_ready", bad);
    await expectUntouched(w, fakeProvider(), "not_ready", jobOf({ adId: "missing", convertId: "c9", requestedBy: "u" }));
    await expect(runConvertFlat(ctxOf(w, jobOf({ nope: 1 }), fakeProvider().provider), jobOf({ nope: 1 }), {})).rejects.toBeInstanceOf(PermanentJobError);
  });
});

describe("convert_flat: retries never pay for the image model twice", () => {
  it("the same convertId run again after it landed reports ok and does nothing", async () => {
    const w = await world();
    const p = fakeProvider();
    const first = await convert(w, p);
    const snap = w.snapshot();
    const second = await convert(w, p);
    expect(second.res).toEqual(first.res);
    expect(p.log.image).toHaveLength(1);
    expect(p.log.text).toBe(2); // one read + one verify, only from the first run
    expect(w.snapshot()).toBe(snap);
    expect(second.renderer.calls).toHaveLength(0);
  });

  it("a retry after a failed swap reuses the stored clean picture (no second image edit)", async () => {
    const w = await world();
    const p = fakeProvider();
    w.hooks.failCreate = true;
    const job = convJob();
    await expect(runConvertFlat(ctxOf(w, job, p.provider), job, { render: fakeRenderer().render })).rejects.toThrow(/db write failed/);
    expect(p.log.image).toHaveLength(1);
    expect(vbOf(w).render.path).toBe("composed"); // transaction rolled back: the ad is still the flat one
    w.hooks.failCreate = false;
    const { res } = await convert(w, p, { ...job, attempts: 2 });
    expect(res.ok).toBe(true);
    expect(p.log.image).toHaveLength(1);
    expect(p.log.read).toBe(1);
  });

  it("a second conversion (new id) of an already converted ad is not_flat", async () => {
    const w = await world();
    await convert(w, fakeProvider());
    const p2 = fakeProvider();
    const { res } = await convert(w, p2, convJob("c2"));
    expect(code(res)).toBe("not_flat");
    expect(p2.log.image).toHaveLength(0);
  });
});

describe("convert_flat: no 'Made with Komendly' on the result", () => {
  it("an ad that carried the brand mark ends with none owed and the mark's overlay in the erase request", async () => {
    const w = await world({ vb: { branding: { required: true, applied: true, code: "abc" } } });
    const p = fakeProvider();
    await convert(w, p);
    expect(vbOf(w).branding).toMatchObject({ required: false });
    expect(p.log.image[0]!.prompt).toMatch(/small pill in the bottom-right corner/);
    const live = w.rows.filter((r) => r.ratio !== "preview" && r.mime === "image/png");
    for (const r of live) expect(r.storageKey).toMatch(/-ec1\.png$/);
  });
});

describe("convert_flat: pure helpers + registration", () => {
  it("pickSourceRow: the 4:5 PNG, else the biggest PNG, else a JPEG", () => {
    const rows = [
      { ratio: "9:16", mime: "image/png", width: 1080, height: 1920 },
      { ratio: "4:5", mime: "image/jpeg", width: 1080, height: 1350 },
      { ratio: "4:5", mime: "image/png", width: 1080, height: 1350 },
      { ratio: "preview", mime: "image/jpeg", width: 540, height: 960 },
    ];
    expect(pickSourceRow(rows)).toBe(rows[2]);
    expect(pickSourceRow(rows.filter((r) => r.ratio !== "4:5"))).toBe(rows[0]);
    expect(pickSourceRow([rows[1]!])).toBe(rows[1]);
    expect(pickSourceRow([rows[3]!])).toBeNull();
  });
  it("verifiedClean / leftoverIsText", () => {
    expect(verifiedClean(CLEAN)).toBe(true);
    expect(verifiedClean({ ...CLEAN, incidentalText: ["SALE on the box"] })).toBe(true); // lettering on a pictured object is fine
    expect(verifiedClean({ ...CLEAN, overlayLeft: true })).toBe(false);
    expect(verifiedClean(null)).toBe(false);
    expect(leftoverIsText({ ...CLEAN, designedText: ["x"] })).toBe(true);
    expect(leftoverIsText({ ...CLEAN, ghosting: true })).toBe(false);
  });
  it("registered as an AI job (waits while the provider is down) and as a heavy one (waits when the task budget is tight)", () => {
    expect(HANDLERS[CONVERT_JOB_TYPE]).toBeTypeOf("function");
    expect(AI_TYPES).toContain(CONVERT_JOB_TYPE);
    expect(NON_AI_TYPES).not.toContain(CONVERT_JOB_TYPE);
    expect(isHeavyType(CONVERT_JOB_TYPE)).toBe(true);
  });
});
