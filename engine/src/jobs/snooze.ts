// Snooze instead of fail. Two kinds of "not now" in the ad pipeline must never kill a job:
// - transient errors (provider 5xx/429/timeouts, S3 throttling, network resets): retried later with exponential
//   backoff + jitter, a bigger budget for paid runs, without spending an attempt;
// - a dependency that isn't ready yet (SnoozeJobError, e.g. a bonus story whose source ad has no image yet): wait
//   for it, and only give up (PermanentJobError) after the caller's wait budget.
// Pattern: Oban's {:snooze, seconds} return + graphile-worker/BullMQ exponential backoff (see queue/queue.ts snoozeJob).
import type { Db } from "../db";
import { errMsg, log } from "../log";
import { transientReason } from "../providers/errors";
import { retryDelayMs } from "../queue/backoff";
import { snoozeJob, type ClaimedJob } from "../queue/queue";
import { JobAbortedError } from "./abort";
import { PermanentJobError } from "./context";
import { isPaidRun } from "./paid";

/** Transient snoozes per job chain before the error goes to the runner's normal retry/attempt path. */
export const TRANSIENT_SNOOZES = { unpaid: 5, paid: 12 } as const;
/** Transient backoff: 15s, 30s, 1m, 2m, 4m, 8m, then every 10 min (±20% jitter). Paid budget ~75 min. */
export const TRANSIENT_BACKOFF = { baseMs: 15_000, capMs: 10 * 60_000 } as const;

export interface SnoozeSpec {
  /** Payload key counting this kind of wait across the job chain. */
  counter: string;
  max: number;
  baseMs: number;
  capMs: number;
}

/** "Not yet": run this job again later (counted in payload[counter]); PermanentJobError once spec.max is used up. */
export class SnoozeJobError extends Error {
  constructor(
    message: string,
    readonly spec: SnoozeSpec,
  ) {
    super(message);
    this.name = "SnoozeJobError";
  }
}

export interface Snoozed {
  snoozed: string;
  next: string;
  inMs: number;
  n: number;
}

interface Ctx {
  db: Db;
  job: ClaimedJob;
  signal: AbortSignal;
  now: () => Date;
}

/**
 * Runs a handler body; a transient error or SnoozeJobError re-schedules the job (fresh row, same priority) and the
 * handler returns a Snoozed result instead of throwing. `maxTransient` may be async (e.g. look up whether the run is
 * paid) and is only evaluated on a transient failure.
 */
export async function withSnooze<T>(ctx: Ctx, fn: () => Promise<T>, opts: { maxTransient?: number | (() => Promise<number>); random?: () => number } = {}): Promise<T | Snoozed> {
  try {
    return await fn();
  } catch (e) {
    if (ctx.signal.aborted || e instanceof JobAbortedError || e instanceof PermanentJobError) throw e;
    let spec: SnoozeSpec;
    let reason: string;
    if (e instanceof SnoozeJobError) {
      spec = e.spec;
      reason = e.message;
    } else {
      const why = transientReason(e);
      if (!why) throw e;
      const m = opts.maxTransient;
      const max = typeof m === "function" ? await m().catch(() => TRANSIENT_SNOOZES.unpaid) : (m ?? TRANSIENT_SNOOZES.unpaid);
      spec = { counter: "transientSnoozes", max, ...TRANSIENT_BACKOFF };
      reason = `transient (${why}): ${errMsg(e)}`;
    }
    const n = Math.max(0, Number(ctx.job.payload[spec.counter] ?? 0) || 0);
    if (n >= spec.max) {
      if (e instanceof SnoozeJobError) throw new PermanentJobError(`${e.message} (gave up after ${n} waits)`);
      throw e; // transient budget spent: the runner's own transient/attempt handling takes over
    }
    const inMs = retryDelayMs(n + 1, { baseMs: spec.baseMs, capMs: spec.capMs, random: opts.random });
    const next = await snoozeJob(ctx.db, ctx.job, inMs, { [spec.counter]: n + 1 }, reason, ctx.now());
    log("warn", "job snoozed", { id: ctx.job.id, next, type: ctx.job.type, adId: ctx.job.adId, runId: ctx.job.runId, counter: spec.counter, n: n + 1, inMs, reason: reason.slice(0, 300) });
    return { snoozed: reason.slice(0, 500), next, inMs, n: n + 1 };
  }
}

/** Transient budget for a run's job: paid runs (jobs/paid.ts) get the larger one. */
export async function runTransientBudget(db: Db, runId: string | null): Promise<number> {
  if (!runId) return TRANSIENT_SNOOZES.unpaid;
  const run = await db.adRun.findUnique({ where: { id: runId }, select: { isTrial: true, kind: true, workspaceId: true } });
  return run && (await isPaidRun(db, run)) ? TRANSIENT_SNOOZES.paid : TRANSIENT_SNOOZES.unpaid;
}
