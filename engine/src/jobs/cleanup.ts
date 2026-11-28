// cleanup job: reap orphaned jobs/stuck runs, then delete expired run objects
// (AdAsset.expiresAt < now). Never brand keys.
import { isBrandKey } from "../storage/keys";
import { reapOrphans, reaperOptionsFromEnv } from "../queue/reaper";
import type { JobContext } from "./context";
import { purgeLeadsJob } from "./lead-retention";
import { enqueue, priorityFor } from "../queue/queue";
import { bonusKindOf } from "./trial-fill";

export async function cleanupJob(ctx: JobContext): Promise<unknown> {
  const { db, storage } = ctx;
  const reaped = await reapOrphans(db, reaperOptionsFromEnv(process.env, ctx.now()));
  let deleted = 0;
  // Paying customers keep their ads: a workspace that ever bought credits or a plan is never swept
  // (a 28 Nov $9 buyer unlocked a 13-day-old pack whose files this job had already deleted).
  const paid = await paidWorkspaceIds(db);
  if (paid.length) await db.adAsset.updateMany({ where: { expiresAt: { not: null }, ad: { workspaceId: { in: paid } } }, data: { expiresAt: null } });
  for (let round = 0; round < 20; round++) {
    const rows = await db.adAsset.findMany({ where: expiredUnpaidWhere(ctx.now(), paid), select: { id: true, storageKey: true }, take: 500 });
    if (rows.length === 0) break;
    const keys = rows.map((r) => r.storageKey).filter((k) => !isBrandKey(k));
    if (keys.length) await storage.deleteRunObjects(keys);
    await db.adAsset.deleteMany({ where: { id: { in: rows.filter((r) => !isBrandKey(r.storageKey)).map((r) => r.id) } } });
    // Brand-key rows are never deleted: just clear their TTL.
    await db.adAsset.updateMany({ where: { id: { in: rows.filter((r) => isBrandKey(r.storageKey)).map((r) => r.id) } }, data: { expiresAt: null } });
    deleted += keys.length;
  }
  const restored = await restorePaidAssets(ctx, paid).catch(() => 0);
  // Meta leads: 180-day retention (prd.md R6).
  const leads = await purgeLeadsJob(ctx).catch(() => null);
  return { deleted, restored, ...reaped, leads };
}

/** Workspaces that have paid at least once (a top-up such as the $9 unlock, or a plan grant). */
export async function paidWorkspaceIds(db: JobContext["db"]): Promise<string[]> {
  const rows = await db.creditLedger.findMany({ where: { reason: { in: ["topup", "subscription_grant"] } }, select: { workspaceId: true }, distinct: ["workspaceId"] });
  return rows.map((r) => r.workspaceId);
}

/** Expired assets, never those of a paying workspace. */
export function expiredUnpaidWhere(now: Date, paid: string[]) {
  return { expiresAt: { lt: now }, ...(paid.length ? { ad: { workspaceId: { notIn: paid } } } : {}) };
}

/**
 * A paying workspace's ready ads whose files were already swept (e.g. someone paid $9 to unlock a pack
 * older than the asset TTL) are re-rendered from their saved copy and design. Bonus stories wait until
 * the ad they are framed from has its image back. Each ad is re-queued once (it leaves "ready").
 */
export async function restorePaidAssets(ctx: JobContext, paid: string[], limit = 40): Promise<number> {
  if (!paid.length) return 0;
  const { db } = ctx;
  const ads = await db.ad.findMany({
    where: { workspaceId: { in: paid }, status: "ready", assets: { none: {} } },
    select: { id: true, kind: true, runId: true, workspaceId: true, visualBrief: true, run: { select: { isTrial: true } } },
    take: limit,
  });
  let n = 0;
  for (const ad of ads) {
    if (bonusKindOf(ad.visualBrief) === "story") {
      const src = (ad.visualBrief as { bonusOf?: unknown } | null)?.bonusOf;
      if (typeof src !== "string" || (await db.adAsset.count({ where: { adId: src } })) === 0) continue;
    }
    const ok = await db.$transaction(async (tx) => {
      const moved = await tx.ad.updateMany({ where: { id: ad.id, status: "ready" }, data: { status: "planned", qcAttempts: 0 } }); // it passed QC once; give the re-render a fresh QC budget
      if (moved.count !== 1) return false;
      await enqueue(tx, { type: ad.kind === "motion" ? "render_motion" : "render_static", runId: ad.runId, adId: ad.id, workspaceId: ad.workspaceId, priority: priorityFor(false, 20), payload: { reason: "assets_expired_restore" } });
      return true;
    });
    if (ok) n++;
  }
  return n;
}
