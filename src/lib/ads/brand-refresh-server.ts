// Server side of "Update from my website": where a refresh stands, the one-at-a-time rule, the queue write, and the honest
// "last read" date. The engine job `brand_refresh` does the work (contract: brand-refresh-contract.ts). It is NOT an ad run:
// no AdRun, no credits, nothing about any ad.
import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "./abuse";
import {
  BRAND_REFRESH_INFLIGHT_WINDOW_MS,
  BRAND_REFRESH_JOB_PRIORITY,
  BRAND_REFRESH_JOB_TYPE,
  BRAND_REFRESH_MAX_ATTEMPTS,
  BRAND_REFRESH_RATE,
  BrandRefreshPayloadSchema,
  BrandRefreshResultSchema,
  buildBrandRefreshPayload,
  refreshErrorText,
  type BrandRefreshView,
} from "./brand-refresh-contract";
import { AdsHttpError } from "./workspace";

type RefreshDb = Pick<Prisma.TransactionClient, "adJob">;
interface JobRow {
  status: string;
  attempts: number;
  maxAttempts: number;
  result: unknown;
  payload: unknown;
  createdAt: Date;
  finishedAt: Date | null;
}

/** The newest refresh jobs of this website (newest first). Only the brand's own workspace is ever looked at. */
async function latestJobs(db: RefreshDb, workspaceId: string, brandId: string): Promise<JobRow[]> {
  return db.adJob.findMany({
    where: { type: BRAND_REFRESH_JOB_TYPE, workspaceId, payload: { path: ["brandId"], equals: brandId } },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { status: true, attempts: true, maxAttempts: true, result: true, payload: true, createdAt: true, finishedAt: true },
  });
}

const refreshIdOf = (j: JobRow): string => {
  const p = BrandRefreshPayloadSchema.safeParse(j.payload);
  return p.success ? p.data.refreshId : "unknown";
};

/** Waiting, running, or failed and waiting for the engine's retry. */
const isLive = (j: JobRow): boolean => j.status === "queued" || j.status === "running" || (j.status === "failed" && !BrandRefreshResultSchema.safeParse(j.result).success && j.attempts < j.maxAttempts);

/** Where a refresh stands, judged only from the newest job (pure: `lastReadAt` is added by the caller). */
export function refreshStateOf(jobs: JobRow[], now = Date.now()): Omit<BrandRefreshView, "lastReadAt"> {
  const recent = (j: JobRow) => now - j.createdAt.getTime() < BRAND_REFRESH_INFLIGHT_WINDOW_MS;
  const live = jobs.find((j) => recent(j) && isLive(j));
  if (live) return { state: "pending", at: live.createdAt.toISOString() };
  const newest = jobs[0];
  if (!newest) return { state: "none" };
  const parsed = BrandRefreshResultSchema.safeParse(newest.result);
  const at = (newest.finishedAt ?? newest.createdAt).toISOString();
  if (parsed.success) return { state: parsed.data.ok ? "done" : "failed", at, result: parsed.data };
  // Ended without a written result (the engine gave up, or a worker was lost): say so plainly, nothing was changed.
  return { state: "failed", at, result: { ok: false, refreshId: refreshIdOf(newest), code: "failed", message: refreshErrorText("failed") } };
}

/**
 * When the saved info was last read from the website, per brand (ISO). Honest sources only: the newest successful `extract` job of a
 * non-gift run for that brand (a first read, a "start over" read), or the newest `brand_refresh` job that read the site (ok:true).
 * A brand with neither has no entry: nothing is shown rather than a made-up date.
 */
export async function lastReadByBrand(workspaceId: string, brandIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (brandIds.length === 0) return out;
  // A nice-to-have on a page that must still open: if this lookup fails, the date is simply not shown.
  const rows = await prisma.$queryRaw<Array<{ id: string; at: Date | string | null }>>`
    SELECT r."brandProfileId" AS id, MAX(j."finishedAt") AS at
    FROM "AdJob" j JOIN "AdRun" r ON r.id = j."runId"
    WHERE j.type = 'extract' AND j.status = 'succeeded' AND j."finishedAt" IS NOT NULL AND (j.result->>'skipped') IS NULL
      AND r."workspaceId" = ${workspaceId} AND r."brandProfileId" = ANY(${brandIds}::text[]) AND r.kind <> 'gift'
    GROUP BY r."brandProfileId"
    UNION ALL
    SELECT j.payload->>'brandId' AS id, MAX(j."finishedAt") AS at
    FROM "AdJob" j
    WHERE j.type = ${BRAND_REFRESH_JOB_TYPE} AND j.status = 'succeeded' AND j."finishedAt" IS NOT NULL AND j.result->>'ok' = 'true'
      AND j."workspaceId" = ${workspaceId} AND j.payload->>'brandId' = ANY(${brandIds}::text[])
    GROUP BY j.payload->>'brandId'`.catch((e: unknown) => {
    console.error("[ads] last-read lookup failed", e);
    return [];
  });
  for (const r of rows) {
    if (!r.id || !r.at) continue;
    const iso = new Date(r.at).toISOString();
    const prev = out.get(r.id);
    if (!prev || iso > prev) out.set(r.id, iso);
  }
  return out;
}

/** The latest refresh state for one brand of this workspace. Never queues anything. */
export async function brandRefreshView(brand: { id: string; workspaceId: string }): Promise<BrandRefreshView> {
  const [jobs, read] = await Promise.all([latestJobs(prisma, brand.workspaceId, brand.id), lastReadByBrand(brand.workspaceId, [brand.id])]);
  return { ...refreshStateOf(jobs), lastReadAt: read.get(brand.id) ?? null };
}

/**
 * Ask for a refresh: one job per website at a time (checked and inserted under an advisory lock, so two quick taps can't both queue);
 * if one is already being read, that one is followed instead and nothing new is counted. 3 asks per website and 10 per workspace a day.
 */
export async function ensureBrandRefresh(input: { brand: { id: string; workspaceId: string }; userId: string }): Promise<BrandRefreshView> {
  const { brand, userId } = input;
  const first = await brandRefreshView(brand);
  if (first.state === "pending") return first;
  if (!(await rateLimit(`brand_refresh:${brand.id}`, BRAND_REFRESH_RATE.perBrand.limit, BRAND_REFRESH_RATE.perBrand.windowSeconds))) {
    throw new AdsHttpError(429, "rate_limited", "You've updated this website a few times today already. Try again tomorrow.");
  }
  if (!(await rateLimit(`brand_refresh_ws:${brand.workspaceId}`, BRAND_REFRESH_RATE.perWorkspace.limit, BRAND_REFRESH_RATE.perWorkspace.windowSeconds))) {
    throw new AdsHttpError(429, "rate_limited", "You've updated a lot of websites today. Try again tomorrow.");
  }
  const payload = buildBrandRefreshPayload({ brandId: brand.id, refreshId: `r${Date.now().toString(36)}${randomBytes(6).toString("hex")}`, requestedBy: userId });
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"brand_refresh:" + brand.id}))`;
    const again = refreshStateOf(await latestJobs(tx, brand.workspaceId, brand.id));
    if (again.state === "pending") return;
    await tx.adJob.create({
      data: { type: BRAND_REFRESH_JOB_TYPE, workspaceId: brand.workspaceId, payload: payload as unknown as Prisma.InputJsonValue, priority: BRAND_REFRESH_JOB_PRIORITY, maxAttempts: BRAND_REFRESH_MAX_ATTEMPTS },
    });
  });
  return brandRefreshView(brand);
}
