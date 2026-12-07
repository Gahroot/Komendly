// Orphan reaper: stops abandoned work from competing with live runs.
// - Cancels queued/failed jobs whose run is failed/canceled or older than maxRunAgeHours.
// - Fails runs still "extracting" whose latest extract job is dead (killed by restart recovery, no onDead).
// - Finalizes runs stuck in queued/generating past stuckRunHours: open jobs canceled,
//   unfinished ads failed with credits released, run marked partial (or failed if nothing is ready).
import type { Db } from "../db";
import { releaseForAd } from "../jobs/credits";
import { failRun, maybeFinalizeRun } from "../jobs/finalize";

export interface ReaperOptions {
  now: Date;
  maxRunAgeHours: number;
  stuckRunHours: number;
  /** Never touch these workspaces (e.g. a live benchmark). */
  excludeWorkspaceIds?: readonly string[];
  /** Only touch these workspaces (tests). */
  onlyWorkspaceIds?: readonly string[];
}

export interface ReaperResult {
  canceledJobs: number;
  finalizedRuns: number;
}

const OPEN_JOB = ["queued", "failed"] as const;
/** Work that will still happen: queued, retrying, or held by a live worker (a stale lock is recovered to queued). */
const PENDING_JOB = ["queued", "failed", "running"] as const;
const UNFINISHED_AD = ["planned", "rendering", "qc"] as const;
const REAP_NOTE = "reaped: run abandoned or stuck";
/** Starts with "reaped" so the customer sees the "stopped, credits refunded" copy (src/lib/ads/run-error.ts). */
export const EXTRACT_DEAD_NOTE = "reaped: extraction stopped (worker restarted too often)";

export function reaperOptionsFromEnv(env: NodeJS.ProcessEnv, now: Date): ReaperOptions {
  const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  return { now, maxRunAgeHours: num(env.REAPER_RUN_MAX_AGE_HOURS, 24), stuckRunHours: num(env.REAPER_STUCK_RUN_HOURS, 1) };
}

function workspaceFilter(o: ReaperOptions) {
  return {
    ...(o.onlyWorkspaceIds ? { in: [...o.onlyWorkspaceIds] } : {}),
    ...(o.excludeWorkspaceIds?.length ? { notIn: [...o.excludeWorkspaceIds] } : {}),
  };
}

export async function reapOrphans(db: Db, o: ReaperOptions): Promise<ReaperResult> {
  const hours = (h: number) => new Date(o.now.getTime() - h * 3600_000);
  const ws = workspaceFilter(o);
  let finalizedRuns = 0;

  // 1) Stuck runs (also old runs that never got past extraction/confirm).
  const stuck = await db.adRun.findMany({
    where: {
      workspaceId: ws,
      OR: [
        { status: { in: ["queued", "generating"] }, OR: [{ confirmedAt: { lt: hours(o.stuckRunHours) } }, { confirmedAt: null, createdAt: { lt: hours(o.stuckRunHours) } }] },
        { status: { in: ["extracting", "awaiting_confirm"] }, createdAt: { lt: hours(o.maxRunAgeHours) } },
      ],
    },
    select: { id: true, status: true, confirmedAt: true, createdAt: true },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  for (const run of stuck) {
    // A confirmed run whose jobs are still pending is waiting, not stuck: after an engine outage (30 Nov) the reaper ran
    // on restart before the backlog drained, failed a $197 subscriber's paid pack at 1h45m and refunded its credits
    // while its plan job was already running; its 10 ads landed minutes later on a run shown as "stopped". Only runs
    // with no pending work (nothing will ever finish their ads) are reaped early; maxRunAgeHours still caps everything.
    const started = run.confirmedAt ?? run.createdAt;
    if (["queued", "generating"].includes(run.status) && started >= hours(o.maxRunAgeHours)) {
      const pending = await db.adJob.count({ where: { runId: run.id, status: { in: [...PENDING_JOB] } } });
      if (pending > 0) continue;
    }
    await db.adJob.updateMany({ where: { runId: run.id, status: { in: [...OPEN_JOB] } }, data: { status: "canceled", finishedAt: o.now, lockedBy: null, lockedAt: null } });
    const open = await db.ad.findMany({ where: { runId: run.id, status: { in: [...UNFINISHED_AD] } }, select: { id: true } });
    for (const ad of open) {
      const u = await db.ad.updateMany({ where: { id: ad.id, status: { in: [...UNFINISHED_AD] } }, data: { status: "failed" } });
      if (u.count === 1) await releaseForAd(db, ad.id);
    }
    const status = await maybeFinalizeRun(db, run.id, o.now);
    if (!status) await failRun(db, run.id, REAP_NOTE); // no ads, or a replacement still pending
    finalizedRuns++;
  }

  // 1b) Extraction that died without failing its run: recoverStaleJobs/recoverOrphanedJobs kill a job after
  // MAX_RESTARTS worker restarts in SQL, so the runner's onDead never fails the run and it sat in "extracting"
  // until maxRunAgeHours (24h): a trial customer watched a spinner all day (30 Nov outage: 38 runs).
  const dying = await db.adRun.findMany({
    where: { workspaceId: ws, status: "extracting", jobs: { some: { type: "extract", status: "dead" } } },
    select: { id: true, jobs: { where: { type: "extract" }, orderBy: { createdAt: "desc" }, take: 1, select: { status: true } } },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  for (const run of dying) {
    if (run.jobs[0]?.status !== "dead") continue; // a newer extract (re-extract after corrections) is still going
    await failRun(db, run.id, EXTRACT_DEAD_NOTE);
    finalizedRuns++;
  }

  // 2) Open jobs belonging to dead or old runs.
  const jobs = await db.adJob.updateMany({
    where: {
      status: { in: [...OPEN_JOB] },
      // Old runs: only jobs that are old themselves. A fresh job on an old run is deliberate (QC revision of a
      // requeued ad, ops make-good) and used to be canceled within a minute.
      OR: [
        { run: { workspaceId: ws, status: { in: ["failed", "canceled"] } } },
        { run: { workspaceId: ws, createdAt: { lt: hours(o.maxRunAgeHours) } }, createdAt: { lt: hours(o.maxRunAgeHours) } },
      ],
    },
    data: { status: "canceled", finishedAt: o.now, lockedBy: null, lockedAt: null },
  });
  return { canceledJobs: jobs.count, finalizedRuns };
}
