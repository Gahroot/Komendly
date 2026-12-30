// Server side of paid-asset delivery (see delivery.ts for the pure rules): queue the re-render of a paying workspace's ads
// whose files are gone, find re-creations in flight, and record every delivery/fulfilment problem as an AdsEvent so it is
// visible in admin instead of swallowed. Written directly (not trackAdsEvent): these are ops signals, never Meta CAPI.
import { prisma } from "@/lib/prisma";
import { adsNeedingRestore, RESTORE_PRIORITY, RESTORE_REASON, restoreAllowed, type RestoreCandidate } from "./delivery";
import { billTo, withHome } from "./client-workspaces";
import { EDIT_PASS_NOTE } from "./edit-contract";

export type DeliveryIssue =
  | "delivery_restore_queued" // ads moved back to planned + a render AdJob (props.adIds, props.source)
  | "delivery_asset_missing" // an S3 object of a ready ad 404'd (props.assetId / adIds)
  | "delivery_zip_partial" // a ZIP went out without some files (props.missing, props.restoring)
  | "delivery_error" // any other server error on the delivery path (props.where, props.message)
  | "checkout_sync_failed" // success-page fulfilment of a checkout session failed (webhook still retries)
  | "prepay_refund_failed" // a guarantee refund went through but the 3 months paid ahead did not: refund it in Stripe
  | "prepay_duplicate" // a second 3-month prepay checkout completed for the same workspace: refund it in Stripe
  | "checkout_unmatched"; // a paid ads checkout/invoice with no workspace we could find: nothing was granted

/** Never throws (and logs to the console too, so it shows in Vercel logs). */
export async function recordDeliveryIssue(name: DeliveryIssue, data: { workspaceId?: string | null; userId?: string | null; runId?: string | null; props?: Record<string, unknown> }, error?: unknown): Promise<void> {
  const message = error === undefined ? undefined : (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 300);
  const props = { ...(data.props ?? {}), ...(message ? { message } : {}) };
  if (name !== "delivery_restore_queued") console.error(`[ads-delivery] ${name}`, { workspaceId: data.workspaceId, runId: data.runId, ...props });
  try {
    await prisma.adsEvent.create({ data: { name, workspaceId: data.workspaceId ?? undefined, userId: data.userId ?? undefined, runId: data.runId ?? undefined, props: props as object } });
  } catch { /* the ops ledger must never break delivery */ }
}

/**
 * Same rule as the engine's paidWorkspaceIds / cleanup keptAdWhere: bought a pack (the $9 unlock is one) or had a plan
 * grant, ever; or is on a live plan now however it was granted (then not for free gift/nurture runs, see restoreAllowed).
 * The $19 editor pass is a 0-credit topup row: the engine's rule (no delta filter) already counts it, so it is named here
 * too, or a pass buyer's ads would be kept by the engine but never restored by the web.
 */
export async function workspaceEverPaid(workspaceId: string, runId?: string): Promise<boolean> {
  const payer = await billTo(prisma, workspaceId);
  const [row, workspace, run] = await Promise.all([
    prisma.creditLedger.findFirst({ where: { workspaceId: payer, reason: { in: ["topup", "subscription_grant"] }, OR: [{ delta: { gt: 0 } }, { note: EDIT_PASS_NOTE }] }, select: { id: true } }),
    prisma.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { adsPlan: true, subscriptionStatus: true, suspendedAt: true, unlimitedUntil: true, parentWorkspaceId: true } }).then((w) => (w ? withHome(prisma, w) : null)),
    runId ? prisma.adRun.findUnique({ where: { id: runId }, select: { kind: true } }) : Promise.resolve(null),
  ]);
  return restoreAllowed({ ledgerPaid: Boolean(row), workspace, runKind: run?.kind ?? null, now: new Date() });
}

type RestoreAd = RestoreCandidate & { kind: string };

/**
 * Paying workspace: ready ads with no files (or in `missing`) go back to planned with a render job, once each (the
 * conditional update means the engine's own sweep, a second tab or a replay can't queue it twice). Returns the queued ids.
 * Unpaid workspaces get nothing (their trial files expire by design). Never throws.
 */
export async function queueRestore(input: { workspaceId: string; runId: string; ads: readonly RestoreAd[]; missing?: ReadonlySet<string>; source: string; userId?: string | null }): Promise<string[]> {
  const ids = adsNeedingRestore(input.ads, input.missing);
  if (!ids.length) return [];
  try {
    if (!(await workspaceEverPaid(input.workspaceId, input.runId))) return [];
    const kinds = new Map(input.ads.map((a) => [a.id, a.kind]));
    const queued: string[] = [];
    for (const adId of ids) {
      const ok = await prisma.$transaction(async (tx) => {
        // It passed QC once: the re-render gets a fresh QC budget (as in the engine).
        const moved = await tx.ad.updateMany({ where: { id: adId, status: "ready" }, data: { status: "planned", qcAttempts: 0 } });
        if (moved.count !== 1) return false;
        await tx.adJob.create({
          data: { type: kinds.get(adId) === "motion" ? "render_motion" : "render_static", runId: input.runId, adId, workspaceId: input.workspaceId, priority: RESTORE_PRIORITY, payload: { reason: RESTORE_REASON, source: input.source } },
        });
        return true;
      });
      if (ok) queued.push(adId);
    }
    if (queued.length) await recordDeliveryIssue("delivery_restore_queued", { workspaceId: input.workspaceId, userId: input.userId, runId: input.runId, props: { adIds: queued, source: input.source } });
    return queued;
  } catch (err) {
    await recordDeliveryIssue("delivery_error", { workspaceId: input.workspaceId, userId: input.userId, runId: input.runId, props: { where: "queue_restore", adIds: ids } }, err);
    return [];
  }
}

/** Ads of this run being re-created (open restore render jobs). Never throws. */
export async function restoringAdIds(runId: string): Promise<Set<string>> {
  try {
    const jobs = await prisma.adJob.findMany({
      where: { runId, type: { in: ["render_static", "render_motion"] }, status: { in: ["queued", "running", "failed"] }, payload: { path: ["reason"], equals: RESTORE_REASON } },
      select: { adId: true },
    });
    return new Set(jobs.map((j) => j.adId).filter((id): id is string => Boolean(id)));
  } catch {
    return new Set();
  }
}

/** An asset row whose S3 object is gone: log it and (paying workspace) re-render its ad. Returns true when it is being re-created. */
export async function restoreForMissingAsset(input: { assetId: string; adId: string; runId: string; workspaceId: string; userId?: string | null; source: string }): Promise<boolean> {
  await recordDeliveryIssue("delivery_asset_missing", { workspaceId: input.workspaceId, userId: input.userId, runId: input.runId, props: { assetId: input.assetId, adIds: [input.adId], source: input.source } });
  try {
    const ads = await prisma.ad.findMany({ where: { runId: input.runId }, select: { id: true, kind: true, status: true, visualBrief: true, assets: { select: { ratio: true } } } });
    const queued = await queueRestore({ workspaceId: input.workspaceId, runId: input.runId, ads, missing: new Set([input.adId]), source: input.source, userId: input.userId });
    return queued.includes(input.adId) || (await restoringAdIds(input.runId)).has(input.adId);
  } catch (err) {
    await recordDeliveryIssue("delivery_error", { workspaceId: input.workspaceId, userId: input.userId, runId: input.runId, props: { where: "restore_missing_asset", assetId: input.assetId } }, err);
    return false;
  }
}
