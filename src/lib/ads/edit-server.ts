// Server side of ad editing: who may edit which ad, the one-edit-at-a-time rule, and the queue write.
// The engine job `edit_static` does the work; everything on the AdJob row goes through edit-contract.ts builders.
import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "./abuse";
import { buildEditJobPayload, buildStylePreviewPayload, EDIT_ERROR_TEXT, EDIT_JOB_TYPE, EditJobResultSchema, editModeOf, STYLE_PREVIEW_INFLIGHT_WINDOW_MS, STYLE_PREVIEW_JOB_PRIORITY, STYLE_PREVIEW_JOB_TYPE, StylePreviewResultSchema, type AdEditPatch, type EditMode } from "./edit-contract";
import { canEditAds } from "./edit-access";
import { currentSpecFields, versionQuery, type EditAdSnapshot, type EditJobStatusView, type StylePreviewsView } from "./edit-view";
import { presignGet } from "./storage";
import { PREVIEW_RATIO } from "./bonus-access";
import { AdsHttpError, requireUser, requireWorkspaceMember } from "./workspace";

/** Edits per workspace per hour (an edit is a free re-render, so this only stops a runaway client or script). */
export const EDIT_RATE = { limit: 30, windowSeconds: 3600 } as const;
/** Photo uploads per workspace per hour. */
export const EDIT_UPLOAD_RATE = { limit: 40, windowSeconds: 3600 } as const;
/** Above paid renders (100 + 50) and restores (120): the customer is watching a spinner. */
export const EDIT_JOB_PRIORITY = 150;
/** A job older than this no longer blocks the next edit (a lost worker must not lock an ad for good). */
export const EDIT_INFLIGHT_WINDOW_MS = 10 * 60 * 1000;

export const EDIT_LOCKED_MESSAGE = "Editing ads comes with a paid plan or the one-time editor pass.";

/** cuid-shaped id (letters + digits only, so it is safe inside a storage key). */
export function newEditId(): string {
  return `c${Date.now().toString(36)}${randomBytes(9).toString("hex")}`;
}

export interface EditableAdRow {
  id: string;
  runId: string;
  workspaceId: string;
  kind: string;
  status: string;
  headline: string;
  body: string | null;
  cta: string | null;
  visualBrief: unknown;
}

/** Signed-in member of the ad's workspace (unknown and foreign ads are both 404, so ids can't be probed). */
export async function requireAdMember(adId: string) {
  const user = await requireUser();
  const found = await prisma.ad.findUnique({ where: { id: adId }, select: { workspaceId: true } });
  if (!found) throw new AdsHttpError(404, "not_found", "Not found.");
  const access = await requireWorkspaceMember({ workspaceId: found.workspaceId });
  const ad = (await prisma.ad.findUnique({
    where: { id: adId },
    select: { id: true, runId: true, workspaceId: true, kind: true, status: true, headline: true, body: true, cta: true, visualBrief: true },
  })) as EditableAdRow | null;
  if (!ad) throw new AdsHttpError(404, "not_found", "Not found.");
  return { user, workspace: access.workspace, ad };
}

/** Only a ready still ad made from a template can be edited; other ads say why, in plain words. */
export function assertLiveEditable(ad: Pick<EditableAdRow, "kind" | "status" | "visualBrief">): void {
  const mode: EditMode = editModeOf(ad);
  if (mode === "none") throw new AdsHttpError(409, "not_editable", "Only still ads can be edited here.");
  if (mode === "redo") throw new AdsHttpError(409, "not_editable", EDIT_ERROR_TEXT.not_editable, { editMode: "redo" });
  if (ad.status !== "ready") throw new AdsHttpError(409, "not_ready", "This ad isn't ready yet. Try again when it has finished.");
}

export async function assertEntitled(workspaceId: string): Promise<"subscription" | "pass" | "unlimited" | "none"> {
  const access = await canEditAds(workspaceId);
  if (!access.allowed) throw new AdsHttpError(402, "edit_locked", EDIT_LOCKED_MESSAGE, { reason: access.reason, upgradeUrl: "/ads/pricing" });
  return access.reason;
}

/**
 * A key the customer may point an edit at: their own upload (`ws/<id>/uploads/...`, written by the edit-image route) or their
 * own brand files (`ws/<id>/brand/<profile>/assets/...`, the photos the panel lists). Never another workspace's, and never
 * `runs/`: those are rendered ads and the homepage screenshot, which expire after 7 days. Strict characters and no "." segments,
 * so a key can't walk out of its folder.
 */
export function isOwnImageKey(workspaceId: string, key: string): boolean {
  const prefix = `ws/${workspaceId}/`;
  if (!key.startsWith(prefix)) return false;
  const rest = key.slice(prefix.length);
  if (!/^(uploads|brand)\/[A-Za-z0-9_\-./]+$/.test(rest)) return false;
  return !rest.split("/").some((seg) => seg === "" || seg === "." || seg === "..");
}

type Db = Pick<Prisma.TransactionClient, "adJob">;

/** The newest edit job of this ad that is still being worked on (queued, running, or waiting for an engine retry). */
export async function findPendingEditJob(db: Db, adId: string, now = Date.now()): Promise<{ id: string; payload: unknown } | null> {
  const jobs = await db.adJob.findMany({
    where: { adId, type: EDIT_JOB_TYPE, status: { in: ["queued", "running", "failed"] }, createdAt: { gte: new Date(now - EDIT_INFLIGHT_WINDOW_MS) } },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { id: true, payload: true, status: true, attempts: true, maxAttempts: true, result: true },
  });
  const live = jobs.find((j) => {
    if (j.status !== "failed") return true;
    if (EditJobResultSchema.safeParse(j.result).success) return false; // it finished (with a plain error): not in flight
    return j.attempts < j.maxAttempts; // failed but the engine will retry it
  });
  return live ? { id: live.id, payload: live.payload } : null;
}

export function editIdOfPayload(payload: unknown): string | null {
  const id = (payload as { editId?: unknown } | null)?.editId;
  return typeof id === "string" ? id : null;
}

/**
 * Queue one edit (or undo) for an ad. One in flight per ad: checked and inserted under an advisory lock so two quick
 * clicks can't both pass. 429 past the hourly cap, 409 `edit_in_progress` while another one runs.
 */
export async function enqueueEdit(input: {
  ad: Pick<EditableAdRow, "id" | "runId" | "workspaceId">;
  userId: string;
  body: { patch: AdEditPatch; baseEditId?: string | null } | { undo: true };
}): Promise<{ jobId: string; editId: string }> {
  const { ad, userId } = input;
  const editId = newEditId();
  const payload = "undo" in input.body
    ? buildEditJobPayload({ adId: ad.id, editId, requestedBy: userId, undo: true })
    : buildEditJobPayload({ adId: ad.id, editId, requestedBy: userId, patch: input.body.patch, baseEditId: input.body.baseEditId ?? null });
  if (!(await rateLimit(`ad_edit:${ad.workspaceId}`, EDIT_RATE.limit, EDIT_RATE.windowSeconds))) {
    throw new AdsHttpError(429, "rate_limited", "That's a lot of changes in a short time. Try again in a little while.");
  }
  const job = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"edit:" + ad.id}))`;
    const pending = await findPendingEditJob(tx, ad.id);
    if (pending) {
      // jobId lets the panel pick up the running edit instead of just failing.
      throw new AdsHttpError(409, "edit_in_progress", "We're still updating this ad. Wait for it to finish, then make your next change.", { jobId: pending.id });
    }
    return tx.adJob.create({
      data: { type: EDIT_JOB_TYPE, runId: ad.runId, adId: ad.id, workspaceId: ad.workspaceId, payload: payload as unknown as Prisma.InputJsonValue, priority: EDIT_JOB_PRIORITY, maxAttempts: 2 },
      select: { id: true },
    });
  });
  return { jobId: job.id, editId };
}

/** The ad as the customer sees it now: text and the newest files (version-stamped so no cached pre-edit picture is reused). */
export function adSnapshot(ad: { headline: string; body: string | null; cta: string | null; visualBrief: unknown; assets: Array<{ id: string; ratio: string; mime: string; width: number; height: number }> }): EditAdSnapshot {
  const v = versionQuery(ad.visualBrief);
  const { headline, body, cta } = currentSpecFields(ad);
  return {
    headline,
    body,
    cta,
    assets: ad.assets
      .filter((a) => a.ratio !== PREVIEW_RATIO)
      .slice()
      .sort((a, b) => a.ratio.localeCompare(b.ratio))
      .map((a) => ({ id: a.id, ratio: a.ratio, mime: a.mime, width: a.width, height: a.height, previewUrl: `/api/ads/assets/${a.id}/preview${v}`, downloadUrl: `/api/ads/assets/${a.id}/download` })),
  };
}

type JobRow = { status: string; attempts: number; maxAttempts: number; result: unknown };

/**
 * Where the job stands, in the panel's words. A written result wins over the queue status (the engine may record a plain
 * failure on a finished or a failed row); a failed row that will be retried still reads as running.
 */
export function mapEditJob(job: JobRow): Pick<EditJobStatusView, "state" | "result" | "error"> {
  const parsed = EditJobResultSchema.safeParse(job.result);
  if (parsed.success) {
    const r = parsed.data;
    return r.ok ? { state: "done", result: r } : { state: "failed", result: r, error: EDIT_ERROR_TEXT[r.code] };
  }
  if (job.status === "succeeded") return { state: "done" };
  if (job.status === "queued") return { state: "queued" };
  if (job.status === "running") return { state: "running" };
  if (job.status === "failed" && job.attempts < job.maxAttempts) return { state: "running" }; // waiting for an engine retry
  return { state: "failed", error: EDIT_ERROR_TEXT.render_failed };
}

// ---------------------------------------------------------------------------------------------------------------------
// Style previews (engine job `style_previews`): thumbnails of the ad in other layouts for the Look tab.

/** Preview jobs per workspace per hour (each one is ~15 free renders on our engine, so this only stops a runaway client). */
export const STYLE_PREVIEW_RATE = { limit: 24, windowSeconds: 3600 } as const;
/** How long the pictures' signed links last (the panel re-asks while it is open). */
const STYLE_PREVIEW_URL_SECONDS = 900;

/** The ad's edit version (the engine bumps it on every edit and undo); previews are only shown for the version they were made from. */
export function editVersionOf(visualBrief: unknown): number {
  const v = (visualBrief as { editVersion?: unknown } | null)?.editVersion;
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
}

type PreviewDb = Pick<Prisma.TransactionClient, "adJob">;

/** The newest preview jobs of this ad (newest first), judged only by what the picker needs: version-matched pictures, or one still being made. */
async function previewState(db: PreviewDb, ad: { id: string; visualBrief: unknown }, now = Date.now()): Promise<{ view: StylePreviewsView; keys: Array<{ layout: string; key: string }> }> {
  const version = editVersionOf(ad.visualBrief);
  const jobs = await db.adJob.findMany({
    where: { adId: ad.id, type: STYLE_PREVIEW_JOB_TYPE },
    orderBy: { createdAt: "desc" },
    take: 6,
    select: { id: true, status: true, attempts: true, maxAttempts: true, result: true, createdAt: true },
  });
  for (const j of jobs) {
    const parsed = StylePreviewResultSchema.safeParse(j.result);
    if (parsed.success && parsed.data.ok && parsed.data.version === version) {
      return { view: { state: "ready", ratio: parsed.data.ratio, tiles: [] }, keys: parsed.data.layouts.map((l) => ({ layout: l.id, key: l.key })) };
    }
  }
  const recent = (j: { createdAt: Date }) => now - j.createdAt.getTime() < STYLE_PREVIEW_INFLIGHT_WINDOW_MS;
  const inFlight = jobs.find((j) => recent(j) && (j.status === "queued" || j.status === "running" || (j.status === "failed" && !StylePreviewResultSchema.safeParse(j.result).success && j.attempts < j.maxAttempts)));
  if (inFlight) return { view: { state: "pending", tiles: [] }, keys: [] };
  // The newest attempt ended badly a moment ago: don't hammer the engine, the picker keeps its plain names.
  const newest = jobs[0];
  const newestParsed = newest ? StylePreviewResultSchema.safeParse(newest.result) : null;
  if (newest && recent(newest) && (newest.status === "failed" || (newestParsed?.success && !newestParsed.data.ok))) return { view: { state: "failed", tiles: [] }, keys: [] };
  return { view: { state: "none", tiles: [] }, keys: [] };
}

async function withUrls(state: Awaited<ReturnType<typeof previewState>>): Promise<StylePreviewsView> {
  if (state.view.state !== "ready") return state.view;
  const tiles = await Promise.all(state.keys.map(async (k) => ({ layout: k.layout, url: await presignGet(k.key, { seconds: STYLE_PREVIEW_URL_SECONDS }) })));
  return { ...state.view, tiles };
}

/** Where the previews stand for this ad as it is now. Never queues anything. */
export async function stylePreviewsView(ad: { id: string; visualBrief: unknown }): Promise<StylePreviewsView> {
  return withUrls(await previewState(prisma, ad));
}

/**
 * The previews for this ad as it is now: ready ones come straight back; otherwise one job is queued (one in flight per ad,
 * checked and inserted under an advisory lock, so two quick calls can't both queue) and `pending` comes back. Call again to follow it.
 */
export async function ensureStylePreviews(input: { ad: Pick<EditableAdRow, "id" | "runId" | "workspaceId" | "visualBrief">; userId: string }): Promise<StylePreviewsView> {
  const { ad, userId } = input;
  const first = await previewState(prisma, ad);
  if (first.view.state !== "none") return withUrls(first);
  if (!(await rateLimit(`ad_style_previews:${ad.workspaceId}`, STYLE_PREVIEW_RATE.limit, STYLE_PREVIEW_RATE.windowSeconds))) {
    throw new AdsHttpError(429, "rate_limited", "That's a lot of previews in a short time. Try again in a little while.");
  }
  const payload = buildStylePreviewPayload({ adId: ad.id, previewId: newEditId(), requestedBy: userId });
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"style_previews:" + ad.id}))`;
    const again = await previewState(tx, ad);
    if (again.view.state !== "none") return;
    await tx.adJob.create({
      data: { type: STYLE_PREVIEW_JOB_TYPE, runId: ad.runId, adId: ad.id, workspaceId: ad.workspaceId, payload: payload as unknown as Prisma.InputJsonValue, priority: STYLE_PREVIEW_JOB_PRIORITY, maxAttempts: 2 },
    });
  });
  return withUrls(await previewState(prisma, ad));
}
