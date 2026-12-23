// Delivery guarantee watchdog. Runs inside cleanupJob (~every 10 min). For every paying workspace it compares what
// was bought with what the DB/bucket actually holds, heals what is safe (re-queue a render with a fresh QC budget),
// records each finding as AdsEvent `delivery_issue` {kind, key, adId/runId/jobId, healed} and emails the owner one
// digest, at most once per issue per 6h. Reconciler pattern: bounded scans, idempotent heals guarded by the current
// status, dedupe by a stable issue key (see docs: Stripe fulfillment reconciliation, Oban Lifeline rescuer).
import type { Db } from "../db";
import type { Storage } from "../storage/s3";
import { enqueue, priorityFor } from "../queue/queue";
import { createSmtpSender, smtpConfigured, type SendMail } from "../lifecycle/mail";
import { errMsg, log } from "../log";
import { maybeFinalizeRun } from "./finalize";
import { bonusKindOf, isLocked } from "./trial-fill";
import { isInternalEmail } from "../../../src/lib/internal-email";
import { FREE_RUN_KINDS } from "./paid";

export const DELIVERY_EVENT = "delivery_issue";
export const DELIVERY_ALERT_TO = "nolan@prestyj.com";
export const DEDUPE_MS = 6 * 3_600_000;
export const STUCK_RUN_MS = 45 * 60_000;
export const STUCK_AD_MS = 30 * 60_000;
const DEAD_JOB_WINDOW_MS = 24 * 3_600_000;
/** A buyer gets this long to start and finish a pack before an undelivered checkout is flagged. */
const CHECKOUT_GRACE_MS = 2 * 3_600_000;
const CHECKOUT_WINDOW_MS = 30 * 24 * 3_600_000;
/** Finished paid runs looked at for a short/failed pack (bounded scan; each run is alerted once, ever). */
const SHORT_PACK_WINDOW_MS = 3 * 24 * 3_600_000;
/** S3 HEADs per run: newest assets + a random slice of older ones. */
export const HEAD_SAMPLE = 20;
const MAX_HEALS_PER_RUN = 40;
const OPEN_JOB = ["queued", "running", "failed"] as const;
const UNFINISHED_AD = ["planned", "rendering", "qc"] as const;
const LIVE_RUN = ["queued", "generating", "completed", "partial"] as const;

export type IssueKind = "no_assets" | "missing_object" | "stuck_run" | "stuck_ad" | "dead_job" | "undelivered_checkout" | "short_pack";

export interface Finding {
  kind: IssueKind;
  /** Stable identity used for dedupe, e.g. "stuck_ad:<adId>". */
  key: string;
  workspaceId: string;
  adId?: string;
  runId?: string;
  jobId?: string;
  detail: string;
  /** Safe auto-heal; resolves true when it changed something. */
  heal?: () => Promise<boolean>;
}

export interface WatchDeps {
  db: Db;
  storage?: Pick<Storage, "exists">;
  now: Date;
  /** Defaults to SMTP when configured, else a log line. */
  send?: SendMail;
  env?: NodeJS.ProcessEnv;
}

export interface WatchResult {
  found: number;
  recorded: number;
  healed: number;
  alerted: boolean;
  byKind: Partial<Record<IssueKind, number>>;
  healedByKind: Partial<Record<IssueKind, number>>;
  errors: string[];
}

type AdLite = { id: string; kind: string; runId: string; workspaceId: string; /** When known, a bonus story whose source has no image is never re-queued. */ visualBrief?: unknown };

/** Moves an ad back to planned (only from the given statuses) and queues a paid-priority render. */
export async function requeueAd(db: Db, ad: AdLite, from: readonly ("ready" | "planned" | "rendering" | "qc" | "failed" | "failed_qc")[], reason: string): Promise<boolean> {
  // A locked bonus story with no source image would only snooze for a day and die again (a dead job + an alert each time).
  if (ad.visualBrief !== undefined && (await storyWaiting(db, ad.visualBrief))) return false;
  return db.$transaction(async (tx) => {
    // A re-render must get a fresh QC budget, or an ad that used its attempts fails QC on the first nit.
    const moved = await tx.ad.updateMany({ where: { id: ad.id, status: { in: [...from] } }, data: { status: "planned", qcAttempts: 0 } });
    if (moved.count !== 1) return false;
    await enqueue(tx, { type: ad.kind === "motion" ? "render_motion" : "render_static", runId: ad.runId, adId: ad.id, workspaceId: ad.workspaceId, priority: priorityFor(false, 20), payload: { reason } });
    return true;
  });
}

/** Bonus stories are framed from their source ad's image: they can only re-render once the source has files. */
async function storyWaiting(db: Db, visualBrief: unknown): Promise<boolean> {
  if (bonusKindOf(visualBrief) !== "story") return false;
  return isStoryWaiting(visualBrief, await loadPresentStorySources(db, [visualBrief]));
}

function storySourceIds(briefs: readonly unknown[]): string[] {
  const ids = new Set<string>();
  for (const vb of briefs) {
    if (bonusKindOf(vb) !== "story") continue;
    const src = (vb as { bonusOf?: unknown } | null)?.bonusOf;
    if (typeof src === "string") ids.add(src);
  }
  return [...ids];
}

async function loadPresentStorySources(db: Db, briefs: readonly unknown[]): Promise<Set<string>> {
  const srcIds = storySourceIds(briefs);
  if (!srcIds.length) return new Set();
  const rows = await db.adAsset.findMany({ where: { adId: { in: srcIds } }, distinct: ["adId"], select: { adId: true } });
  return new Set(rows.map((r) => r.adId));
}

function isStoryWaiting(visualBrief: unknown, presentSources: Set<string>): boolean {
  if (bonusKindOf(visualBrief) !== "story") return false;
  const src = (visualBrief as { bonusOf?: unknown } | null)?.bonusOf;
  return typeof src !== "string" || !presentSources.has(src);
}

/** A dead job that is just a bonus story giving up on its source image: expected and terminal (the story ad stays failed). */
export function isStorySourceDeath(lastError: string | null | undefined): boolean {
  return /^bonus story source\b/.test(lastError ?? "");
}

const replaced = (q: unknown) => Boolean(q && typeof q === "object" && (q as { replacedBy?: unknown }).replacedBy);

/** (a) Ready ads with no AdAsset rows (files swept or never written). Heal: re-render. */
export async function detectNoAssets(d: WatchDeps, paid: string[], limit = 40): Promise<Finding[]> {
  const ads = await d.db.ad.findMany({
    where: { workspaceId: { in: paid }, status: "ready", assets: { none: {} }, run: { kind: { notIn: FREE_RUN_KINDS } } },
    select: { id: true, kind: true, runId: true, workspaceId: true, visualBrief: true },
    take: limit,
  });
  if (!ads.length) return [];
  const present = await loadPresentStorySources(d.db, ads.map((a) => a.visualBrief));
  const out: Finding[] = [];
  for (const ad of ads) {
    if (isStoryWaiting(ad.visualBrief, present)) continue; // its source ad is reported/healed first
    out.push({ kind: "no_assets", key: `no_assets:${ad.id}`, workspaceId: ad.workspaceId, adId: ad.id, runId: ad.runId, detail: "ready ad has no files", heal: () => requeueAd(d.db, ad, ["ready"], "assets_expired_restore") });
  }
  return out;
}

/** (b) AdAsset rows whose S3 object is gone. Sampled: newest + a random offset slice, HEAD_SAMPLE per run. */
export async function detectMissingObjects(d: WatchDeps, paid: string[], sample = HEAD_SAMPLE, rand: () => number = Math.random): Promise<Finding[]> {
  const exists = d.storage?.exists;
  if (!exists) return [];
  const where = { ad: { workspaceId: { in: paid }, status: "ready" as const, run: { kind: { notIn: FREE_RUN_KINDS } } } };
  const select = { id: true, storageKey: true, ad: { select: { id: true, kind: true, runId: true, workspaceId: true } } } as const;
  const half = Math.ceil(sample / 2);
  const [newest, total] = await Promise.all([
    d.db.adAsset.findMany({ where, select, orderBy: { createdAt: "desc" }, take: half }),
    d.db.adAsset.count({ where }),
  ]);
  const skip = total > half ? half + Math.floor(rand() * Math.max(1, total - sample)) : 0;
  const older = skip ? await d.db.adAsset.findMany({ where, select, orderBy: { createdAt: "desc" }, skip, take: sample - half }) : [];
  const seen = new Set<string>();
  const unique = [...newest, ...older].filter((a) => {
    if (seen.has(a.id)) return false;
    seen.add(a.id);
    return true;
  });
  // Bounded-concurrency HEAD probes (6 at a time), then preserve original ordering + 1 finding per adId.
  const results = new Array<boolean | null>(unique.length).fill(null);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(6, unique.length) }, async () => {
    while (cursor < unique.length) {
      const idx = cursor++;
      try { results[idx] = await exists.call(d.storage, unique[idx]!.storageKey); } catch { results[idx] = null; } // only a definite 404 counts
    }
  });
  await Promise.all(workers);
  const missingAdIds = new Set<string>();
  const out: Finding[] = [];
  for (let i = 0; i < unique.length; i++) {
    const a = unique[i]!;
    if (results[i] !== false || missingAdIds.has(a.ad.id)) continue;
    missingAdIds.add(a.ad.id);
    const ad = a.ad;
    out.push({ kind: "missing_object", key: `missing_object:${ad.id}`, workspaceId: ad.workspaceId, adId: ad.id, runId: ad.runId, detail: `S3 object missing: ${a.storageKey}`, heal: () => requeueAd(d.db, ad, ["ready"], "asset_object_missing") });
  }
  return out;
}

/** (c) Runs stuck queued/generating past 45 min. Heal: finalize when nothing is left to do; else report (ads: see d). */
export async function detectStuckRuns(d: WatchDeps, paid: string[]): Promise<Finding[]> {
  const before = new Date(d.now.getTime() - STUCK_RUN_MS);
  const runs = await d.db.adRun.findMany({
    where: { workspaceId: { in: paid }, kind: { notIn: FREE_RUN_KINDS }, status: { in: ["queued", "generating"] }, OR: [{ confirmedAt: { lt: before } }, { confirmedAt: null, createdAt: { lt: before } }] },
    select: { id: true, workspaceId: true, status: true },
    take: 50,
  });
  if (!runs.length) return [];
  const runIds = runs.map((r) => r.id);
  const [jobGroups, adGroups] = await Promise.all([
    d.db.adJob.groupBy({ by: ["runId"], where: { runId: { in: runIds }, status: { in: [...OPEN_JOB] } }, _count: { _all: true } }),
    d.db.ad.groupBy({ by: ["runId"], where: { runId: { in: runIds }, status: { in: [...UNFINISHED_AD] } }, _count: { _all: true } }),
  ]);
  const openJobsByRun = new Map(jobGroups.flatMap((g) => (g.runId ? [[g.runId, g._count._all] as const] : [])));
  const unfinishedByRun = new Map(adGroups.map((g) => [g.runId, g._count._all] as const));
  return runs.map((run) => {
    const openJobs = openJobsByRun.get(run.id) ?? 0;
    const unfinished = unfinishedByRun.get(run.id) ?? 0;
    const idle = openJobs === 0 && unfinished === 0;
    return {
      kind: "stuck_run" as const, key: `stuck_run:${run.id}`, workspaceId: run.workspaceId, runId: run.id,
      detail: `run ${run.status} > 45 min (${openJobs} open jobs, ${unfinished} unfinished ads)`,
      ...(idle ? { heal: async () => Boolean(await maybeFinalizeRun(d.db, run.id, d.now)) } : {}),
    };
  });
}

/** (d) Ads stuck planned/rendering/qc past 30 min with no open AdJob (the job was lost). Heal: re-render. */
export async function detectStuckAds(d: WatchDeps, paid: string[], limit = 50): Promise<Finding[]> {
  const ads = await d.db.ad.findMany({
    where: { workspaceId: { in: paid }, status: { in: [...UNFINISHED_AD] }, updatedAt: { lt: new Date(d.now.getTime() - STUCK_AD_MS) }, run: { status: { in: [...LIVE_RUN] }, kind: { notIn: FREE_RUN_KINDS } } },
    select: { id: true, kind: true, runId: true, workspaceId: true, status: true, visualBrief: true, qcReport: true },
    take: limit,
  });
  const candidates = ads.filter((ad) => !replaced(ad.qcReport));
  if (!candidates.length) return [];
  const [openJobs, present] = await Promise.all([
    d.db.adJob.findMany({ where: { adId: { in: candidates.map((a) => a.id) }, status: { in: [...OPEN_JOB] } }, distinct: ["adId"], select: { adId: true } }),
    loadPresentStorySources(d.db, candidates.map((a) => a.visualBrief)),
  ]);
  const busyAdIds = new Set(openJobs.flatMap((j) => (j.adId ? [j.adId] : [])));
  const out: Finding[] = [];
  for (const ad of candidates) {
    if (busyAdIds.has(ad.id)) continue;
    // A locked bonus story waiting for its source image is not a delivery problem (like detectNoAssets): the source ad
    // is reported/healed first, and the story is built once it has files. No alert, no re-queue.
    if (isStoryWaiting(ad.visualBrief, present)) continue;
    out.push({
      kind: "stuck_ad", key: `stuck_ad:${ad.id}`, workspaceId: ad.workspaceId, adId: ad.id, runId: ad.runId,
      detail: `ad ${ad.status} > 30 min with no open job`,
      heal: () => requeueAd(d.db, ad, UNFINISHED_AD, "delivery_watch_stuck"),
    });
  }
  return out;
}

/** (e) Dead AdJob rows (retries exhausted) in paid workspaces, last 24h. Report only: (d) re-queues the ad. */
export async function detectDeadJobs(d: WatchDeps, paid: string[]): Promise<Finding[]> {
  const since = new Date(d.now.getTime() - DEAD_JOB_WINDOW_MS);
  const jobs = await d.db.adJob.findMany({
    where: {
      status: "dead",
      AND: [
        { OR: [{ workspaceId: { in: paid } }, { run: { workspaceId: { in: paid } } }] },
        { NOT: { run: { kind: { in: FREE_RUN_KINDS } } } },
        { OR: [{ finishedAt: { gte: since } }, { finishedAt: null, createdAt: { gte: since } }] },
      ],
    },
    select: { id: true, type: true, runId: true, adId: true, workspaceId: true, lastError: true, run: { select: { workspaceId: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return jobs.filter((j) => !isStorySourceDeath(j.lastError)).map((j) => ({
    kind: "dead_job" as const, key: `dead_job:${j.id}`, workspaceId: j.workspaceId ?? j.run?.workspaceId ?? "",
    jobId: j.id, ...(j.runId ? { runId: j.runId } : {}), ...(j.adId ? { adId: j.adId } : {}),
    detail: `${j.type} dead: ${(j.lastError ?? "").slice(0, 200)}`,
  }));
}

/** (f) A top-up/plan purchase (last 30d, older than 2h) whose workspace has no completed/partial run with a ready ad. */
export async function detectUndeliveredCheckouts(d: WatchDeps, paid: string[]): Promise<Finding[]> {
  const rows = await d.db.creditLedger.findMany({
    where: { workspaceId: { in: paid }, reason: { in: ["topup", "subscription_grant"] }, createdAt: { gte: new Date(d.now.getTime() - CHECKOUT_WINDOW_MS), lt: new Date(d.now.getTime() - CHECKOUT_GRACE_MS) } },
    select: { id: true, workspaceId: true, reason: true, delta: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const latestByWs = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latestByWs.has(r.workspaceId)) latestByWs.set(r.workspaceId, r);
  if (!latestByWs.size) return [];
  const withReady = await d.db.ad.findMany({
    where: { workspaceId: { in: [...latestByWs.keys()] }, status: "ready", run: { status: { in: ["completed", "partial"] } } },
    distinct: ["workspaceId"],
    select: { workspaceId: true },
  });
  const readyWs = new Set(withReady.map((a) => a.workspaceId));
  const out: Finding[] = [];
  for (const r of latestByWs.values()) {
    if (readyWs.has(r.workspaceId)) continue;
    out.push({ kind: "undelivered_checkout", key: `undelivered_checkout:${r.workspaceId}`, workspaceId: r.workspaceId, detail: `${r.reason} +${r.delta} credits on ${r.createdAt.toISOString().slice(0, 16)}Z, no completed run with ready ads` });
  }
  return out;
}

/**
 * (g) A paid (credit-funded, non-trial, non-gift/nurture) run of an external customer that ended failed, was reaped, or
 * finished with fewer ready ads than promised (staticCount + motionCount): the refund risk (3 Dec: a $197 subscriber's
 * first paid pack was reaped after an outage and refunded "no_results"). Report only, once per run: a run that already has
 * a `short_pack:<runId>` event is skipped, whatever its age.
 */
export async function detectShortPaidRuns(d: WatchDeps, paid: string[]): Promise<Finding[]> {
  const runs = await d.db.adRun.findMany({
    where: {
      workspaceId: { in: paid }, isTrial: false, kind: { notIn: FREE_RUN_KINDS }, status: { in: ["completed", "partial", "failed"] },
      OR: [{ completedAt: { gte: new Date(d.now.getTime() - SHORT_PACK_WINDOW_MS) } }, { completedAt: null, updatedAt: { gte: new Date(d.now.getTime() - SHORT_PACK_WINDOW_MS) } }],
    },
    select: { id: true, workspaceId: true, status: true, error: true, staticCount: true, motionCount: true },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  if (!runs.length) return [];
  const ids = runs.map((r) => r.id);
  const wsIds = [...new Set(runs.map((r) => r.workspaceId))];
  const [seen, ws, ads] = await Promise.all([
    d.db.adsEvent.findMany({ where: { name: DELIVERY_EVENT, runId: { in: ids } }, select: { props: true } }),
    d.db.adsWorkspace.findMany({ where: { id: { in: wsIds } }, select: { id: true, ownerId: true } }),
    d.db.ad.findMany({ where: { runId: { in: ids }, status: "ready" }, select: { runId: true, qcReport: true, visualBrief: true } }),
  ]);
  const alerted = new Set(seen.map((e) => (e.props as { key?: unknown } | null)?.key).filter((k): k is string => typeof k === "string"));
  const ownerIds = [...new Set(ws.map((w) => w.ownerId))];
  const users = ownerIds.length ? await d.db.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, email: true } }) : [];
  const emailByUser = new Map(users.map((u) => [u.id, u.email]));
  const internal = new Set(ws.filter((w) => isInternalEmail(emailByUser.get(w.ownerId))).map((w) => w.id));
  const readyByRun = new Map<string, number>();
  for (const a of ads) {
    if (!replaced(a.qcReport) && !isLocked(a.visualBrief)) readyByRun.set(a.runId, (readyByRun.get(a.runId) ?? 0) + 1);
  }
  const out: Finding[] = [];
  for (const run of runs) {
    const key = `short_pack:${run.id}`;
    if (alerted.has(key) || internal.has(run.workspaceId)) continue;
    const promised = run.staticCount + run.motionCount;
    const ready = readyByRun.get(run.id) ?? 0;
    const reaped = /^reaped/.test(run.error ?? "");
    if (run.status !== "failed" && !reaped && ready >= promised) continue;
    const reason = run.status === "failed" ? `run failed: ${(run.error ?? "unknown").slice(0, 160)}` : reaped ? `run reaped: ${(run.error ?? "").slice(0, 160)}` : "short pack";
    out.push({ kind: "short_pack", key, workspaceId: run.workspaceId, runId: run.id, detail: `${reason}; ${ready}/${promised} ads ready (workspace ${run.workspaceId}). Refund risk: reach out or make good.` });
  }
  return out;
}

export const DETECTORS: readonly [IssueKind, (d: WatchDeps, paid: string[]) => Promise<Finding[]>][] = [
  ["no_assets", detectNoAssets],
  ["missing_object", (d, p) => detectMissingObjects(d, p)],
  ["stuck_run", detectStuckRuns],
  ["stuck_ad", detectStuckAds],
  ["dead_job", detectDeadJobs],
  ["undelivered_checkout", detectUndeliveredCheckouts],
  ["short_pack", detectShortPaidRuns],
];

export async function deliveryWatch(d: WatchDeps, paid: string[]): Promise<WatchResult> {
  const empty: WatchResult = { found: 0, recorded: 0, healed: 0, alerted: false, byKind: {}, healedByKind: {}, errors: [] };
  if (!paid.length || (d.env ?? process.env).DELIVERY_WATCH === "off") return empty;
  const findings: Finding[] = [];
  const errors: string[] = [];
  for (const [kind, detect] of DETECTORS) {
    try { findings.push(...(await detect(d, paid))); } catch (e) { errors.push(`${kind}: ${errMsg(e)}`); }
  }
  const r = await processFindings(d, findings);
  return { ...r, errors: [...errors, ...r.errors] };
}

/**
 * Dedupe, heal, record, alert. Per issue key within 6h: first sighting heals (if safe) and alerts; if a healed issue is
 * seen again, one "#unresolved" alert follows (the heal didn't work); anything else is silent.
 */
export async function processFindings(d: WatchDeps, findings: Finding[]): Promise<WatchResult> {
  const errors: string[] = [];
  const byKind: Partial<Record<IssueKind, number>> = {};
  // One healing finding per ad (no_assets and missing_object can't both re-queue it).
  const uniq: Finding[] = [];
  for (const f of findings) if (!uniq.some((u) => u.key === f.key || (f.heal && u.heal && f.adId && u.adId === f.adId))) uniq.push(f);
  for (const f of uniq) byKind[f.kind] = (byKind[f.kind] ?? 0) + 1;
  if (!uniq.length) return { found: 0, recorded: 0, healed: 0, alerted: false, byKind, healedByKind: {}, errors };

  const recent = await recentIssues(d.db, d.now);
  const emitted: (Finding & { healed: boolean })[] = [];
  let heals = 0;
  for (const f of uniq) {
    const prev = recent.get(f.key);
    let out: (Finding & { healed: boolean }) | null = null;
    if (prev === undefined) {
      let healed = false;
      if (f.heal && heals < MAX_HEALS_PER_RUN) {
        heals++;
        healed = await f.heal().catch((e: unknown) => (errors.push(`heal ${f.key}: ${errMsg(e)}`), false));
      }
      out = { ...f, healed };
    } else if (prev && !recent.has(`${f.key}#unresolved`)) {
      out = { ...f, key: `${f.key}#unresolved`, detail: `still broken after auto-heal: ${f.detail}`, healed: false };
    }
    if (!out) continue;
    try {
      await d.db.adsEvent.create({
        data: {
          name: DELIVERY_EVENT, workspaceId: out.workspaceId || null, runId: out.runId ?? null,
          props: { kind: out.kind, key: out.key, healed: out.healed, detail: out.detail, ...(out.adId ? { adId: out.adId } : {}), ...(out.runId ? { runId: out.runId } : {}), ...(out.jobId ? { jobId: out.jobId } : {}) },
        },
      });
      emitted.push(out);
    } catch (e) {
      errors.push(`record ${out.key}: ${errMsg(e)}`);
    }
  }
  const healed = emitted.filter((e) => e.healed).length;
  const healedByKind: Partial<Record<IssueKind, number>> = {};
  for (const e of emitted) if (e.healed) healedByKind[e.kind] = (healedByKind[e.kind] ?? 0) + 1;
  let alerted = false;
  if (emitted.length) {
    try {
      await sendAlert(d, emitted);
      alerted = true;
    } catch (e) {
      errors.push(`alert: ${errMsg(e)}`);
    }
    log("warn", "delivery issues", { recorded: emitted.length, healed, keys: emitted.map((e) => e.key).slice(0, 20) });
  }
  return { found: uniq.length, recorded: emitted.length, healed, alerted, byKind, healedByKind, errors };
}

/** key -> healed, for delivery_issue events in the last 6h. */
async function recentIssues(db: Db, now: Date): Promise<Map<string, boolean>> {
  const rows = await db.adsEvent.findMany({ where: { name: DELIVERY_EVENT, createdAt: { gte: new Date(now.getTime() - DEDUPE_MS) } }, select: { props: true }, orderBy: { createdAt: "desc" }, take: 5000 });
  const m = new Map<string, boolean>();
  for (const r of rows) {
    const p = (r.props ?? {}) as { key?: unknown; healed?: unknown };
    if (typeof p.key === "string" && !m.has(p.key)) m.set(p.key, p.healed === true);
  }
  return m;
}

const LABEL: Record<IssueKind, string> = {
  no_assets: "Ready ad with no files",
  missing_object: "File missing from S3",
  stuck_run: "Run stuck",
  stuck_ad: "Ad stuck with no job",
  dead_job: "Job dead (retries exhausted)",
  undelivered_checkout: "Paid but nothing delivered",
  short_pack: "Paid pack failed or short",
};

export function alertEmail(items: (Finding & { healed: boolean })[], owners: Map<string, string>, appUrl: string): { subject: string; text: string } {
  const open = items.filter((i) => !i.healed);
  const subject = open.length ? `Komendly delivery: ${open.length} paid issue${open.length === 1 ? " needs" : "s need"} you` : `Komendly delivery: ${items.length} paid issue${items.length === 1 ? "" : "s"} auto-healed`;
  const line = (i: Finding & { healed: boolean }) =>
    `- [${i.healed ? "HEALED" : "NEEDS YOU"}] ${LABEL[i.kind]}: ${owners.get(i.workspaceId) ?? i.workspaceId}` +
    `${i.runId ? ` run ${i.runId}` : ""}${i.adId ? ` ad ${i.adId}` : ""}${i.jobId ? ` job ${i.jobId}` : ""}\n  ${i.detail}`;
  const text = [
    `The delivery watchdog found ${items.length} issue${items.length === 1 ? "" : "s"} for paying customers (${items.length - open.length} auto-healed).`,
    "",
    ...[...open, ...items.filter((i) => i.healed)].map(line),
    "",
    `Admin: ${appUrl}/admin/ads`,
    "Each issue is emailed at most once per 6h (AdsEvent delivery_issue).",
  ].join("\n");
  return { subject, text };
}

async function sendAlert(d: WatchDeps, items: (Finding & { healed: boolean })[]): Promise<void> {
  const env = d.env ?? process.env;
  const owners = await ownerLabels(d.db, [...new Set(items.map((i) => i.workspaceId).filter(Boolean))]).catch(() => new Map<string, string>());
  const m = alertEmail(items, owners, (env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, ""));
  const send = d.send ?? (smtpConfigured(env) ? createSmtpSender(env) : async (x: { to: string; subject: string }) => log("warn", "delivery alert (SMTP not configured, logged)", { to: x.to, subject: x.subject }));
  const html = `<pre style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;white-space:pre-wrap">${m.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`;
  await send({ to: env.DELIVERY_ALERT_EMAIL || DELIVERY_ALERT_TO, subject: m.subject, text: m.text, html, headers: {} });
}

async function ownerLabels(db: Db, ids: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  if (!ids.length) return m;
  const ws = await db.adsWorkspace.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, ownerId: true } });
  const users = await db.user.findMany({ where: { id: { in: ws.map((w) => w.ownerId) } }, select: { id: true, email: true } });
  for (const w of ws) m.set(w.id, `${w.name} <${users.find((u) => u.id === w.ownerId)?.email ?? "?"}> (${w.id})`);
  return m;
}
