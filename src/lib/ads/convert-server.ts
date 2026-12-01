// Server side of "Make this ad editable": the feature flag, who/what may be converted, the one-at-a-time rule, the daily
// limit and the queue write. The engine job `convert_flat` does the work; everything on the AdJob row goes through convert-contract.ts.
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  CONVERT_DAILY_LIMIT_PER_WORKSPACE,
  CONVERT_PASS_LIMIT,
  CONVERT_PASS_PERIOD_DAYS,
  CONVERT_ERROR_TEXT,
  CONVERT_INFLIGHT_WINDOW_MS,
  CONVERT_JOB_PRIORITY,
  CONVERT_JOB_TYPE,
  ConvertJobResultSchema,
  MAKE_EDITABLE_FLAG,
  buildConvertJobPayload,
  isFlatAd,
  mapConvertJob,
  type ConvertJobStatusView,
} from "./convert-contract";
import { newEditId, type EditableAdRow } from "./edit-server";
import { AdsHttpError } from "./workspace";

const DAY_MS = 24 * 3_600_000;

/** AdsFeatureFlag `make_editable`, default OFF (no row = off). Read per call, never at module load. */
export async function makeEditableEnabled(): Promise<boolean> {
  const row = await prisma.adsFeatureFlag.findUnique({ where: { key: MAKE_EDITABLE_FLAG }, select: { enabled: true } }).catch(() => null);
  return row?.enabled === true;
}

/** While the flag is off the feature does not exist: the same answer as an unknown route. */
export async function assertMakeEditableOn(): Promise<void> {
  if (!(await makeEditableEnabled())) throw new AdsHttpError(404, "not_available", "This isn't available yet.");
}

/** Only a ready, AI-drawn flat still ad can be converted; anything else says why, in plain words. */
export function assertConvertible(ad: Pick<EditableAdRow, "kind" | "status" | "visualBrief">): void {
  if (ad.kind !== "static") throw new AdsHttpError(409, "not_flat", "Only still ads can be made editable.");
  if (ad.status !== "ready") throw new AdsHttpError(409, "not_ready", CONVERT_ERROR_TEXT.not_ready);
  if (!isFlatAd(ad)) throw new AdsHttpError(409, "not_flat", CONVERT_ERROR_TEXT.not_flat);
}

type Db = Pick<Prisma.TransactionClient, "adJob">;

/** The newest conversion of this ad that is still being worked on (queued, running, or waiting for an engine retry). */
export async function findPendingConvertJob(db: Db, adId: string, now = Date.now()): Promise<{ id: string; payload: unknown } | null> {
  const jobs = await db.adJob.findMany({
    where: { adId, type: CONVERT_JOB_TYPE, status: { in: ["queued", "running", "failed"] }, createdAt: { gte: new Date(now - CONVERT_INFLIGHT_WINDOW_MS) } },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { id: true, payload: true, status: true, attempts: true, maxAttempts: true, result: true },
  });
  const live = jobs.find((j) => {
    if (j.status !== "failed") return true;
    if (ConvertJobResultSchema.safeParse(j.result).success) return false; // it finished (with a plain error): not in flight
    return j.attempts < j.maxAttempts; // failed but the engine will retry it
  });
  return live ? { id: live.id, payload: live.payload } : null;
}

/** Conversions this workspace started in the last 24 h (each one costs us an image edit). */
export async function convertsToday(db: Db, workspaceId: string, now = Date.now()): Promise<number> {
  return db.adJob.count({ where: { type: CONVERT_JOB_TYPE, workspaceId, createdAt: { gte: new Date(now - DAY_MS) } } });
}

/** Conversions this workspace started since `sinceMs` (each one costs us an image edit). */
export async function convertsSince(db: Db, workspaceId: string, sinceMs: number): Promise<number> {
  return db.adJob.count({ where: { type: CONVERT_JOB_TYPE, workspaceId, createdAt: { gte: new Date(sinceMs) } } });
}

/**
 * Queue one conversion. One in flight per ad and the daily limit are checked and the row inserted under an advisory lock, so two
 * quick taps can't both pass: 409 `busy` (with the running jobId) or 429 `daily_limit`. No credits are charged.
 */
export async function enqueueConvert(input: { ad: Pick<EditableAdRow, "id" | "runId" | "workspaceId">; userId: string; /** Why this workspace may edit (canEditAds). "pass" = editor pass only, no plan: also capped over the pass period. */ access?: "subscription" | "pass" | "unlimited" | "none" }): Promise<{ jobId: string; convertId: string }> {
  const { ad, userId } = input;
  const convertId = newEditId();
  const payload = buildConvertJobPayload({ adId: ad.id, convertId, requestedBy: userId });
  const job = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"convert:" + ad.id}))`;
    const pending = await findPendingConvertJob(tx, ad.id);
    if (pending) throw new AdsHttpError(409, "busy", CONVERT_ERROR_TEXT.busy, { jobId: pending.id });
    if ((await convertsToday(tx, ad.workspaceId)) >= CONVERT_DAILY_LIMIT_PER_WORKSPACE) throw new AdsHttpError(429, "daily_limit", CONVERT_ERROR_TEXT.daily_limit);
    if (input.access === "pass" && (await convertsSince(tx, ad.workspaceId, Date.now() - CONVERT_PASS_PERIOD_DAYS * DAY_MS)) >= CONVERT_PASS_LIMIT) throw new AdsHttpError(429, "pass_limit", CONVERT_ERROR_TEXT.pass_limit);
    return tx.adJob.create({
      data: { type: CONVERT_JOB_TYPE, runId: ad.runId, adId: ad.id, workspaceId: ad.workspaceId, payload: payload as unknown as Prisma.InputJsonValue, priority: CONVERT_JOB_PRIORITY, maxAttempts: 2 },
      select: { id: true },
    });
  });
  return { jobId: job.id, convertId };
}

export type ConvertStatusRow = { status: string; attempts: number; maxAttempts: number; result: unknown };
export function convertStatusView(job: ConvertStatusRow): ConvertJobStatusView {
  return mapConvertJob(job);
}
