// Ozzy Studio charging: the contract's studioCharge applied in one transaction with the StudioRender row.
import { studioCharge, studioDeliveredTurns, type StudioCharge } from "../../../src/lib/studio/contracts";
import { hasAdDepartment, isUnlimitedPlan } from "../../../src/lib/ads/billing-config";
import { billTo } from "../../../src/lib/ads/client-workspaces";
import type { Db } from "../db";

const PAID_STATUSES = new Set(["active", "trialing", "past_due"]);

export interface ChargeWorkspace {
  adsPlan: string;
  subscriptionStatus: string;
  suspendedAt: Date | null;
  creditBalance: number;
  studioFreeVideos: number;
  /** Unlimited week pass end: renders are free until then. */
  unlimitedUntil?: Date | null;
}

/** Live paid plan: mirrors src/lib/ads/billing-gates.ts isPaidWorkspace (the web's free-video gate). A credit balance does NOT count. */
export function hasPaidStudioPlan(ws: ChargeWorkspace): boolean {
  return ws.adsPlan !== "trial" && ws.adsPlan !== "none" && PAID_STATUSES.has(ws.subscriptionStatus) && !ws.suspendedAt;
}

/** Paid plan or any credit balance (unlock pack / top-up): the longer length cap and the paid brief. Not used to skip the free video. */
export function isPaidStudioWorkspace(ws: ChargeWorkspace): boolean {
  return hasPaidStudioPlan(ws) || ws.creditBalance > 0;
}

export interface ChargeDecision extends StudioCharge {
  /** Credits actually deducted (0 when the balance can't cover it). */
  deducted: number;
  /** Balance could not cover the price: delivered watermarked, nothing charged. */
  insufficient: boolean;
}

/**
 * Pure: the contract price, then the balance rule (never negative; short balance -> watermarked, free).
 * The free video is spent before credits whatever the balance (2026-11-30: unlock-pack buyers with a few credits
 * skipped it, couldn't cover 5 credits and got watermarked videos). Only a live paid plan pays credits instead.
 * Autopilot (the weekly video Ozzy makes by himself, StudioSession.autopilotWeek set): never charged and never spends the
 * free video. Included with Ad Department / Agency (clean); if the plan lapsed since, it is still free but watermarked.
 */
export function decideCharge(ws: ChargeWorkspace, o: { priorRenders: number; seconds: number; sessionFree: boolean; autopilot?: boolean }): ChargeDecision {
  if (o.autopilot) {
    const kind = o.priorRenders === 0 ? "new" : "revision";
    return { kind, credits: 0, useFreeVideo: false, watermark: !hasAdDepartment(ws), deducted: 0, insufficient: false };
  }
  // Unlimited week pass (or an unlimited plan): every render is free, never watermarked.
  const unlimited = isUnlimitedPlan(ws);
  const c = studioCharge({ priorRenders: o.priorRenders, seconds: o.seconds, sessionFree: o.sessionFree, freeVideosLeft: ws.studioFreeVideos, isPaidWorkspace: hasPaidStudioPlan(ws), unlimited });
  if (c.credits > ws.creditBalance) return { ...c, credits: c.credits, deducted: 0, insufficient: true, watermark: true };
  return { ...c, deducted: c.credits, insufficient: false };
}

/** A session's earlier render, as the charge needs it. */
export interface PriorRender { messageId: string | null; watermarked: boolean; free: boolean; kind: string }

export interface TurnCharge extends ChargeDecision {
  /** Another video of a turn that already delivered one (a variant or another ratio): never charged again. */
  extra: boolean;
  /** StudioRender.free for this row (an extra keeps the first one's). */
  free: boolean;
}

/**
 * Pure: the charge for one delivered video of a turn. A turn's set (A/B variants, several ratios) is ONE video charge:
 * the first video of the turn is priced like any delivery (pricing counts delivered turns, not files, so the set never
 * eats the included revisions), and every further video of the same turn costs nothing and matches the first one's
 * watermark and free state.
 */
export function planTurnCharge(ws: ChargeWorkspace, o: { prior: readonly PriorRender[]; messageId: string; seconds: number; sessionFree: boolean; autopilot?: boolean }): TurnCharge {
  const first = o.prior.find((p) => p.messageId === o.messageId);
  if (first) {
    const kind = first.kind === "revision" ? "revision" : "new";
    return { kind, credits: 0, useFreeVideo: false, watermark: first.watermarked, deducted: 0, insufficient: false, extra: true, free: first.free };
  }
  const d = decideCharge(ws, { priorRenders: studioDeliveredTurns(o.prior, o.messageId), seconds: o.seconds, sessionFree: o.sessionFree, autopilot: o.autopilot });
  return { ...d, extra: false, free: d.useFreeVideo };
}

export interface DeliveredRender {
  sessionId: string;
  messageId: string;
  workspaceId: string;
  key: (version: number) => string;
  posterKey: (version: number) => string | null;
  ratio: string;
  seconds: number;
  /** Seconds the turn is priced on (the longest video of the set); defaults to `seconds`. */
  chargeSeconds?: number;
  width: number;
  height: number;
  costMicros: number;
}

export type ChargeTxResult =
  | { ok: true; renderId: string; version: number; decision: TurnCharge; balanceAfter: number; freeVideosLeft: number }
  /** The decision needs a watermark the uploaded file doesn't have (state changed since planning): re-encode and retry. */
  | { ok: false; needWatermark: true; version: number };

/**
 * One transaction: lock the workspace, price the render (planTurnCharge: a turn's set is one charge), create StudioRender
 * (version = prior + 1), deduct credits (ledger reason studio_charge, stripeRef studio:<renderId>), spend the free video.
 */
export async function chargeAndRecord(db: Db, r: DeliveredRender, watermarked: boolean, now: Date): Promise<ChargeTxResult> {
  return db.$transaction(async (tx) => {
    const payer = await billTo(tx, r.workspaceId); // a client workspace spends its home's credits
    const rows = await tx.$queryRaw<ChargeWorkspace[]>`
      SELECT "adsPlan", "subscriptionStatus", "suspendedAt", "creditBalance", "studioFreeVideos", "unlimitedUntil" FROM "AdsWorkspace" WHERE id = ${payer} FOR UPDATE`;
    const ws = rows[0];
    if (!ws) throw new Error("workspace not found");
    const session = await tx.studioSession.findUniqueOrThrow({ where: { id: r.sessionId }, select: { freeVideo: true, autopilotWeek: true } });
    const prior = await tx.studioRender.findMany({ where: { sessionId: r.sessionId }, orderBy: { version: "asc" }, select: { messageId: true, watermarked: true, free: true, kind: true } });
    const version = prior.length + 1;
    const decision = planTurnCharge(ws, { prior, messageId: r.messageId, seconds: r.chargeSeconds ?? r.seconds, sessionFree: session.freeVideo, autopilot: session.autopilotWeek !== null });
    if (decision.watermark && !watermarked) return { ok: false as const, needWatermark: true as const, version };
    const render = await tx.studioRender.create({
      data: {
        sessionId: r.sessionId, messageId: r.messageId, workspaceId: r.workspaceId, version, key: r.key(version), posterKey: r.posterKey(version),
        ratio: r.ratio, seconds: r.seconds, width: r.width, height: r.height, watermarked, free: decision.free, kind: decision.kind,
        creditsCharged: decision.deducted, costMicros: BigInt(Math.round(r.costMicros)),
      },
    });
    // Funnel (AdsEvent, like jobs/qc first_ad_ready): every delivery + the workspace's first ever (web forwards it to Meta CAPI).
    const ev = { version, seconds: r.seconds, free: decision.useFreeVideo || decision.deducted === 0, credits: decision.deducted, watermarked, renderId: render.id, sessionId: r.sessionId, ...(decision.extra ? { extra: true } : {}) };
    await tx.adsEvent.create({ data: { name: "studio_render_delivered", workspaceId: r.workspaceId, props: ev } });
    if ((await tx.studioRender.count({ where: { workspaceId: r.workspaceId } })) === 1) await tx.adsEvent.create({ data: { name: "studio_first_render", workspaceId: r.workspaceId, props: ev } });
    let balanceAfter = ws.creditBalance;
    if (decision.deducted > 0) {
      balanceAfter = ws.creditBalance - decision.deducted;
      await tx.creditLedger.create({
        data: { workspaceId: payer, delta: -decision.deducted, balanceAfter, reason: "studio_charge", stripeRef: `studio:${render.id}`, note: `studio ${decision.kind} v${version} session ${r.sessionId}` },
      });
    }
    let freeVideosLeft = ws.studioFreeVideos;
    const wsData: { creditBalance?: number; studioFreeVideos?: number } = {};
    if (decision.deducted > 0) wsData.creditBalance = balanceAfter;
    if (decision.useFreeVideo) {
      freeVideosLeft = Math.max(0, ws.studioFreeVideos - 1);
      wsData.studioFreeVideos = freeVideosLeft;
      await tx.studioSession.update({ where: { id: r.sessionId }, data: { freeVideo: true } });
      await tx.adsWorkspace.updateMany({ where: { id: payer, studioOfferReadyAt: null }, data: { studioOfferReadyAt: now } });
    }
    if (Object.keys(wsData).length) await tx.adsWorkspace.update({ where: { id: payer }, data: wsData });
    return { ok: true as const, renderId: render.id, version, decision, balanceAfter, freeVideosLeft };
  });
}
