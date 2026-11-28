// cleanup job: reap orphaned jobs/stuck runs, then delete expired run objects
// (AdAsset.expiresAt < now). Never brand keys.
import { isBrandKey } from "../storage/keys";
import { reapOrphans, reaperOptionsFromEnv } from "../queue/reaper";
import type { JobContext } from "./context";
import { purgeLeadsJob } from "./lead-retention";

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
  // Meta leads: 180-day retention (prd.md R6).
  const leads = await purgeLeadsJob(ctx).catch(() => null);
  return { deleted, ...reaped, leads };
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
