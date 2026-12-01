// edit_static job: re-render a template-made static ad from a customer's patch (text, layout, colours, photo) with NO AI call.
// Contract: src/lib/ads/edit-contract.ts (payload, result, history). Pure patch maths: edit-patch.ts. The renderer honours
// StaticRenderInput.overrides. Every user-fixable problem is an ok:false RESULT (the job still finishes "done", no retry);
// infra errors throw so the runner's normal retry applies (a render that keeps crashing ends as render_failed on the last attempt).
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Prisma } from "@prisma/client";
import sharp from "sharp";
import { AdSpecSchema, RATIO_PIXELS, RATIOS, type AdSpec, type Ratio } from "../../../src/lib/ads/contracts";
import {
  EDIT_ERROR_TEXT,
  EditHistoryEntrySchema,
  MAX_EDIT_HISTORY,
  editModeOf,
  parseEditJobPayload,
  type AdEditPatch,
  type EditErrorCode,
  type EditHistoryEntry,
  type EditJobPayload,
  type EditJobResult,
} from "../../../src/lib/ads/edit-contract";
import type { AIProvider } from "../providers/types";
import { transientReason } from "../providers/errors";
import { PLATE_TEMPLATE_ID, TEMPLATE_IDS } from "../render/static/layout";
import { parsePlateMeta } from "../render/static/plate";
import { overridesOf, type StyleOverrides } from "../render/static/overrides";
import type { BrandKit, RenderedFile, StaticRenderInput } from "../render/static/types";
import { runKey } from "../storage/keys";
import { buildBrandKit } from "./brandkit";
import { lockedPreview } from "./bonus";
import { PermanentJobError, type JobContext } from "./context";
import { applyEditPatch, type PatchAsset } from "./edit-patch";
import { loadStaticModule } from "./modules";
import { isMissingObject } from "./render";
import type { ClaimedJob } from "../queue/queue";

/** An upload must have a short side of at least this many px (the renderer crops it to fill the frame). */
export const MIN_UPLOAD_SHORT_SIDE = 400;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const UPLOAD_FORMATS: Record<string, string> = { jpeg: "jpg", png: "png", webp: "webp", avif: "avif" };
/** How many finished undo operation ids are remembered on the ad (idempotent retry of an undo job). */
const UNDO_OPS_KEPT = 40;

/** What a render returns for the edit (the subset of DetailedStaticRenderResult used here). */
export interface EditRenderOut {
  files: RenderedFile[];
  template?: string;
  reports?: Array<{ field?: unknown; bodyShown?: unknown; template?: unknown }>;
}
export interface EditDeps {
  /** Renders the spec. Default: the pooled render browser + renderStaticAdWith. Tests inject a fake. */
  render?: (input: StaticRenderInput) => Promise<EditRenderOut>;
}

export type Row = { adId: string; ratio: string; storageKey: string; mime: string; width: number; height: number; bytes: number; expiresAt: Date };
type HistAsset = EditHistoryEntry["before"]["assets"][number];
export type Json = Record<string, unknown>;

/** Internal control flow: a user-fixable problem that becomes an ok:false result. */
export class EditFail extends Error {
  constructor(readonly code: EditErrorCode) {
    super(code);
  }
}

/** Provider handed to the renderer: an edit makes no AI call, so any attempt is a bug and must fail loudly. */
export function noAiProvider(name: AIProvider["name"]): AIProvider {
  const refuse = async (): Promise<never> => {
    throw new Error("edit_static makes no AI calls");
  };
  return { name, text: refuse, image: refuse, health: async () => ({ ok: true }) };
}

/** Registered handler (runner.ts HANDLERS). */
export async function editStaticJob(ctx: JobContext): Promise<unknown> {
  return runEditStatic(ctx, ctx.job);
}

export async function runEditStatic(ctx: JobContext, job: ClaimedJob = ctx.job, deps: EditDeps = {}): Promise<EditJobResult> {
  let payload: EditJobPayload;
  try {
    payload = parseEditJobPayload(job.payload);
  } catch (e) {
    throw new PermanentJobError(`bad edit_static payload: ${e instanceof Error ? e.message.slice(0, 300) : String(e)}`);
  }
  try {
    return await editAd(ctx, job, payload, deps);
  } catch (e) {
    if (e instanceof EditFail) return { ok: false, editId: payload.editId, code: e.code, message: EDIT_ERROR_TEXT[e.code] };
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// helpers (pure unless noted)

export function historyOf(vb: Json): EditHistoryEntry[] {
  const raw = Array.isArray(vb.edits) ? (vb.edits as unknown[]) : [];
  return raw.flatMap((e) => {
    const p = EditHistoryEntrySchema.safeParse(e);
    return p.success ? [p.data] : [];
  });
}

const isRatio = (r: string): r is Ratio => (RATIOS as readonly string[]).includes(r);
export const isImageMime = (m: string) => m === "image/png" || m === "image/jpeg";
/** The rows an edit replaces: the png/jpeg of every ratio, and the blurred "preview" (posters and the like stay). */
const isEditRow = (r: { ratio: string; mime: string }) => (isRatio(r.ratio) && isImageMime(r.mime)) || r.ratio === "preview";

/** The background family the ad was delivered with (visualBrief.render.field), so a re-render does not rotate it for set variety. */
export function pinFieldOf(vb: Json | null): { pinField?: "accent" | "dark" | "page" } {
  const f = (vb?.render as { field?: unknown } | undefined)?.field;
  return f === "accent" || f === "dark" || f === "page" ? { pinField: f } : {};
}

export function ratiosOf(rows: Array<{ ratio: string; mime: string }>): Ratio[] {
  return RATIOS.filter((r) => rows.some((x) => x.ratio === r && isImageMime(x.mime)));
}

export function versionOf(vb: Json): number {
  return typeof vb.editVersion === "number" && Number.isFinite(vb.editVersion) ? Math.max(0, Math.floor(vb.editVersion)) : 0;
}

function toHistAsset(r: { ratio: string; storageKey: string; mime: string; width: number; height: number; bytes: number }): HistAsset {
  return { ratio: r.ratio, storageKey: r.storageKey, mime: r.mime, width: r.width, height: r.height, bytes: r.bytes };
}

/** Storage keys of an edit's customer uploads: ws/<workspaceId>/uploads/<file>. Anything else (other workspace, other area) is refused. */
export function isOwnUploadKey(key: string, workspaceId: string): boolean {
  const prefix = `ws/${workspaceId}/uploads/`;
  if (!key.startsWith(prefix)) return false;
  const rest = key.slice(prefix.length);
  return /^[A-Za-z0-9._-]+$/.test(rest) && rest !== "." && rest !== "..";
}

/** Reads an image's real size (EXIF rotation applied) and format; null when it is not a picture the renderer can use. */
async function probeImage(buf: Buffer): Promise<{ width: number; height: number; ext: string } | null> {
  try {
    const meta = await sharp(buf, { failOn: "none" }).metadata();
    const ext = meta.format ? UPLOAD_FORMATS[meta.format] : undefined;
    const width = meta.autoOrient?.width ?? meta.width;
    const height = meta.autoOrient?.height ?? meta.height;
    if (!ext || !width || !height) return null;
    return { width, height, ext };
  } catch {
    return null;
  }
}

/** Fetches a storage object, mapping "not there" to null and rethrowing anything else (transient errors retry the job). */
export async function getOrNull(ctx: JobContext, key: string): Promise<Buffer | null> {
  try {
    return await ctx.storage.get(key);
  } catch (e) {
    if (isMissingObject(e)) return null;
    throw e;
  }
}

/**
 * Brand assets the profile does not list but the ad uses: the customer's uploads (also from earlier edits) and a plate image.
 * The patch's own imageKey is validated (own workspace, readable, short side >= 400); keys of earlier edits that vanished are skipped.
 */
export async function loadExtraAssets(ctx: JobContext, workspaceId: string, workDir: string, brand: BrandKit, keys: string[], patchKey: string | null): Promise<BrandKit["assets"]> {
  const out: BrandKit["assets"] = [];
  const known = new Set(brand.assets.map((a) => a.key));
  const dir = path.join(workDir, "extra");
  await mkdir(dir, { recursive: true });
  for (const key of [...new Set(keys)]) {
    if (known.has(key)) continue;
    const isUpload = isOwnUploadKey(key, workspaceId);
    const isPatch = key === patchKey;
    if (isPatch && !isUpload) {
      // Another workspace's upload, a path trick or any other storage key is never loaded; plain unknown keys fall through to image_missing in applyEditPatch.
      if (key.startsWith("ws/")) throw new EditFail("image_missing");
      continue;
    }
    if (!isUpload && !key.startsWith(`ws/${workspaceId}/`)) continue;
    const buf = await getOrNull(ctx, key);
    if (!buf) {
      if (isPatch) throw new EditFail("image_missing");
      continue;
    }
    const info = buf.length <= MAX_UPLOAD_BYTES ? await probeImage(buf) : null;
    if (isPatch && (!info || Math.min(info.width, info.height) < MIN_UPLOAD_SHORT_SIDE)) throw new EditFail("image_unusable");
    if (!info) continue;
    const file = path.join(dir, `${out.length}.${info.ext}`);
    await writeFile(file, buf);
    // hasFace TRUE: a customer photo may show people, so the renderer uses its safe (face-preserving) crop.
    out.push({ key, sourceUrl: key, kind: "photo", width: info.width, height: info.height, hasFace: isUpload, path: file });
  }
  return out;
}

export async function defaultRender(ctx: JobContext, input: StaticRenderInput): Promise<EditRenderOut> {
  const m = await loadStaticModule();
  if (!m.ok) throw new Error(m.error);
  const withB = m.mod.renderStaticAdWith;
  if (!withB) throw new Error("render/static/index.ts does not export renderStaticAdWith");
  const res = ctx.shared.withRenderBrowser ? await ctx.shared.withRenderBrowser((b) => withB(b, input), ctx.signal) : await withB(await ctx.shared.renderBrowser(), input);
  return res as unknown as EditRenderOut;
}

/** Renders the spec at the wanted ratios and runs the deterministic file checks. Maps renderer errors to edit codes / retry. */
async function renderChecked(ctx: JobContext, job: ClaimedJob, deps: EditDeps, input: StaticRenderInput, ratios: Ratio[]): Promise<{ out: EditRenderOut; files: Array<RenderedFile & { body: Buffer }> }> {
  try {
    const out = await (deps.render ? deps.render(input) : defaultRender(ctx, input));
    const files: Array<RenderedFile & { body: Buffer }> = [];
    for (const ratio of ratios) {
      const mine = out.files.filter((f) => f.ratio === ratio && isImageMime(f.mime));
      if (mine.length === 0) throw new Error(`renderer returned no image for ${ratio}`);
      for (const f of mine) {
        const st = await stat(f.path);
        if (st.size <= 0) throw new Error(`empty render file ${f.path}`);
        const body = await readFile(f.path);
        const meta = await sharp(body).metadata();
        const want = RATIO_PIXELS[ratio];
        if (meta.width !== want.width || meta.height !== want.height) throw new Error(`render ${ratio} is ${meta.width}x${meta.height}, expected ${want.width}x${want.height}`);
        if (meta.format !== (f.mime === "image/png" ? "png" : "jpeg")) throw new Error(`render ${ratio} is ${meta.format} but labelled ${f.mime}`);
        files.push({ ...f, body });
      }
    }
    return { out, files };
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    const code = (e as { code?: unknown }).code;
    if (code === "text_overflow") throw new EditFail("text_too_long");
    if (code === "low_contrast") throw new EditFail("layout_unsupported");
    if (code === "file_too_large") throw new EditFail("render_failed");
    if (transientReason(e)) throw e; // the runner retries network-ish errors without spending an attempt
    if (job.attempts >= job.maxAttempts) throw new EditFail("render_failed"); // crashed on every attempt: tell the customer, change nothing
    throw e;
  }
}

/** Uploads the rendered files (+ the blurred preview when the ad had one) under version-suffixed keys; returns the new rows. */
async function uploadRows(ctx: JobContext, ad: { id: string; runId: string; workspaceId: string }, editId: string, files: Array<RenderedFile & { body: Buffer }>, shape: Array<{ ratio: string; mime: string }>, expiresAt: Date): Promise<Row[]> {
  const rows: Row[] = [];
  const tag = `e${editId.replace(/[^A-Za-z0-9_-]/g, "")}`;
  for (const f of files) {
    // Mirror the ad's existing shape per ratio (png+jpeg normally); a ratio with no known rows gets both.
    const had = shape.filter((s) => s.ratio === f.ratio && isImageMime(s.mime));
    if (had.length && !had.some((s) => s.mime === f.mime)) continue;
    const ext = f.mime === "image/jpeg" ? "jpg" : "png";
    const key = runKey(ad.workspaceId, ad.runId, "ads", ad.id, `${f.ratio.replace(":", "x")}-${tag}.${ext}`);
    await ctx.storage.put(key, f.body, f.mime);
    rows.push({ adId: ad.id, ratio: f.ratio, storageKey: key, mime: f.mime, width: f.width, height: f.height, bytes: f.body.length, expiresAt });
  }
  if (shape.some((s) => s.ratio === "preview")) {
    const src = files.find((f) => f.ratio === "9:16" && f.mime === "image/png") ?? files.find((f) => f.mime === "image/png") ?? files[0];
    if (src) {
      const { jpg, width, height } = await lockedPreview(src.body);
      const key = runKey(ad.workspaceId, ad.runId, "ads", ad.id, `preview-${tag}.jpg`);
      await ctx.storage.put(key, jpg, "image/jpeg");
      rows.push({ adId: ad.id, ratio: "preview", storageKey: key, mime: "image/jpeg", width, height, bytes: jpg.length, expiresAt });
    }
  }
  return rows;
}

/** Everything the commit needs to know about the state this edit was computed from (re-checked under the lock). */
function stateSig(vb: Json, rows: Array<{ storageKey: string }>, status: string): string {
  const hist = historyOf(vb);
  return JSON.stringify({ spec: vb.spec ?? null, overrides: vb.overrides ?? null, newest: hist.length ? hist[hist.length - 1]!.id : null, n: hist.length, v: versionOf(vb), keys: rows.map((r) => r.storageKey).sort(), status });
}

export interface CommitPlan {
  mode: "apply" | "undo";
  editId: string;
  by: string;
  patch?: AdEditPatch;
  /** Spec + overrides the new live rows show. */
  spec: AdSpec;
  overrides: StyleOverrides | undefined;
  rows: Row[];
  /** Merged into visualBrief.render (template/field/bodyShown of the new render). */
  renderMeta?: Json;
  /** Replaces visualBrief.render outright (a conversion changes the render path, so a merge would keep the old one). */
  renderReplace?: Json;
  /** Merged into visualBrief (e.g. a conversion's plate meta + `converted` marker). */
  extra?: Json;
  /** Undo of a "Make this ad editable" conversion: put the flat ad's render meta back and drop the plate bookkeeping. */
  undoConvert?: { render: Json | null; plateKey: string | null };
  /** The state this plan was computed from. */
  baseVb: Json;
  baseSpec: Json;
  baseRows: Array<{ id: string; ratio: string; storageKey: string; mime: string; width: number; height: number; bytes: number }>;
  baseStatus: string;
}

export async function commit(ctx: JobContext, adId: string, plan: CommitPlan): Promise<{ version: number; hist: EditHistoryEntry[]; dropped: EditHistoryEntry[]; replaced: HistAsset[] } | "stale"> {
  const now = ctx.now();
  return ctx.db.$transaction(async (tx) => {
    // Same lock as render commits: one writer per ad, so an edit never interleaves with a re-render or another edit.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"render:" + adId}))`;
    const fresh = await tx.ad.findUnique({ where: { id: adId }, select: { status: true, kind: true, visualBrief: true } });
    const freshRows = await tx.adAsset.findMany({ where: { adId } });
    if (!fresh) return "stale" as const;
    const freshVb = (fresh.visualBrief ?? {}) as Json;
    const freshReplaced = freshRows.filter(isEditRow);
    const baseReplaced = plan.baseRows.filter(isEditRow);
    if (fresh.status !== "ready" || stateSig(freshVb, freshReplaced, fresh.status) !== stateSig(plan.baseVb, baseReplaced, plan.baseStatus)) return "stale" as const;

    const freshHist = historyOf(freshVb);
    const replaced = freshReplaced.map(toHistAsset);
    let hist: EditHistoryEntry[];
    let dropped: EditHistoryEntry[] = [];
    if (plan.mode === "apply") {
      const entry: EditHistoryEntry = {
        id: plan.editId,
        at: now.toISOString(),
        by: plan.by,
        patch: plan.patch!,
        before: { spec: JSON.parse(JSON.stringify(plan.baseSpec)) as Json, overrides: (freshVb.overrides as Json | undefined) ?? null, assets: replaced },
      };
      hist = [...freshHist, entry];
      if (hist.length > MAX_EDIT_HISTORY) {
        dropped = hist.slice(0, hist.length - MAX_EDIT_HISTORY);
        hist = hist.slice(hist.length - MAX_EDIT_HISTORY);
      }
    } else {
      hist = freshHist.slice(0, -1);
    }
    const version = versionOf(freshVb) + 1;
    const next: Json = { ...freshVb, ...plan.spec.visual, spec: plan.spec, edits: hist, editVersion: version };
    if (plan.overrides) next.overrides = plan.overrides;
    else delete next.overrides;
    if (plan.renderReplace) next.render = plan.renderReplace;
    else if (plan.renderMeta) next.render = { ...((freshVb.render as Json | undefined) ?? {}), ...plan.renderMeta };
    if (plan.extra) Object.assign(next, plan.extra);
    if (plan.undoConvert) {
      if (plan.undoConvert.render) next.render = plan.undoConvert.render;
      delete next.plate;
      delete next.converted;
    }
    // Delivered images never carry the "Made with Komendly" mark: make sure no later pass thinks one is owed.
    const branding = freshVb.branding as Json | undefined;
    if (branding && branding.required === true) next.branding = { ...branding, required: false };
    if (plan.mode === "undo") next.undoneOps = [...(Array.isArray(freshVb.undoneOps) ? (freshVb.undoneOps as unknown[]) : []), plan.editId].slice(-UNDO_OPS_KEPT);

    await tx.adAsset.deleteMany({ where: { adId, id: { in: freshRows.filter(isEditRow).map((r) => r.id) } } });
    await tx.adAsset.createMany({ data: plan.rows });
    await tx.ad.update({
      where: { id: adId },
      data: { headline: plan.spec.headline, body: plan.spec.body ?? null, cta: plan.spec.cta ?? null, visualBrief: next as unknown as Prisma.InputJsonValue },
    });
    return { version, hist, dropped, replaced };
  });
}

/** Best-effort delete of objects nothing refers to any more: never a key a remaining history entry or a live row still uses. */
export async function sweepObjects(ctx: JobContext, candidates: string[], keep: { hist: EditHistoryEntry[]; liveKeys: string[] }): Promise<void> {
  const referenced = new Set<string>(keep.liveKeys);
  for (const e of keep.hist) for (const a of e.before.assets) referenced.add(a.storageKey);
  const doomed = [...new Set(candidates)].filter((k) => !referenced.has(k));
  if (!doomed.length) return;
  await ctx.storage.deleteRunObjects(doomed).catch(() => undefined);
}

// ---------------------------------------------------------------------------------------------------------------------

async function editAd(ctx: JobContext, job: ClaimedJob, payload: EditJobPayload, deps: EditDeps): Promise<EditJobResult> {
  const { db } = ctx;
  const ad = await db.ad.findUnique({ where: { id: payload.adId }, include: { run: { include: { brandProfile: true } }, assets: true } });
  if (!ad) throw new EditFail("not_editable");
  if ((job.workspaceId && job.workspaceId !== ad.workspaceId) || (job.adId && job.adId !== ad.id)) throw new EditFail("not_editable");
  const vb = (ad.visualBrief ?? {}) as Json;
  const hist = historyOf(vb);
  const newest = hist.length ? hist[hist.length - 1]! : null;
  const isUndo = "undo" in payload;
  const doneRatios = ratiosOf(ad.assets);
  const already: EditJobResult = { ok: true, editId: payload.editId, version: versionOf(vb), ratios: doneRatios };

  // Idempotent retry: this edit is already part of the ad (or this undo already ran): nothing to do.
  if (!isUndo && hist.some((e) => e.id === payload.editId)) return already;
  if (isUndo && !hist.some((e) => e.id === payload.editId) && Array.isArray(vb.undoneOps) && (vb.undoneOps as unknown[]).includes(payload.editId)) return already;

  if (ad.kind !== "static" || ad.status !== "ready" || editModeOf(ad) !== "live") throw new EditFail("not_editable");
  if (!("undo" in payload) && payload.baseEditId !== undefined && (payload.baseEditId ?? null) !== (newest?.id ?? null)) throw new EditFail("stale");

  const baseRows = ad.assets.map((a) => ({ id: a.id, ratio: a.ratio, storageKey: a.storageKey, mime: a.mime, width: a.width, height: a.height, bytes: a.bytes }));
  const baseSpecParsed = AdSpecSchema.safeParse(vb.spec);
  if (!baseSpecParsed.success) throw new EditFail("not_editable");
  const baseSpec = baseSpecParsed.data;
  const baseOverrides = overridesOf(vb);
  const expiresAt = new Date(ctx.now().getTime() + ctx.config.assetTtlDays * 86_400_000);
  const base = { baseVb: vb, baseSpec: vb.spec as Json, baseRows, baseStatus: ad.status };
  const finish = async (plan: CommitPlan): Promise<EditJobResult> => {
    const committed = await commit(ctx, ad.id, plan);
    if (committed === "stale") {
      // Delete this attempt's uploads, but never a key the ad now uses (a parallel attempt of this very job may have landed).
      const live = await db.adAsset.findMany({ where: { adId: ad.id }, select: { storageKey: true } });
      await sweepObjects(ctx, plan.rows.map((r) => r.storageKey), { hist: historyOf(((await db.ad.findUnique({ where: { id: ad.id }, select: { visualBrief: true } }))?.visualBrief ?? {}) as Json), liveKeys: live.map((r) => r.storageKey) });
      throw new EditFail("stale");
    }
    const liveKeys = plan.rows.map((r) => r.storageKey);
    // Apply: entries that fell off the history lose their objects. Undo: the undone edit's own images are no longer referenced.
    await sweepObjects(ctx, plan.mode === "apply" ? committed.dropped.flatMap((e) => e.before.assets.map((a) => a.storageKey)) : [...committed.replaced.map((a) => a.storageKey), ...(plan.undoConvert?.plateKey ? [plan.undoConvert.plateKey] : [])], { hist: committed.hist, liveKeys });
    return { ok: true, editId: payload.editId, version: committed.version, ratios: ratiosOf(plan.rows) };
  };

  // ---- undo: put the newest entry's before-state back (its stored images), or re-render it when those are gone ----
  if ("undo" in payload) {
    if (!newest || (hist.some((e) => e.id === payload.editId) && newest.id !== payload.editId)) throw new EditFail("stale");
    const prev = AdSpecSchema.safeParse(newest.before.spec);
    if (!prev.success) throw new EditFail("unsupported_field");
    const prevOverrides = overridesOf({ overrides: newest.before.overrides });
    const stored = newest.before.assets;
    let present = true;
    if (ctx.storage.exists) for (const a of stored) if (!(await ctx.storage.exists(a.storageKey))) present = false;
    // Undoing "Make this ad editable": the flat original comes back exactly as it was (its stored files), never a re-render.
    const conv = (vb.converted ?? null) as { convertId?: unknown; plateKey?: unknown; from?: { render?: unknown } } | null;
    const undoConvert = conv && conv.convertId === newest.id
      ? { render: conv.from?.render && typeof conv.from.render === "object" ? (conv.from.render as Json) : null, plateKey: typeof conv.plateKey === "string" ? conv.plateKey : null }
      : undefined;
    if (undoConvert && (!present || !stored.length)) throw new EditFail("render_failed");
    if (present && stored.length) {
      const rows: Row[] = stored.map((a) => ({ adId: ad.id, ...a, expiresAt }));
      return finish({ mode: "undo", editId: payload.editId, by: payload.requestedBy, spec: prev.data, overrides: prevOverrides, rows, ...(undoConvert ? { undoConvert } : {}), ...base });
    }
    const rows = await renderToRows(ctx, job, deps, ad, prev.data, prevOverrides, null, null, stored.length ? stored : baseRows, payload.editId, expiresAt);
    return finish({ mode: "undo", editId: payload.editId, by: payload.requestedBy, spec: rows.spec, overrides: prevOverrides, rows: rows.rows, renderMeta: rows.renderMeta, ...base });
  }

  // ---- apply a patch ----
  const r = await renderToRows(ctx, job, deps, ad, baseSpec, baseOverrides, payload.patch, vb, baseRows, payload.editId, expiresAt);
  return finish({ mode: "apply", editId: payload.editId, by: payload.requestedBy, patch: payload.patch, spec: r.spec, overrides: r.overrides, rows: r.rows, renderMeta: r.renderMeta, ...base });
}

/**
 * Builds the brand kit (+ the customer's upload), applies the patch (when given), renders every ratio the ad has and uploads
 * the new files. With no patch it just re-renders `spec` (undo whose stored images are gone).
 */
export async function renderToRows(
  ctx: JobContext,
  job: ClaimedJob,
  deps: EditDeps,
  ad: { id: string; runId: string; workspaceId: string; run: { extraction: unknown; brandProfile: Parameters<typeof buildBrandKit>[2]["profile"]; ratios: string[] } },
  spec: AdSpec,
  overrides: StyleOverrides | undefined,
  patch: AdEditPatch | null,
  vb: Json | null,
  shape: Array<{ ratio: string; mime: string }>,
  editId: string,
  expiresAt: Date,
): Promise<{ spec: AdSpec; overrides: StyleOverrides | undefined; rows: Row[]; renderMeta: Json }> {
  const known = ratiosOf(shape);
  const fromRun = ad.run.ratios.filter(isRatio);
  const ratios: Ratio[] = known.length ? known : fromRun.length ? fromRun : ["4:5"];
  const workDir = await mkdtemp(path.join(ctx.config.scratchDir, `edit-${ad.id}-`));
  const uploaded: string[] = [];
  try {
    const patchKey = patch && typeof patch.imageKey === "string" ? patch.imageKey : null;
    const brand = await buildBrandKit(ctx.storage, workDir, { extraction: ad.run.extraction, profile: ad.run.brandProfile }, [...(patchKey ? [patchKey] : []), ...spec.visual.assetKeys]);
    const extras = await loadExtraAssets(ctx, ad.workspaceId, workDir, brand, [...(patchKey ? [patchKey] : []), ...spec.visual.assetKeys], patchKey);
    brand.assets = [...extras, ...brand.assets];
    // A plate_overlay ad keeps its text-free background: register the plate (visualBrief.plate) on the first asset key.
    const plateMeta = parsePlateMeta(vb?.plate);
    const plateKey = spec.visual.assetKeys[0];
    if (plateMeta && plateKey && brand.assets.some((a) => a.key === plateKey)) brand.plates = { ...(brand.plates ?? {}), [plateKey]: plateMeta };

    let next = spec;
    let nextOverrides = overrides;
    if (patch) {
      // Keep the layout the customer is looking at: the renderer may have rotated the planned layout for set variety.
      const rendered = (vb?.render as { template?: unknown } | undefined)?.template;
      const templates: string[] = [...TEMPLATE_IDS, ...(brand.plates ? [PLATE_TEMPLATE_ID] : [])];
      const pinned = typeof rendered === "string" && templates.includes(rendered) && spec.visual.layout !== rendered ? { ...spec, visual: { ...spec.visual, layout: rendered } } : spec;
      const assets: PatchAsset[] = brand.assets.map((a) => ({ key: a.key, kind: a.kind, hasFace: a.hasFace, width: a.width, height: a.height }));
      // An emptied body/button means "none".
      const clean: AdEditPatch = { ...patch, ...(patch.body === "" ? { body: null } : {}), ...(patch.cta === "" ? { cta: null } : {}) };
      const res = applyEditPatch({ spec: pinned, overrides, patch: clean, assets, templates });
      if (!res.ok) throw new EditFail(res.code);
      next = res.spec;
      nextOverrides = res.overrides;
    }
    // The image model is never called: a spec that asked for generated imagery is re-rendered without it (the picture was never stored).
    const parsed = AdSpecSchema.safeParse({ ...next, visual: { ...next.visual, generateImagery: false } });
    if (!parsed.success) throw new EditFail("unsupported_field");
    next = parsed.data;

    const input: StaticRenderInput = { spec: next, brand, ratios, workDir, provider: noAiProvider(ctx.provider.name), signal: ctx.signal, usedTemplates: [], usedFields: [], ...(nextOverrides ? { overrides: nextOverrides } : {}), ...pinFieldOf(vb) };
    const { out, files } = await renderChecked(ctx, job, deps, input, ratios);
    // The customer's new body must actually be on the picture; the templates drop body copy they have no room for.
    if (patch && typeof patch.body === "string" && (out.reports ?? []).some((x) => x.bodyShown === false)) throw new EditFail(patch.body.length > 70 ? "text_too_long" : "layout_unsupported");

    const rows = await uploadRows(ctx, ad, editId, files, shape, expiresAt);
    if (rows.length === 0) throw new Error("edit produced no image rows"); // an ad must never be left without files
    uploaded.push(...rows.map((x) => x.storageKey));
    const field = (out.reports ?? []).find((x) => typeof x.field === "string")?.field;
    const renderMeta: Json = {
      ...(typeof out.template === "string" ? { template: out.template } : {}),
      ...(typeof field === "string" ? { field } : {}),
      ...((out.reports ?? []).some((x) => typeof x.bodyShown === "boolean") ? { bodyShown: (out.reports ?? []).every((x) => x.bodyShown !== false) } : {}),
    };
    return { spec: next, overrides: nextOverrides, rows, renderMeta };
  } catch (e) {
    // Nothing was committed: do not leave this attempt's uploads behind (same keys are rewritten by a retry anyway).
    if (uploaded.length) await ctx.storage.deleteRunObjects(uploaded).catch(() => undefined);
    throw e;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
