// render_static / render_motion jobs.
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { imageMime } from "../storage/image-mime";
import path from "node:path";
import { AdSpecSchema, type AdSpec, type Ratio, RATIOS } from "../../../src/lib/ads/contracts";
import { enqueue, priorityFor } from "../queue/queue";
import { runKey } from "../storage/keys";
import { buildBrandKit } from "./brandkit";
import { supersededReason } from "./render-guard";
import { PermanentJobError, type JobContext } from "./context";
import { loadBrandHistory, sceneOffset } from "./brand-history";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { PLAN_SYSTEM } from "../prompts/plan";
import { structured } from "../providers/structured";
import { loadMotionModule, loadStaticModule } from "./modules";
import { staticMode } from "../render/composed/mode";
import { photoFallbackSpec, tryComposed } from "../render/composed/fallback";
import { rejectedAssetKeys } from "./plan";
import { newComposedTimings } from "../render/composed/index";
import { log } from "../log";
import { renderedBody } from "../render/composed/prompt";
import { BONUS_PRIORITY, bonusKindOf, fallbackOf, isLocked } from "./trial-fill";
import { onBonusTerminal, storyFrame } from "./bonus";
import { brandingFor } from "../growth/viral-branding";
import { runTransientBudget, SnoozeJobError, withSnooze } from "./snooze";
import { isPaidRun } from "./paid";
import { isEditedBrief, overridesOf } from "../render/static/overrides";

/** A render module that failed to load (bad deploy, missing binary) is waited for (~1.5 h), not a dead ad. */
const MODULE_WAIT = { counter: "moduleWaits", max: 8, baseMs: 60_000, capMs: 15 * 60_000 } as const;
/** A bonus story waits for its source ad's image (in flight, or being restored after an asset sweep): ~1 day. */
export const STORY_SOURCE_WAIT = { counter: "storySourceWaits", max: 60, baseMs: 60_000, capMs: 30 * 60_000 } as const;
/** Paid runs get more QC attempts (LLM judge schema failures are not the ad's fault). */
export const PAID_QC_MAX_ATTEMPTS = 5;

/** Templates show body copy only up to this length (shortBody); longer bodies are shortened, not dropped. */
export const BODY_FIT_MAX = 70;

/** Shorten an over-long body to fit (same meaning, no new claims); keeps headline and CTA. */
export async function fitBody(ctx: JobContext, spec: AdSpec, max = BODY_FIT_MAX): Promise<AdSpec> {
  if (!spec.body || spec.body.length <= max) return spec;
  const r = await structured(
    ctx.provider,
    z.object({ body: z.string() }),
    {
      system: PLAN_SYSTEM,
      prompt: `This ad's body line is too long for the layout. Rewrite it in at most ${max} characters: same point, plain words, no new claims, no numbers that are not already in it.\nheadline: ${spec.headline}\nbody: ${spec.body}`,
      reasoning: "low",
      signal: ctx.signal,
    },
    ctx.usage,
  ).catch(() => null);
  const firstSentence = /^(.+?[.!?])(\s|$)/.exec(spec.body)?.[1];
  const body = r && r.body.trim().length > 0 && r.body.trim().length <= max ? r.body.trim() : firstSentence && firstSentence.length <= max ? firstSentence : null;
  return body ? AdSpecSchema.parse({ ...spec, body }) : spec;
}

const ShortCopy = z.object({ headline: z.string(), body: z.string().optional(), cta: z.string().optional() });

/** Ask the strategist to shorten copy that overflowed the layout (same idea, fewer words). */
export async function shortenCopy(ctx: JobContext, spec: AdSpec, why: string): Promise<AdSpec> {
  const r = await structured(
    ctx.provider,
    ShortCopy,
    {
      system: PLAN_SYSTEM,
      prompt: `This ad's copy does not fit the layout (${why}). Rewrite it ~35% shorter: same angle, same buyer moment, plain words, no new claims.\nheadline: ${spec.headline}\nbody: ${spec.body ?? ""}\ncta: ${spec.cta ?? ""}`,
      reasoning: "low",
      signal: ctx.signal,
    },
    ctx.usage,
  );
  return AdSpecSchema.parse({
    ...spec,
    headline: r.headline.slice(0, 90),
    body: r.body ? r.body.slice(0, 220) : undefined,
    cta: r.cta ? r.cta.slice(0, 30) : spec.cta,
  });
}

export async function effectivePalette(brand: { colors: Array<{ hex: string; role: string }>; logoPath: string | null }): Promise<Record<string, unknown>> {
  const { buildPalette } = await import("../render/static/color");
  const { analyzeLogo, logoWantsDark } = await import("../render/static/logo");
  const info = brand.logoPath ? await analyzeLogo(brand.logoPath) : null;
  return { ...buildPalette(brand.colors, info?.vivid ?? null, logoWantsDark(info)), logoVivid: info?.vivid ?? null };
}

export function specFromAd(ad: { visualBrief: unknown }): AdSpec {
  const vb = ad.visualBrief as { spec?: unknown } | null;
  const parsed = AdSpecSchema.safeParse(vb?.spec);
  if (!parsed.success) throw new PermanentJobError("ad has no valid spec in visualBrief.spec");
  return parsed.data;
}

function runRatios(ratios: string[]): Ratio[] {
  const r = ratios.filter((x): x is Ratio => (RATIOS as readonly string[]).includes(x));
  return r.length ? r : ["4:5"];
}

/** Extract templates, background fields, and asset keys used by sibling static ads in one query. */
export function summarizeRunBriefs(rows: ReadonlyArray<{ visualBrief: unknown }>): { templates: string[]; fields: string[]; assets: string[] } {
  const templates: string[] = [];
  const fields: string[] = [];
  const assets = new Set<string>();
  for (const r of rows) {
    const vb = r.visualBrief as { assetKeys?: unknown; render?: { template?: unknown; field?: unknown; assetKeys?: unknown } } | null;
    const tpl = vb?.render?.template;
    if (typeof tpl === "string") templates.push(tpl);
    const fld = vb?.render?.field;
    if (typeof fld === "string" && fld.length > 0) fields.push(fld);
    const keys = Array.isArray(vb?.render?.assetKeys) ? vb.render.assetKeys : Array.isArray(vb?.assetKeys) ? vb.assetKeys : [];
    for (const k of keys) if (typeof k === "string") assets.add(k);
  }
  return { templates: templates.sort(), fields: fields.sort(), assets: [...assets].sort() };
}

export async function runBriefUsage(db: JobContext["db"], runId: string, adId: string): Promise<{ templates: string[]; fields: string[]; assets: string[] }> {
  const rows = await db.ad.findMany({ where: { runId, kind: "static", id: { not: adId } }, select: { visualBrief: true } });
  return summarizeRunBriefs(rows);
}

/** Templates already used by the run's other static ads (from their render meta), for the per-set cap. */
export async function runTemplatesUsed(db: JobContext["db"], runId: string, adId: string): Promise<string[]> {
  return (await runBriefUsage(db, runId, adId)).templates;
}

/** Real asset keys the run's other static ads show (rendered) or are planned to show, so this ad picks a different photo. */
export async function runAssetsUsed(db: JobContext["db"], runId: string, adId: string): Promise<string[]> {
  return (await runBriefUsage(db, runId, adId)).assets;
}

/** Background field families (accent/dark/page/photo) of the run's other ads, from their render meta. */
export async function runFieldsUsed(db: JobContext["db"], runId: string, adId: string): Promise<string[]> {
  return (await runBriefUsage(db, runId, adId)).fields;
}

/** Perceptual hashes of the run's other composed ads, for the diversity check. */
export function extractComposedHashes(rows: ReadonlyArray<{ visualBrief: unknown }>): string[] {
  return rows
    .map((r) => (r.visualBrief as { render?: { hash?: unknown } } | null)?.render?.hash)
    .filter((h): h is string => typeof h === "string" && h.length > 0)
    .sort();
}

export async function runComposedHashes(db: JobContext["db"], runId: string, adId: string): Promise<string[]> {
  const rows = await db.ad.findMany({ where: { runId, kind: "static", id: { not: adId } }, select: { visualBrief: true } });
  return extractComposedHashes(rows);
}

/** Runs fn on a pooled render browser, timing the wait for a page slot and the render itself. */
async function timedBrowser<T>(
  pool: <R>(fn: (b: import("playwright").Browser) => Promise<R>, signal?: AbortSignal) => Promise<R>,
  fn: (b: import("playwright").Browser) => Promise<T>,
  signal: AbortSignal,
  lap: (name: string, t: number) => void,
): Promise<T> {
  const tWait = Date.now();
  return pool((b) => {
    lap("browserWaitMs", tWait);
    const tRender = Date.now();
    return fn(b).finally(() => lap("templateRenderMs", tRender));
  }, signal);
}

/** Buyer brief for the motion script: the brand profile's audience, offer and pains (in the buyer's words). */
export function motionBrief(bp: { audience?: string | null; mainOffer?: string | null; pains?: unknown; facts?: unknown } | null): { audience?: string; offer?: string; pains: string[]; facts: string[] } {
  const pains = Array.isArray(bp?.pains) ? (bp.pains as unknown[]).map((p) => (typeof p === "string" ? p : typeof (p as { text?: unknown })?.text === "string" ? (p as { text: string }).text : "")).filter(Boolean) : [];
  // Verified site facts (QC grounds every on-screen claim against these).
  const facts = Array.isArray(bp?.facts) ? (bp.facts as unknown[]).map((f) => (typeof (f as { claim?: unknown })?.claim === "string" ? (f as { claim: string }).claim : "")).filter(Boolean).slice(0, 40) : [];
  return { ...(bp?.audience ? { audience: bp.audience } : {}), ...(bp?.mainOffer ? { offer: bp.mainOffer } : {}), pains, facts };
}

/** render_static / render_motion: transient failures and "not ready yet" waits snooze (jobs/snooze.ts) instead of failing. */
export async function renderJob(ctx: JobContext): Promise<unknown> {
  return withSnooze(ctx, () => renderAd(ctx), { maxTransient: () => runTransientBudget(ctx.db, ctx.job.runId) });
}

async function renderAd(ctx: JobContext): Promise<unknown> {
  const { db, storage, job } = ctx;
  if (!job.adId) throw new PermanentJobError("render job without adId");
  const ad = await db.ad.findUnique({ where: { id: job.adId }, include: { run: { include: { brandProfile: true } } } });
  if (!ad) throw new PermanentJobError("ad not found");
  const early = await supersededReason(db, job, ctx.config.workerId);
  if (early) return { skipped: early };
  const run = ad.run;
  let spec = specFromAd(ad);
  const fallback = fallbackOf(ad.visualBrief);
  const bonusKind = bonusKindOf(ad.visualBrief);
  const locked = isLocked(ad.visualBrief);
  const qcFeedback = typeof job.payload.qcFeedback === "string" ? job.payload.qcFeedback : undefined;
  const started = Date.now();
  // Instrumentation: per-phase wall-clock ms, stored in render meta and logged.
  const phases: Record<string, number> = { queueWaitMs: job.claimedAt && job.readyAt ? Math.max(0, job.claimedAt.getTime() - job.readyAt.getTime()) : -1 };
  const lap = (name: string, t: number) => (phases[name] = (phases[name] ?? 0) + Date.now() - t);
  await db.ad.update({ where: { id: ad.id }, data: { status: "rendering" } });

  const workDir = await mkdtemp(path.join(ctx.config.scratchDir, `ad-${ad.id}-`));
  try {
    const tKit = Date.now();
    const brand = await buildBrandKit(storage, workDir, { extraction: run.extraction, profile: run.brandProfile }, spec.visual.assetKeys);
    lap("brandKitMs", tKit);
    let files!: Array<{ ratio: Ratio; path: string; mime: string; width: number; height: number; bytes: number; durationSec?: number }>;
    let posterPath: string | undefined;
    let renderMeta: Record<string, unknown> | null = null;
    let staticPalette: Record<string, unknown> | null = null;
    if (ad.kind === "motion") {
      const m = await loadMotionModule();
      if (!m.ok) throw new SnoozeJobError(m.error, MODULE_WAIT);
      const res = await m.mod.renderMotionAd({
        spec,
        brand,
        siteUrl: run.url,
        ratios: run.isTrial ? ["9:16"] : runRatios(run.ratios),
        workDir,
        provider: ctx.provider,
        maxSeconds: 15,
        signal: ctx.signal,
        qcFeedback,
        brief: motionBrief(run.brandProfile),
      });
      ctx.usage.push(...res.usage);
      files = res.files;
      posterPath = res.posterPath;
      renderMeta = { path: "motion", ...(res.meta ?? {}), ...(res.onScreenText ? { onScreenText: res.onScreenText } : {}) };
    } else {
      // Long body copy is shortened up front so every layout shows it (QC fails "intended body missing").
      // A customer-edited ad (edit_static) keeps the words they typed: no AI shortening on a later re-render (e.g. restored files).
      if (!bonusKind && !isEditedBrief(ad.visualBrief)) {
        const fitted = await fitBody(ctx, spec);
        if (fitted !== spec) {
          spec = fitted;
          await db.ad.update({ where: { id: ad.id }, data: { body: spec.body ?? null, visualBrief: { ...((ad.visualBrief as Record<string, unknown> | null) ?? {}), ...spec.visual, spec } as unknown as Prisma.InputJsonValue } });
        }
      }
      const timings = newComposedTimings();
      const tComposed = Date.now();
      // Diversity also against this brand's earlier runs, and rotate scenes per run (brand memory).
      let briefRowsPromise: Promise<Array<{ visualBrief: unknown }>> | null = null;
      const getBriefRows = () => (briefRowsPromise ??= db.ad.findMany({ where: { runId: run.id, kind: "static", id: { not: ad.id } }, select: { visualBrief: true } }));
      const history = await loadBrandHistory(db, run);
      const avoidHashes = [...extractComposedHashes(await getBriefRows()), ...history.hashes.slice(0, 40)];
      const story = bonusKind === "story" ? await storySource(ctx, ad.visualBrief) : null;
      const ratios: Ratio[] = story ? ["9:16"] : runRatios(run.ratios);
      if (story) spec = { ...spec, visual: { ...spec.visual, ...(story.template ? { layout: story.template } : {}) } };
      const composedInput = { spec, brand, ratios, workDir, avoidHashes, sceneOffset: sceneOffset(history), timings };
      // Trial fallbacks and bonus stories skip the AI-composed image (template renderer only).
      const composed = staticMode() === "composed" && !fallback && !story ? await tryComposed(ctx, composedInput) : story?.frameOnly ? await framedStory(story, workDir) : null;
      if (composed) {
        lap("composedMs", tComposed);
        Object.assign(phases, timings);
      }
      renderMeta = composed?.meta ?? { path: "template", mode: staticMode(), ...(fallback ? { fallback } : {}) };
      if (composed?.files) renderMeta = { ...renderMeta, bodyShown: Boolean(renderedBody(spec)) || !spec.body };
      if (composed?.files) files = composed.files;
      const m = composed?.files ? null : await loadStaticModule();
      if (m && !m.ok) throw new SnoozeJobError(m.error, MODULE_WAIT);
      let briefUsage: { templates: string[]; fields: string[]; assets: string[] } | null = null;
      const getBriefUsage = async () => (briefUsage ??= summarizeRunBriefs(await getBriefRows()));
      // Composed failed or was skipped: the template fallback still shows a real brand photo (or a generated
      // scene) instead of a text-only layout. Pure type stays only for the explicit typographic fallback.
      if (m?.ok && fallback !== "type" && !story) {
        const { imageLayoutsFor } = await import("../render/static/imagery");
        const usage = await getBriefUsage();
        const pf = photoFallbackSpec(spec, { assets: brand.assets, imageIds: imageLayoutsFor(brand), used: usage.templates, usedAssets: usage.assets, rejected: rejectedAssetKeys(run.extraction) });
        if (pf.change) {
          spec = pf.spec;
          renderMeta = { ...(renderMeta ?? {}), photoFallback: pf.change };
          const vbNow = ((await db.ad.findUnique({ where: { id: ad.id }, select: { visualBrief: true } }))?.visualBrief as Record<string, unknown> | null) ?? {};
          await db.ad.update({ where: { id: ad.id }, data: { visualBrief: { ...vbNow, ...spec.visual, spec } as unknown as Prisma.InputJsonValue } });
        }
      }
      let cur = spec;
      for (let fit = 0; m?.ok; fit++) {
        try {
          const { templates: usedAll, fields: usedFields, assets: usedAssets } = await getBriefUsage();
          // Typographic fallback / stories keep their layout (set-variety rotation could move them onto a photo layout).
          const usedTemplates = fallback === "type" || story || isEditedBrief(ad.visualBrief) ? [] : usedAll;
          const overrides = overridesOf(ad.visualBrief);
          const input = { spec: cur, brand, ratios, workDir, provider: ctx.provider, signal: ctx.signal, qcFeedback, usedTemplates, usedFields: isEditedBrief(ad.visualBrief) ? [] : usedFields, usedAssets: isEditedBrief(ad.visualBrief) ? [] : usedAssets, ...(overrides ? { overrides } : {}) };
          const withB = m.mod.renderStaticAdWith;
          const res = withB
            ? ctx.shared.withRenderBrowser
              ? await timedBrowser(ctx.shared.withRenderBrowser.bind(ctx.shared), (b) => withB(b, input), ctx.signal, lap)
              : await withB(await ctx.shared.renderBrowser(), input)
            : await m.mod.renderStaticAd(input);
          ctx.usage.push(...res.usage);
          files = res.files;
          const resPalette = (res as { palette?: Record<string, unknown> }).palette;
          if (resPalette && typeof resPalette === "object") staticPalette = resPalette;
          const tpl = (res as { template?: unknown }).template;
          if (typeof tpl === "string" && renderMeta) renderMeta = { ...renderMeta, template: tpl };
          const imageError = (res as { imageError?: unknown }).imageError;
          if (typeof imageError === "string" && renderMeta) renderMeta = { ...renderMeta, imageFallback: imageError.slice(0, 300) };
          // Record the background family so later ads in the run can spread across families.
          const reports = (res as { reports?: Array<{ field?: unknown; bodyShown?: unknown; assetKeys?: unknown }> }).reports ?? [];
          const field = reports.find((r) => typeof r.field === "string")?.field;
          if (typeof field === "string" && renderMeta) renderMeta = { ...renderMeta, field };
          // The photos this ad really shows, so the set's later ads pick others (runAssetsUsed).
          const shown = [...new Set(reports.flatMap((r) => (Array.isArray(r.assetKeys) ? r.assetKeys.filter((k): k is string => typeof k === "string") : [])))];
          if (renderMeta) renderMeta = { ...renderMeta, assetKeys: shown };
          if (renderMeta && reports.some((r) => typeof r.bodyShown === "boolean")) renderMeta = { ...renderMeta, bodyShown: reports.every((r) => r.bodyShown !== false) };
          break;
        } catch (e) {
          if (story && !ctx.signal.aborted) {
            // Story re-render did not fit: re-frame the already-approved ad instead.
            const framed = await framedStory(story, workDir);
            files = framed.files;
            renderMeta = framed.meta;
            break;
          }
          const code = (e as { code?: unknown }).code;
          if (code !== "text_overflow" || fit >= 2) throw e;
          cur = await shortenCopy(ctx, cur, e instanceof Error ? e.message : "text overflow");
          const vbNow = ((await db.ad.findUnique({ where: { id: ad.id }, select: { visualBrief: true } }))?.visualBrief as Record<string, unknown> | null) ?? {};
          await db.ad.update({
            where: { id: ad.id },
            data: { headline: cur.headline, body: cur.body ?? null, cta: cur.cta ?? null, visualBrief: { ...vbNow, ...cur.visual, spec: cur } as unknown as Prisma.InputJsonValue },
          });
        }
      }
    }
    if (files.length === 0) throw new Error("renderer returned no files");
    // Effective palette the static renderer used (reuse when returned to avoid re-running analyzeLogo).
    const palette = staticPalette ?? (await effectivePalette(brand).catch(() => null));
    const freshBrief = ((await db.ad.findUnique({ where: { id: ad.id }, select: { visualBrief: true } }))?.visualBrief as Record<string, unknown> | null) ?? {};

    const now = ctx.now();
    const expiresAt = new Date(now.getTime() + ctx.config.assetTtlDays * 86_400_000);
    const version = `v${ad.qcAttempts + 1}-${job.attempts}`;
    const tUpload = Date.now();
    // viral_branding: decide the "Made with Komendly" mark now, but upload UNMARKED files: the mark is applied only
    // after vision QC passes (qc.ts -> markDeliveredAssets), so QC never sees or judges it. Stories reuse a marked source.
    const brandPlan = ad.kind === "static" && bonusKind !== "story" ? await brandingFor(db, run, now) : { required: false, code: "" };
    const uploadTasks: Array<Promise<{ adId: string; ratio: string; storageKey: string; mime: string; width: number; height: number; bytes: number; expiresAt: Date }>> = files.map(async (f) => {
      const ext = f.mime === "video/mp4" ? "mp4" : f.mime === "image/jpeg" ? "jpg" : "png";
      const key = runKey(run.workspaceId, run.id, "ads", ad.id, `${f.ratio.replace(":", "x")}-${version}.${ext}`);
      const body: Buffer = await readFile(f.path);
      await storage.put(key, body, f.mime);
      return { adId: ad.id, ratio: f.ratio, storageKey: key, mime: f.mime, width: f.width, height: f.height, bytes: body.length, expiresAt };
    });
    if (posterPath) {
      // Posters are JPEG frame grabs or PNG agent stills: label them by their bytes (a JPEG sent as image/png makes
      // the vision QC call fail with "Bad Request" every time).
      uploadTasks.push((async () => {
        const body = await readFile(posterPath);
        const mime = imageMime(body);
        const key = runKey(run.workspaceId, run.id, "ads", ad.id, `poster-${version}.${mime === "image/jpeg" ? "jpg" : "png"}`);
        await storage.put(key, body, mime);
        return { adId: ad.id, ratio: "poster", storageKey: key, mime, width: 0, height: 0, bytes: body.length, expiresAt };
      })());
    }
    const rows = await Promise.all(uploadTasks);
    lap("uploadMs", tUpload);
    phases.totalMs = Date.now() - started;
    if (renderMeta) renderMeta = { ...renderMeta, phases };
    log("info", "render phases", { id: job.id, adId: ad.id, runId: run.id, kind: ad.kind, ...phases });
    const cost = ctx.usage.reduce((a, u) => a + u.costMicros, 0);
    const paid = await isPaidRun(db, run);
    // Re-check before touching the ad: another render may have taken over while this one ran.
    const late = await supersededReason(db, job, ctx.config.workerId);
    if (late) {
      await storage.deleteRunObjects(rows.map((r) => r.storageKey));
      return { skipped: late, files: 0 };
    }
    // Previous attempt's assets are superseded: delete their objects and rows.
    const old = await db.adAsset.findMany({ where: { adId: ad.id }, select: { storageKey: true } });
    const stale = old.map((o) => o.storageKey).filter((k) => !rows.some((r) => r.storageKey === k));
    const committed = await db.$transaction(async (tx) => {
      // Serialise commits per ad and fence on the lock, so only one render can land.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"render:" + ad.id}))`;
      if (await supersededReason(tx, job, ctx.config.workerId)) return false;
      await tx.adAsset.deleteMany({ where: { adId: ad.id } });
      await tx.adAsset.createMany({ data: rows });
      await tx.ad.update({
        where: { id: ad.id },
        data: {
          // Bonus stories reuse copy + design that already passed QC: technical output only, no second review.
          status: bonusKind === "story" ? "ready" : "qc",
          visualBrief: { ...freshBrief, ...(palette ? { palette } : {}), ...(renderMeta ? { render: renderMeta } : {}), branding: { required: brandPlan.required, applied: false, code: brandPlan.code || null } } as unknown as Prisma.InputJsonValue,
          costMicros: { increment: BigInt(Math.round(cost)) }, durationMs: Date.now() - started },
      });
      if (bonusKind === "story") return true;
      await enqueue(tx, {
        type: "qc",
        runId: run.id,
        adId: ad.id,
        workspaceId: run.workspaceId,
        priority: locked ? BONUS_PRIORITY : priorityFor(run.isTrial, 30),
        ...(paid && !locked ? { maxAttempts: PAID_QC_MAX_ATTEMPTS } : {}),
        payload: { durations: files.map((f) => ({ ratio: f.ratio, durationSec: f.durationSec ?? null })) },
      });
      return true;
    });
    if (!committed) {
      await storage.deleteRunObjects(rows.map((r) => r.storageKey));
      return { skipped: "superseded at commit", files: 0 };
    }
    // Only now that this render landed are the previous attempt's objects safe to delete.
    if (stale.length) await storage.deleteRunObjects(stale);
    if (bonusKind === "story") await onBonusTerminal(db, storage, ad.id, now, ctx.config.assetTtlDays);
    return { files: rows.length };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

interface StorySource { png: Buffer; template: string | null; frameOnly: boolean }

/** True for a storage "object not found" error (the row outlived its file, e.g. after an asset sweep). */
export function isMissingObject(e: unknown): boolean {
  const o = e as { name?: unknown; Code?: unknown; $metadata?: { httpStatusCode?: unknown } } | null;
  return o?.name === "NoSuchKey" || o?.name === "NotFound" || o?.Code === "NoSuchKey" || o?.$metadata?.httpStatusCode === 404;
}

/**
 * What a bonus story can do about its source ad right now (pure): "use" its image, "wait" (source still rendering/in QC,
 * or ready but its files are gone / being restored), or "gone" (source deleted or failed for good: no story possible).
 */
export function storySourceState(src: { status: string; assets: Array<{ mime: string; ratio: string }> } | null): "use" | "wait" | "gone" {
  if (!src || src.status === "failed" || src.status === "failed_qc") return "gone";
  if (src.status !== "ready") return "wait";
  return src.assets.some((a) => a.mime.startsWith("image/") && a.ratio !== "poster" && a.ratio !== "preview") ? "use" : "wait";
}

/** Source of a bonus story: the approved ad's image, and its template when it can be re-rendered natively at 9:16. */
async function storySource(ctx: JobContext, visualBrief: unknown): Promise<StorySource> {
  const srcId = (visualBrief as { bonusOf?: unknown } | null)?.bonusOf;
  if (typeof srcId !== "string") throw new PermanentJobError("bonus story without bonusOf");
  const src = await ctx.db.ad.findUnique({ where: { id: srcId }, include: { assets: true } });
  const state = storySourceState(src);
  if (state === "gone") throw new PermanentJobError(`bonus story source ${src ? `ended ${src.status}` : "was deleted"}`);
  if (state === "wait" || !src) throw new SnoozeJobError(`bonus story source ${srcId} has no image yet (${src?.status ?? "?"})`, STORY_SOURCE_WAIT);
  const img = src.assets.find((a) => a.mime === "image/png" && a.ratio !== "poster" && a.ratio !== "preview") ?? src.assets.find((a) => a.mime.startsWith("image/") && a.ratio !== "poster" && a.ratio !== "preview");
  if (!img) throw new SnoozeJobError(`bonus story source ${srcId} has no image yet`, STORY_SOURCE_WAIT);
  const vb = (src.visualBrief as { render?: { path?: unknown; template?: unknown }; spec?: { visual?: { generateImagery?: unknown } } } | null) ?? {};
  const template = typeof vb.render?.template === "string" ? vb.render.template : null;
  // Composed (AI image) or generated-imagery ads are re-framed from the same image: no new image generation.
  const frameOnly = vb.render?.path !== "template" || !template || vb.spec?.visual?.generateImagery === true;
  const png = await ctx.storage.get(img.storageKey).catch((e: unknown) => {
    // Row without its object (swept, restore pending): wait for the source's re-render, like a missing row.
    if (isMissingObject(e)) throw new SnoozeJobError(`bonus story source ${srcId} file is missing`, STORY_SOURCE_WAIT);
    throw e;
  });
  return { png, template, frameOnly };
}

async function framedStory(story: StorySource, workDir: string): Promise<{ files: Array<{ ratio: Ratio; path: string; mime: string; width: number; height: number; bytes: number }>; meta: Record<string, unknown> }> {
  const { writeFile } = await import("node:fs/promises");
  const png = await storyFrame(story.png);
  const p = path.join(workDir, "story-9x16.png");
  await writeFile(p, png);
  return { files: [{ ratio: "9:16", path: p, mime: "image/png", width: 1080, height: 1920, bytes: png.length }], meta: { path: "story_frame", bodyShown: true } };
}
