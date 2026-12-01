// edit_static job (jobs/edit.ts) against an in-memory db/storage and a fake renderer: no database, no browser, no AI.
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { RATIO_PIXELS, type AdSpec, type Ratio } from "../../src/lib/ads/contracts";
import { EDIT_ERROR_CODES, EDIT_ERROR_TEXT, EDIT_JOB_TYPE, EditJobResultSchema, MAX_EDIT_HISTORY, buildEditJobPayload, type AdEditPatch, type EditJobResult } from "../../src/lib/ads/edit-contract";
import { runEditStatic, type EditDeps, type EditRenderOut } from "../src/jobs/edit";
import type { JobContext } from "../src/jobs/context";
import type { ClaimedJob } from "../src/queue/queue";
import type { StaticRenderInput } from "../src/render/static/types";
import { HANDLERS, NON_AI_TYPES } from "../src/runner";

const NOW = new Date("2026-12-01T12:00:00Z");
const TTL_DAYS = 35;
const WS = "w1";
const RUN = "r1";
const AD = "a1";

const spec = { index: 0, kind: "static", awareness: "problem_aware", angle: "a", hook: "h", headline: "Old headline", body: "Old body", cta: "Buy now", claims: [], visual: { concept: "c", assetKeys: [], layout: "minimal_type", generateImagery: false } } as unknown as AdSpec;

type Row = { id: string; adId: string; ratio: string; storageKey: string; mime: string; width: number; height: number; bytes: number; expiresAt: Date | null };

async function pngOf(w: number, h: number, shade: number): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: shade % 256, g: 80, b: 120 } } }).png().toBuffer();
}
async function jpgOf(w: number, h: number, shade: number): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: shade % 256, g: 80, b: 120 } } }).jpeg().toBuffer();
}

/** In-memory Ad/AdAsset/storage world with the few Prisma calls the job makes (transactions roll back on throw). */
async function world(o: { render?: Record<string, unknown>; preview?: boolean; ratios?: Ratio[]; vb?: Record<string, unknown>; status?: string; kind?: string } = {}) {
  const storage = new Map<string, Buffer>();
  const puts: string[] = [];
  const deletes: string[] = [];
  const rows: Row[] = [];
  const ratios = o.ratios ?? ["4:5", "1:1"];
  let n = 0;
  for (const r of ratios) {
    const { width, height } = RATIO_PIXELS[r];
    for (const [mime, ext, body] of [["image/png", "png", await pngOf(width, height, 10)], ["image/jpeg", "jpg", await jpgOf(width, height, 10)]] as const) {
      const key = `ws/${WS}/runs/${RUN}/ads/${AD}/${r.replace(":", "x")}-v1-1.${ext}`;
      storage.set(key, body);
      rows.push({ id: `row${n++}`, adId: AD, ratio: r, storageKey: key, mime, width, height, bytes: body.length, expiresAt: null });
    }
  }
  if (o.preview !== false) {
    const body = await jpgOf(540, 960, 10);
    const key = `ws/${WS}/runs/${RUN}/ads/${AD}/preview-1.jpg`;
    storage.set(key, body);
    rows.push({ id: `row${n++}`, adId: AD, ratio: "preview", storageKey: key, mime: "image/jpeg", width: 540, height: 960, bytes: body.length, expiresAt: null });
  }
  const ad = {
    id: AD, runId: RUN, workspaceId: WS, kind: o.kind ?? "static", status: o.status ?? "ready", headline: spec.headline, body: spec.body ?? null, cta: spec.cta ?? null,
    visualBrief: { ...spec.visual, spec, render: o.render ?? { path: "template", mode: "static", template: "minimal_type" }, branding: { required: false, applied: false, code: "abc" }, ...(o.vb ?? {}) } as Record<string, unknown>,
  };
  const run = { id: RUN, extraction: {}, brandProfile: null as unknown, ratios };
  const w = { ad, rows, storage, puts, deletes, run, hooks: { beforeCommit: null as null | (() => void), failCreate: false }, tx: { open: false, count: 0, outside: [] as string[] } };
  const mutate = (what: string) => { if (!w.tx.open) w.tx.outside.push(what); };
  const get = (key: string) => {
    const b = storage.get(key);
    if (!b) throw Object.assign(new Error("The specified key does not exist."), { name: "NoSuchKey" });
    return b;
  };
  const dbCore = {
    ad: {
      findUnique: async ({ where, include, select }: { where: { id: string }; include?: unknown; select?: Record<string, boolean> }) => {
        if (where.id !== AD) return null;
        const base = JSON.parse(JSON.stringify(ad)) as Record<string, unknown>;
        if (include) return { ...base, run, assets: rows.map((r) => ({ ...r })) };
        if (select) return Object.fromEntries(Object.keys(select).map((k) => [k, base[k]]));
        return base;
      },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        mutate("ad.update");
        Object.assign(ad, data);
        return ad;
      },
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
    $executeRaw: async () => 0,
  };
  const db = {
    ...dbCore,
    $transaction: async <T>(fn: (tx: typeof dbCore) => Promise<T>): Promise<T> => {
      w.hooks.beforeCommit?.();
      w.tx.count++;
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
    put: async (key: string, body: Buffer) => {
      puts.push(key);
      storage.set(key, body);
    },
    get: async (key: string) => get(key),
    exists: async (key: string) => storage.has(key),
    deleteRunObjects: async (keys: string[]) => {
      for (const k of keys) {
        deletes.push(k);
        storage.delete(k);
      }
      return keys.length;
    },
    presignGet: async () => "",
    ping: async () => undefined,
  };
  return { ...w, db, store, snapshot: () => JSON.stringify({ ad, rows: rows.map((r) => ({ ...r })) }) };
}
type World = Awaited<ReturnType<typeof world>>;

/** Fake renderer: real PNG+JPEG files at the exact ratio sizes; records its input. */
function fakeRenderer(w: World, behave: { throws?: (calls: number) => unknown; reports?: EditRenderOut["reports"]; template?: string } = {}) {
  const calls: StaticRenderInput[] = [];
  const render: EditDeps["render"] = async (input) => {
    calls.push(input);
    const err = behave.throws?.(calls.length);
    if (err) throw err;
    await mkdir(input.workDir, { recursive: true });
    const files: EditRenderOut["files"] = [];
    const shade = [...input.spec.headline].reduce((a, c) => a + c.charCodeAt(0), 0) + calls.length;
    for (const ratio of input.ratios) {
      const { width, height } = RATIO_PIXELS[ratio];
      for (const [mime, ext, buf] of [["image/png", "png", await pngOf(width, height, shade)], ["image/jpeg", "jpg", await jpgOf(width, height, shade)]] as const) {
        const p = path.join(input.workDir, `f-${ratio.replace(":", "x")}.${ext}`);
        await writeFile(p, buf);
        files.push({ ratio, path: p, mime, width, height, bytes: buf.length });
      }
    }
    return { files, template: behave.template ?? "minimal_type", reports: behave.reports ?? [{ field: "dark", bodyShown: true }] };
  };
  return { render, calls };
}

function ctxOf(w: World, job: ClaimedJob) {
  const aiCalls: string[] = [];
  const provider = { name: "codex", text: async () => { aiCalls.push("text"); throw new Error("ai"); }, image: async () => { aiCalls.push("image"); throw new Error("ai"); }, health: async () => ({ ok: true }) };
  const ctx = {
    db: w.db, storage: w.store, provider, job, signal: new AbortController().signal, usage: [], now: () => NOW,
    config: { scratchDir: os.tmpdir(), assetTtlDays: TTL_DAYS, workerId: "w" },
    shared: { renderBrowser: async () => { throw new Error("no browser in tests"); } },
  } as unknown as JobContext;
  return { ctx, aiCalls };
}
let seq = 0;
const jobOf = (payload: unknown, o: { attempts?: number; maxAttempts?: number } = {}): ClaimedJob => ({ id: `j${++seq}`, type: EDIT_JOB_TYPE as unknown as ClaimedJob["type"], runId: RUN, adId: AD, workspaceId: WS, payload: payload as Record<string, unknown>, attempts: o.attempts ?? 1, maxAttempts: o.maxAttempts ?? 3 });
const patchJob = (editId: string, patch: AdEditPatch, base?: string | null) => jobOf(buildEditJobPayload({ adId: AD, editId, requestedBy: "u1", patch, ...(base !== undefined ? { baseEditId: base } : {}) }));
const undoJob = (editId: string) => jobOf(buildEditJobPayload({ adId: AD, editId, requestedBy: "u1", undo: true }));

async function run(w: World, job: ClaimedJob, r = fakeRenderer(w)) {
  const { ctx, aiCalls } = ctxOf(w, job);
  const res = await runEditStatic(ctx, job, { render: r.render });
  expect(EditJobResultSchema.safeParse(res).success).toBe(true);
  return { res, renderer: r, aiCalls };
}
const failCode = (r: EditJobResult) => (r.ok ? null : r.code);
const vbOf = (w: World) => w.ad.visualBrief as Record<string, any>;
const keysOf = (w: World) => w.rows.map((r) => r.storageKey).sort();

describe("edit_static: apply", () => {
  it("re-renders every ratio, swaps png+jpeg+preview rows, records before-state, never calls the AI", async () => {
    const w = await world();
    const before = w.rows.map((r) => ({ ...r }));
    const { res, renderer, aiCalls } = await run(w, patchJob("e1", { headline: "New headline", accent: "#1a73e8", theme: "dark", logo: "hide" }));
    expect(res).toEqual({ ok: true, editId: "e1", version: 1, ratios: ["4:5", "1:1"] });
    expect(aiCalls).toEqual([]);
    // the renderer got the style overrides, no set-variety inputs, and a provider that refuses every call
    const input = renderer.calls[0]!;
    expect(input.overrides).toEqual({ accent: "#1A73E8", theme: "dark", logo: "hide" });
    expect(input.usedTemplates).toEqual([]);
    expect(input.usedFields).toEqual([]);
    expect(input.spec.headline).toBe("New headline");
    await expect(input.provider.image({} as never)).rejects.toThrow(/no AI/);
    await expect(input.provider.text({} as never)).rejects.toThrow(/no AI/);
    // rows: same shape (png+jpeg per ratio + preview), new version-suffixed keys, TTL like originals
    expect(w.rows.map((r) => `${r.ratio}:${r.mime}`).sort()).toEqual(before.map((r) => `${r.ratio}:${r.mime}`).sort());
    for (const r of w.rows) {
      expect(r.storageKey).toMatch(/-ee1\.(png|jpg)$/);
      expect(r.expiresAt?.getTime()).toBe(NOW.getTime() + TTL_DAYS * 86_400_000);
    }
    const preview = w.rows.find((r) => r.ratio === "preview")!;
    expect(preview).toMatchObject({ mime: "image/jpeg", width: 540 });
    // delivered bytes are exactly the render's bytes (nothing composited on top: no "Made with Komendly" mark)
    const png45 = w.rows.find((r) => r.ratio === "4:5" && r.mime === "image/png")!;
    expect(await sharp(w.storage.get(png45.storageKey)!).metadata()).toMatchObject({ width: 1080, height: 1350, format: "png" });
    // spec / columns / overrides / history
    const vb = vbOf(w);
    expect(vb.spec.headline).toBe("New headline");
    expect(vb.overrides).toEqual({ accent: "#1A73E8", theme: "dark", logo: "hide" });
    expect(w.ad.headline).toBe("New headline");
    expect(w.ad.status).toBe("ready");
    expect(vb.editVersion).toBe(1);
    expect(vb.branding.required).toBe(false);
    expect(vb.edits).toHaveLength(1);
    expect(vb.edits[0]).toMatchObject({ id: "e1", by: "u1", patch: { headline: "New headline" } });
    expect(vb.edits[0].before.spec.headline).toBe("Old headline");
    expect(vb.edits[0].before.overrides).toBeNull();
    expect(vb.edits[0].before.assets).toEqual(before.map(({ id, adId, expiresAt, ...a }) => a));
    // the replaced images stay in storage (undo needs them)
    for (const r of before) expect(w.storage.has(r.storageKey)).toBe(true);
    expect(w.deletes).toEqual([]);
  });

  it("delivers the renderer's bytes untouched", async () => {
    const w = await world({ preview: false });
    const r = fakeRenderer(w);
    const { ctx } = ctxOf(w, patchJob("eb", { headline: "Bytes" }));
    let sent: Buffer | null = null;
    const orig = r.render!;
    const spy: EditDeps["render"] = async (input) => {
      const out = await orig(input);
      sent = await (await import("node:fs/promises")).readFile(out.files.find((f) => f.ratio === "4:5" && f.mime === "image/png")!.path);
      return out;
    };
    await runEditStatic(ctx, ctx.job, { render: spy });
    const live = w.rows.find((x) => x.ratio === "4:5" && x.mime === "image/png")!;
    expect(w.storage.get(live.storageKey)!.equals(sent!)).toBe(true);
  });

  it("null clears body and button text; columns follow", async () => {
    const w = await world();
    const { res, renderer } = await run(w, patchJob("e2", { body: null, cta: null }));
    expect(res.ok).toBe(true);
    expect(renderer.calls[0]!.spec.body).toBeUndefined();
    expect(renderer.calls[0]!.spec.cta).toBeUndefined();
    expect(w.ad.body).toBeNull();
    expect(w.ad.cta).toBeNull();
    expect(vbOf(w).spec.body).toBeUndefined();
  });

  it("keeps the rendered layout when only text changes (set-variety rotation must not move it)", async () => {
    const w = await world({ render: { path: "template", template: "offer_card" } });
    const { renderer } = await run(w, patchJob("e3", { headline: "Same layout" }));
    expect(renderer.calls[0]!.spec.visual.layout).toBe("offer_card");
    const r4 = await run(w, patchJob("e4", { layout: "pain_list" }));
    expect(r4.res).toEqual(expect.objectContaining({ ok: true }));
    expect(r4.renderer.calls[0]!.spec.visual.layout).toBe("pain_list");
  });

  it("an edit with a customer upload: own workspace only, loaded as a face-safe photo, kept on later edits", async () => {
    const w = await world();
    const key = `ws/${WS}/uploads/u1.jpg`;
    w.storage.set(key, await sharp({ create: { width: 900, height: 700, channels: 3, background: "#456" } }).jpeg().toBuffer());
    const { res, renderer } = await run(w, patchJob("e5", { imageKey: key, layout: "photo_caption" }));
    expect(res.ok).toBe(true);
    const asset = renderer.calls[0]!.brand.assets.find((a) => a.key === key)!;
    expect(asset).toMatchObject({ kind: "photo", hasFace: true, width: 900, height: 700 });
    expect(renderer.calls[0]!.spec.visual.assetKeys[0]).toBe(key);
    const { res: res2, renderer: r2 } = await run(w, patchJob("e6", { headline: "Again" }));
    expect(res2.ok).toBe(true);
    expect(r2.calls[0]!.brand.assets.some((a) => a.key === key)).toBe(true);
  });

  it("registered as a job handler that needs no AI provider", () => {
    expect(HANDLERS[EDIT_JOB_TYPE]).toBeTypeOf("function");
    expect(NON_AI_TYPES).toContain(EDIT_JOB_TYPE);
  });
});

describe("edit_static: user-fixable problems are ok:false results and change nothing", () => {
  async function expectFail(w: World, job: ClaimedJob, code: string, r = fakeRenderer(w)) {
    const snap = w.snapshot();
    const storeBefore = [...w.storage.keys()].sort();
    const { res } = await run(w, job, r);
    expect(failCode(res)).toBe(code);
    expect((res as { message: string }).message).toBe(EDIT_ERROR_TEXT[code as keyof typeof EDIT_ERROR_TEXT]);
    expect(w.snapshot()).toBe(snap);
    expect([...w.storage.keys()].sort()).toEqual(storeBefore);
  }

  it("not_editable: composed ad, not ready, not static, no ad", async () => {
    await expectFail(await world({ render: { path: "composed" } }), patchJob("n1", { headline: "x" }), "not_editable");
    await expectFail(await world({ status: "qc" }), patchJob("n2", { headline: "x" }), "not_editable");
    await expectFail(await world({ kind: "motion" }), patchJob("n3", { headline: "x" }), "not_editable");
    const w = await world();
    await expectFail(w, jobOf({ adId: "missing", editId: "n4", requestedBy: "u", patch: { headline: "x" } }), "not_editable");
    await expectFail(w, { ...patchJob("n5", { headline: "x" }), workspaceId: "other-ws" }, "not_editable");
  });

  it("text_too_long: renderer overflow, or a new body the layout had to drop", async () => {
    const w = await world();
    await expectFail(w, patchJob("t1", { headline: "x" }), "text_too_long", fakeRenderer(w, { throws: () => Object.assign(new Error("overflows"), { code: "text_overflow" }) }));
    await expectFail(w, patchJob("t2", { body: "b".repeat(100) }), "text_too_long", fakeRenderer(w, { reports: [{ bodyShown: false }] }));
    await expectFail(w, patchJob("t3", { body: "short" }), "layout_unsupported", fakeRenderer(w, { reports: [{ bodyShown: false }] }));
  });

  it("layout_unsupported / image_missing / image_unusable", async () => {
    const w = await world();
    await expectFail(w, patchJob("l1", { layout: "no_such_layout" }), "layout_unsupported");
    await expectFail(w, patchJob("l2", { layout: "photo_caption", imageKey: null }), "layout_unsupported");
    await expectFail(w, patchJob("l3", { headline: "x" }), "layout_unsupported", fakeRenderer(w, { throws: () => Object.assign(new Error("contrast"), { code: "low_contrast" }) }));
    await expectFail(w, patchJob("i1", { imageKey: "not-a-key" }), "image_missing");
    await expectFail(w, patchJob("i2", { imageKey: `ws/${WS}/uploads/gone.jpg` }), "image_missing"); // own upload not in storage
    // another workspace's upload: refused even though the object exists
    w.storage.set("ws/other/uploads/theirs.jpg", await sharp({ create: { width: 900, height: 900, channels: 3, background: "#fff" } }).jpeg().toBuffer());
    const { res, renderer } = await run(w, patchJob("i3", { imageKey: "ws/other/uploads/theirs.jpg" }));
    expect(failCode(res)).toBe("image_missing");
    expect(renderer.calls).toHaveLength(0);
    await expectFail(w, patchJob("i3b", { imageKey: `ws/${WS}/uploads/../../other/uploads/theirs.jpg` }), "image_missing");
    // tiny image, and a file that is not a picture
    w.storage.set(`ws/${WS}/uploads/tiny.jpg`, await sharp({ create: { width: 300, height: 900, channels: 3, background: "#fff" } }).jpeg().toBuffer());
    w.storage.set(`ws/${WS}/uploads/text.jpg`, Buffer.from("definitely not an image"));
    await expectFail(w, patchJob("i4", { imageKey: `ws/${WS}/uploads/tiny.jpg` }), "image_unusable");
    await expectFail(w, patchJob("i5", { imageKey: `ws/${WS}/uploads/text.jpg` }), "image_unusable");
  });

  it("render_failed only after the last attempt; earlier attempts throw so the runner retries", async () => {
    const w = await world();
    const boom = fakeRenderer(w, { throws: () => new Error("chromium crashed") });
    const early = patchJob("r1", { headline: "x" });
    await expect(runEditStatic(ctxOf(w, early).ctx, early, { render: boom.render })).rejects.toThrow(/crashed/);
    const last = jobOf(buildEditJobPayload({ adId: AD, editId: "r2", requestedBy: "u1", patch: { headline: "x" } }), { attempts: 3, maxAttempts: 3 });
    const snap = w.snapshot();
    const res = await runEditStatic(ctxOf(w, last).ctx, last, { render: boom.render });
    expect(failCode(res)).toBe("render_failed");
    expect(w.snapshot()).toBe(snap);
    // a network blip is never turned into a result: it always throws for the transient retry
    const net = fakeRenderer(w, { throws: () => Object.assign(new Error("fetch failed"), { code: "ECONNRESET" }) });
    await expect(runEditStatic(ctxOf(w, last).ctx, last, { render: net.render })).rejects.toThrow(/fetch failed/);
  });

  it("a wrong-sized render is a render problem, not a delivered ad", async () => {
    const w = await world();
    const bad: EditDeps["render"] = async (input) => {
      await mkdir(input.workDir, { recursive: true });
      const p = path.join(input.workDir, "x.png");
      const buf = await pngOf(100, 100, 1);
      await writeFile(p, buf);
      return { files: input.ratios.flatMap((ratio) => [{ ratio, path: p, mime: "image/png" as const, width: 1080, height: 1350, bytes: buf.length }]) };
    };
    const last = jobOf(buildEditJobPayload({ adId: AD, editId: "w1", requestedBy: "u1", patch: { headline: "x" } }), { attempts: 3, maxAttempts: 3 });
    const snap = w.snapshot();
    expect(failCode(await runEditStatic(ctxOf(w, last).ctx, last, { render: bad }))).toBe("render_failed");
    expect(w.snapshot()).toBe(snap);
  });

  it("stale: baseEditId differs, or the ad changed while rendering (uploads cleaned up)", async () => {
    const w = await world();
    await run(w, patchJob("s0", { headline: "First" }));
    await expectFail(w, patchJob("s1", { headline: "x" }, null), "stale"); // client thinks there are no edits
    await expectFail(w, patchJob("s2", { headline: "x" }, "other"), "stale");
    const ok = await run(w, patchJob("s3", { headline: "Second" }, "s0"));
    expect(ok.res.ok).toBe(true);
    // the ad changes between the read and the commit (another edit/render landed)
    const snap = w.snapshot();
    const keys = [...w.storage.keys()].sort();
    w.hooks.beforeCommit = () => { vbOf(w).spec = { ...vbOf(w).spec, headline: "Changed elsewhere" }; };
    const { res } = await run(w, patchJob("s4", { headline: "Third" }));
    w.hooks.beforeCommit = null;
    expect(failCode(res)).toBe("stale");
    expect([...w.storage.keys()].sort()).toEqual(keys); // this attempt's uploads were removed
    expect(w.snapshot()).not.toBe(snap); // (only the simulated outside change)
    expect(vbOf(w).spec.headline).toBe("Changed elsewhere");
    expect(vbOf(w).edits.map((e: { id: string }) => e.id)).toEqual(["s0", "s3"]);
  });

  it("the contract's error codes are all covered here", () => {
    expect([...EDIT_ERROR_CODES].sort()).toEqual(["image_missing", "image_unusable", "layout_unsupported", "not_editable", "render_failed", "stale", "text_too_long", "unsupported_field"]);
  });
});

describe("edit_static: idempotency, undo, history cap", () => {
  it("a retried job (editId already in history) does nothing and reports ok", async () => {
    const w = await world();
    const job = patchJob("d1", { headline: "Once" });
    await run(w, job);
    const snap = w.snapshot();
    const putsBefore = w.puts.length;
    const again = await run(w, job);
    expect(again.res).toEqual({ ok: true, editId: "d1", version: 1, ratios: ["4:5", "1:1"] });
    expect(again.renderer.calls).toHaveLength(0);
    expect(w.puts).toHaveLength(putsBefore);
    expect(w.snapshot()).toBe(snap);
  });

  it("undo restores exactly the previous rows (png+jpeg+preview), spec and overrides, and drops the edit's images", async () => {
    const w = await world();
    const original = w.snapshot();
    const originalRows = w.rows.map((r) => ({ ...r }));
    await run(w, patchJob("u1", { headline: "Edited", accent: "#112233" }));
    const editedKeys = keysOf(w);
    const { res, renderer } = await run(w, undoJob("undo1"));
    expect(res).toMatchObject({ ok: true, editId: "undo1", ratios: ["4:5", "1:1"] });
    expect(renderer.calls).toHaveLength(0); // restored from storage: no render
    expect(w.rows.map((r) => ({ ratio: r.ratio, key: r.storageKey, mime: r.mime, w: r.width, h: r.height, b: r.bytes })).sort((a, b) => (a.key < b.key ? -1 : 1))).toEqual(
      originalRows.map((r) => ({ ratio: r.ratio, key: r.storageKey, mime: r.mime, w: r.width, h: r.height, b: r.bytes })).sort((a, b) => (a.key < b.key ? -1 : 1)),
    );
    expect(w.rows.every((r) => r.expiresAt?.getTime() === NOW.getTime() + TTL_DAYS * 86_400_000)).toBe(true);
    expect(vbOf(w).spec).toEqual(JSON.parse(original).ad.visualBrief.spec);
    expect(vbOf(w).overrides).toBeUndefined();
    expect(vbOf(w).edits).toEqual([]);
    expect(w.ad.headline).toBe("Old headline");
    expect(w.ad.status).toBe("ready");
    for (const r of originalRows) expect(w.storage.has(r.storageKey)).toBe(true);
    for (const k of editedKeys) expect(w.storage.has(k)).toBe(false); // the undone edit's own images were removed
    // nothing left to undo
    expect(failCode((await run(w, undoJob("undo2"))).res)).toBe("stale");
  });

  it("an undo retried with the same id pops only one edit; undo of the newest edit's own id also works", async () => {
    const w = await world();
    await run(w, patchJob("a", { headline: "A" }));
    await run(w, patchJob("b", { headline: "B" }));
    await run(w, undoJob("U"));
    expect(vbOf(w).edits.map((e: { id: string }) => e.id)).toEqual(["a"]);
    expect(vbOf(w).spec.headline).toBe("A");
    const again = await run(w, undoJob("U"));
    expect(again.res.ok).toBe(true);
    expect(vbOf(w).edits.map((e: { id: string }) => e.id)).toEqual(["a"]); // not popped twice
    // naming the edit being undone is accepted when it is the newest; an older one is stale
    expect(failCode((await run(w, undoJob("zzz-not-newest-but-unknown"))).res)).toBe(null);
    await run(w, patchJob("c", { headline: "C" }));
    await run(w, patchJob("d", { headline: "D" }));
    expect(failCode((await run(w, undoJob("c"))).res)).toBe("stale");
    expect((await run(w, undoJob("d"))).res.ok).toBe(true);
    expect(vbOf(w).spec.headline).toBe("C");
  });

  it("undo re-renders the earlier state when its stored images are gone", async () => {
    const w = await world();
    await run(w, patchJob("g1", { headline: "Gone soon" }));
    for (const a of vbOf(w).edits[0].before.assets) w.storage.delete(a.storageKey); // swept
    const { res, renderer } = await run(w, undoJob("ug"));
    expect(res.ok).toBe(true);
    expect(renderer.calls).toHaveLength(1);
    expect(renderer.calls[0]!.spec.headline).toBe("Old headline");
    expect(w.rows.map((r) => r.ratio).sort()).toEqual(["1:1", "1:1", "4:5", "4:5", "preview"]);
    for (const r of w.rows) expect(w.storage.has(r.storageKey)).toBe(true);
    expect(vbOf(w).edits).toEqual([]);
  });

  it("history is capped at 20: the oldest entries fall off and only their unreferenced images are deleted", async () => {
    const w = await world({ preview: false, ratios: ["1:1"] });
    const originalKeys = w.rows.map((r) => r.storageKey);
    const total = MAX_EDIT_HISTORY + 3;
    for (let i = 0; i < total; i++) {
      const { res } = await run(w, patchJob(`h${i}`, { headline: `Headline ${i}` }));
      expect(res.ok).toBe(true);
    }
    const edits = vbOf(w).edits as Array<{ id: string; before: { assets: Array<{ storageKey: string }> } }>;
    expect(edits).toHaveLength(MAX_EDIT_HISTORY);
    expect(edits[0]!.id).toBe(`h${total - MAX_EDIT_HISTORY}`);
    expect(vbOf(w).editVersion).toBe(total);
    // dropped entries' images are gone (including the very first, original ones)...
    for (const k of originalKeys) expect(w.storage.has(k)).toBe(false);
    // ...and every object a remaining entry or the live rows refer to still exists
    for (const e of edits) for (const a of e.before.assets) expect(w.storage.has(a.storageKey)).toBe(true);
    for (const r of w.rows) expect(w.storage.has(r.storageKey)).toBe(true);
    // nothing else leaks: stored objects = live rows + remaining history
    const referenced = new Set([...w.rows.map((r) => r.storageKey), ...edits.flatMap((e) => e.before.assets.map((a) => a.storageKey))]);
    expect([...w.storage.keys()].filter((k) => k.includes("/ads/") && !referenced.has(k))).toEqual([]);
    // the newest edit can still be undone after the cap
    expect((await run(w, undoJob("cap-undo"))).res.ok).toBe(true);
    expect(vbOf(w).spec.headline).toBe(`Headline ${total - 2}`);
  });
});

describe("edit_static: web constraints (columns, atomic row swap, previous objects kept)", () => {
  it("(1) Ad.headline/body/cta columns follow visualBrief.spec on every edit and on undo", async () => {
    const w = await world();
    const col = () => ({ headline: w.ad.headline, body: w.ad.body, cta: w.ad.cta, spec: { headline: vbOf(w).spec.headline, body: vbOf(w).spec.body ?? null, cta: vbOf(w).spec.cta ?? null } });
    await run(w, patchJob("c1", { headline: "H1", body: "B1", cta: "Go" }));
    expect(col()).toMatchObject({ headline: "H1", body: "B1", cta: "Go", spec: { headline: "H1", body: "B1", cta: "Go" } });
    await run(w, patchJob("c2", { body: null, cta: null }));
    expect(col()).toEqual({ headline: "H1", body: null, cta: null, spec: { headline: "H1", body: null, cta: null } });
    await run(w, patchJob("c3", { headline: "H3" })); // text-only edit keeps the cleared columns cleared
    expect(col()).toMatchObject({ headline: "H3", body: null, cta: null });
    // undo c3 -> H1 with no body/cta; undo c2 -> body and cta come back; undo c1 -> the originals
    await run(w, undoJob("x3"));
    expect(col()).toMatchObject({ headline: "H1", body: null, cta: null });
    await run(w, undoJob("x2"));
    expect(col()).toMatchObject({ headline: "H1", body: "B1", cta: "Go" });
    await run(w, undoJob("x1"));
    expect(col()).toEqual({ headline: "Old headline", body: "Old body", cta: "Buy now", spec: { headline: "Old headline", body: "Old body", cta: "Buy now" } });
    // top-level visualBrief mirror of the visual fields (what render.ts writes) follows the spec too
    await run(w, patchJob("c4", { layout: "pain_list" }));
    expect(vbOf(w).layout).toBe("pain_list");
  });

  it("(2) rows are swapped inside ONE transaction together with the Ad update; a failed write leaves the old rows (never zero rows)", async () => {
    const w = await world();
    const rowsBefore = w.snapshot();
    let zeroSeen = false;
    const find = w.db.adAsset.findMany;
    w.db.adAsset.findMany = (async (a: never) => {
      const r = await find(a);
      if (!w.tx.open && r.length === 0) zeroSeen = true; // an outside reader would have seen an empty ad
      return r;
    }) as typeof find;
    await run(w, patchJob("t1", { headline: "Atomic" }));
    expect(w.tx.count).toBe(1);
    expect(w.tx.outside).toEqual([]); // no row/ad write outside the transaction
    expect(zeroSeen).toBe(false);
    expect(w.rows.length).toBe(5);
    // the row write fails halfway: everything is rolled back, rows + columns + history untouched
    const mid = w.snapshot();
    w.hooks.failCreate = true;
    const job = patchJob("t2", { headline: "Never lands" });
    await expect(runEditStatic(ctxOf(w, job).ctx, job, { render: fakeRenderer(w).render })).rejects.toThrow(/db write failed/);
    w.hooks.failCreate = false;
    expect(w.snapshot()).toBe(mid);
    expect(w.rows.length).toBe(5);
    expect(rowsBefore).not.toBe(mid);
    // undo is one transaction too, and the ad is never without rows
    await run(w, undoJob("t3"));
    expect(w.tx.outside).toEqual([]);
    expect(w.rows.length).toBe(5);
  });

  it("(3) previous storage objects are kept: nothing is deleted on edit or a failed commit; only entries falling off the cap lose theirs", async () => {
    const w = await world();
    const originals = [...w.storage.keys()];
    await run(w, patchJob("k1", { headline: "K1" }));
    await run(w, patchJob("k2", { headline: "K2" }));
    expect(w.deletes).toEqual([]);
    for (const k of originals) expect(w.storage.has(k)).toBe(true);
    // a commit that throws does not delete the previous images either (this attempt's own uploads are overwritten by the retry: same keys)
    w.hooks.failCreate = true;
    const job = patchJob("k3", { headline: "K3" });
    await expect(runEditStatic(ctxOf(w, job).ctx, job, { render: fakeRenderer(w).render })).rejects.toThrow();
    w.hooks.failCreate = false;
    expect(w.deletes).toEqual([]);
    for (const r of w.rows) expect(w.storage.has(r.storageKey)).toBe(true);
    for (const e of vbOf(w).edits) for (const a of e.before.assets) expect(w.storage.has(a.storageKey)).toBe(true);
    // the retry of the same job lands and reuses the keys
    const retried = await runEditStatic(ctxOf(w, job).ctx, job, { render: fakeRenderer(w).render });
    expect(retried.ok).toBe(true);
    expect(w.deletes).toEqual([]);
  });

  it("a job that exhausted its attempts on infra errors still throws (the runner marks it dead); a render crash is a result", async () => {
    const w = await world();
    const last = jobOf(buildEditJobPayload({ adId: AD, editId: "z1", requestedBy: "u1", patch: { headline: "x" } }), { attempts: 3, maxAttempts: 3 });
    const failing = ctxOf(w, last).ctx;
    (failing.storage as { put: unknown }).put = async () => { throw new Error("bucket write refused"); };
    await expect(runEditStatic(failing, last, { render: fakeRenderer(w).render })).rejects.toThrow(/bucket write refused/);
  });
});
