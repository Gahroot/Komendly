// Prisma side of the failed-drop retry (web only). Pure rules: ./weekly-drop. The engine makes the retry run
// (engine/src/jobs/weekly.ts retryWeeklyRun) from the request row written here; web and engine share only these rows.
import { prisma } from "@/lib/prisma";
import { autopilotSettings } from "./autopilot";
import { isoWeekKey, WEEKLY_KIND, WEEKLY_STARTED, weeklyEmailStage, type WeeklyEmailStage, weeklyAttempts, weeklyFailState, weeklyRetryCheck, type WeeklyAttempt, type WeeklyFailState, type WeeklyRetryCheck, type WeeklyRunState } from "./weekly-drop";

type Db = Pick<typeof prisma, "adsEvent" | "adRun" | "ad">;

async function weekState(db: Db, workspaceId: string, week: string): Promise<{ attempts: WeeklyAttempt[]; runs: Record<string, WeeklyRunState> }> {
  const rows = await db.adsEvent.findMany({ where: { name: WEEKLY_STARTED, workspaceId, props: { path: ["week"], equals: week } }, select: { props: true } });
  const attempts = weeklyAttempts(rows, week);
  const ids = attempts.flatMap((a) => (a.runId ? [a.runId] : []));
  if (!ids.length) return { attempts, runs: {} };
  const [runs, ready] = await Promise.all([
    db.adRun.findMany({ where: { id: { in: ids }, workspaceId }, select: { id: true, status: true } }),
    db.ad.groupBy({ by: ["runId"], where: { runId: { in: ids }, status: "ready" }, _count: { _all: true } }),
  ]);
  return { attempts, runs: Object.fromEntries(runs.map((r) => [r.id, { status: r.status, ready: ready.find((x) => x.runId === r.id)?._count._all ?? 0 }])) };
}

export interface WeeklyFailView { state: WeeklyFailState; thisWeek: boolean }

/** Failed-drop state for the week of this weekly run (null = it has ads, or is still being made the first time). */
export async function loadWeeklyFail(workspaceId: string, runId: string, now = new Date()): Promise<WeeklyFailView | null> {
  const ev = await prisma.adsEvent.findFirst({ where: { name: WEEKLY_STARTED, runId }, select: { props: true } });
  const week = (ev?.props as Record<string, unknown> | null)?.week;
  if (typeof week !== "string") return null;
  const { attempts, runs } = await weekState(prisma, workspaceId, week);
  const state = weeklyFailState(attempts, runs);
  if (!state) return null;
  const tz = autopilotSettings(await prisma.adsAutopilot.findUnique({ where: { workspaceId } })).timezone;
  return { state, thisWeek: isoWeekKey(now, tz) === week };
}

/** Owner's "Try again" for this week's failed drop: once a week, recorded under the same lock the engine uses. */
export async function requestWeeklyRetry(workspaceId: string, userId: string, now = new Date()): Promise<WeeklyRetryCheck> {
  const tz = autopilotSettings(await prisma.adsAutopilot.findUnique({ where: { workspaceId } })).timezone;
  const week = isoWeekKey(now, tz);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`weekly:${workspaceId}:${week}`}))`;
    const { attempts, runs } = await weekState(tx, workspaceId, week);
    const check = weeklyRetryCheck(attempts, runs, "owner");
    if (check.ok) await tx.adsEvent.create({ data: { name: WEEKLY_STARTED, workspaceId, userId, props: { week, trigger: "owner", requested: true } } });
    return check;
  });
}

/**
 * Which Monday message fits this weekly run: first drop, "download one and post it", or the swap. Same rule the engine uses
 * for the email (weeklyEmailStage): the swap only after the drop before this one had a download (export_downloaded on that run).
 */
export async function weeklyStageFor(workspaceId: string, runId: string): Promise<WeeklyEmailStage> {
  const run = await prisma.adRun.findFirst({ where: { id: runId, workspaceId }, select: { createdAt: true } });
  if (!run) return "download";
  const prior = await prisma.adRun.findFirst({ where: { workspaceId, kind: WEEKLY_KIND, status: { in: ["completed", "partial"] }, createdAt: { lt: run.createdAt }, id: { not: runId } }, orderBy: { createdAt: "desc" }, select: { id: true } });
  if (!prior) return "first";
  const downloaded = await prisma.adsEvent.count({ where: { name: "export_downloaded", workspaceId, runId: prior.id } });
  return weeklyEmailStage({ priorDrops: 1, lastWeekDownloaded: downloaded > 0 });
}
