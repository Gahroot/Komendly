// Owner growth service: the step-2 follow-up sweep (DB side; db injected, like pipeline.ts, so the engine runs it).
// For each real first reply sent 48h-6d ago and never answered: cancel for good if the person replied/booked/paid/opted out
// (recorded once as a denied attempt with the reason), wait if quiet hours or paused, else draft ONE nudge and send it through
// the same gate as the first reply (dispatchAttempt: consent, quiet hours, daily cap, suppression, test/live).
// Flag sys_inquiry_followup (EMERGENCY_FLAGS): off = dry run, and only workspaces with a standing follow-up policy are exercised.
import type { Prisma, PrismaClient } from "@prisma/client";
import { FOLLOW_UP_WORKFLOW, INQUIRY_WORKFLOW, REACHED_STATES, parseBrief, quietHoursSchema } from "./contracts";
import { followUpDraft, followUpKey, followUpState, FOLLOW_UP_AFTER_MS, FOLLOW_UP_GIVE_UP_MS, inPolicyQuietHours, type FollowUpSkip } from "./followup";
import { activeStanding, businessName, dispatchAttempt, isUniqueViolation, oppAsNormalized, payloadHash, personGroup, type GrowthDb, type PipelineDeps } from "./pipeline";
import { normaliseEmail } from "./person";

export type FollowUpDb = GrowthDb & Pick<PrismaClient, "growthPayment">;
export interface FollowUpDeps extends Omit<PipelineDeps, "db"> { db: FollowUpDb }
export interface FollowUpSweep { considered: number; created: number; cancelled: number; waiting: number; dryRunOnly: boolean }

const asRecord = (x: unknown) => x as Prisma.InputJsonObject;

/** One pass. Idempotent: the attempt key `inquiry_follow_up:2:<opportunityId>` is unique, so a person is nudged at most once, ever. */
export async function sweepFollowUps(d: FollowUpDeps, o: { limit?: number } = {}): Promise<FollowUpSweep> {
  const { db } = d;
  const now = (d.now ?? Date.now)();
  const limit = o.limit ?? 20;
  const live = await (d.followUpFlagOn ? d.followUpFlagOn() : Promise.resolve(false)).catch(() => false); // fail closed: unknown = off
  const out: FollowUpSweep = { considered: 0, created: 0, cancelled: 0, waiting: 0, dryRunOnly: !live };
  const paused = new Set((await db.growthService.findMany({ where: { status: "paused" }, select: { workspaceId: true } })).map((s) => s.workspaceId));
  const firsts = await db.growthActionAttempt.findMany({
    where: {
      workflow: INQUIRY_WORKFLOW,
      state: { in: ["sent", "confirmed"] },
      mode: "live",
      sentAt: { gte: new Date(now - FOLLOW_UP_GIVE_UP_MS - 86_400_000), lt: new Date(now - FOLLOW_UP_AFTER_MS + 60_000) },
      opportunity: { is: { mergedIntoId: null, attempts: { none: { workflow: FOLLOW_UP_WORKFLOW } } } },
    },
    orderBy: { sentAt: "asc" }, take: limit * 2, include: { opportunity: true },
  });
  const policyCache = new Map<string, Awaited<ReturnType<typeof activeStanding>>>();
  const briefCache = new Map<string, { brief: ReturnType<typeof parseBrief>; name: string }>();
  for (const first of firsts) {
    if (out.created >= limit) break;
    const opp = first.opportunityId ? first.opportunity : null;
    if (!opp || !first.sentAt || opp.mergedIntoId) continue;
    const key = followUpKey(opp.id);
    if (await db.growthActionAttempt.findUnique({ where: { idempotencyKey: key }, select: { id: true } })) continue;
    out.considered++;
    const sentAt = first.sentAt.getTime();
    let policy = policyCache.get(opp.workspaceId);
    if (policy === undefined) {
      policy = await activeStanding(db, opp.workspaceId, FOLLOW_UP_WORKFLOW);
      policyCache.set(opp.workspaceId, policy);
    }
    // Off = dry run, and only where an owner already granted a standing follow-up rule (otherwise no noise for owners).
    if (!live && !policy) continue;
    const group = await personGroup(db, opp.id);
    const email = normaliseEmail(opp.contactEmail);
    const [suppressed, paid] = await Promise.all([
      email ? db.growthOpportunity.findFirst({ where: { workspaceId: opp.workspaceId, contactEmail: opp.contactEmail!.toLowerCase(), consent: "opted_out" }, select: { id: true } }) : null,
      email ? db.growthPayment.findFirst({ where: { workspaceId: opp.workspaceId, mode: "live", customerEmail: opp.contactEmail!.toLowerCase(), occurredAt: { gte: first.sentAt } }, select: { id: true } }) : null,
    ]);
    const state = followUpState({
      now, firstReplySentAt: sentAt, firstReplyMode: first.mode, paused: paused.has(opp.workspaceId),
      opportunity: { mode: opp.mode, stage: opp.stage, consent: opp.consent, contactEmail: opp.contactEmail, outcome: opp.outcome, mergedIntoId: opp.mergedIntoId },
      suppressed: Boolean(suppressed) || group.optedOut, paidSinceFirstReply: Boolean(paid),
      // They wrote in again after our reply (same person, any source), or an earlier group member already progressed.
      personActiveSinceFirstReply: group.rows.some((r) => r.id !== opp.id && r.receivedAt.getTime() > sentAt && r.mode === "live"),
      groupStages: group.stages,
    });
    if (state.status === "wait") { out.waiting++; continue; }
    if (state.status === "cancel") {
      if (await cancel(db, opp.workspaceId, opp.id, first.id, key, state.reason, now)) out.cancelled++;
      continue;
    }
    // Due. Quiet hours: wait for the next tick (the gate re-checks at send time and would otherwise ask the owner).
    const quiet = policy ? quietHoursSchema.safeParse(policy.quietHours) : null;
    if (policy && quiet?.success && inPolicyQuietHours(now, quiet.data)) { out.waiting++; continue; }
    let meta = briefCache.get(opp.workspaceId);
    if (!meta) {
      const service = await db.growthService.findUnique({ where: { workspaceId: opp.workspaceId }, select: { brief: true } });
      const brief = parseBrief(service?.brief);
      const name = await businessName(db, opp.workspaceId, brief);
      meta = { brief, name };
      briefCache.set(opp.workspaceId, meta);
    }
    const payload = followUpDraft(meta.name, meta.brief, oppAsNormalized(opp));
    try {
      const a = await db.growthActionAttempt.create({
        data: {
          workspaceId: opp.workspaceId, opportunityId: opp.id, workflow: FOLLOW_UP_WORKFLOW, channel: "email", recipient: opp.contactEmail, state: "drafted", payload, payloadHash: payloadHash(payload, opp.contactEmail),
          idempotencyKey: key, policyId: policy?.id ?? null, policyVersion: policy?.version ?? null,
          evidence: asRecord({ step: 2, firstAttemptId: first.id, firstReplySentAt: sentAt, opportunity: { id: opp.id, source: opp.source, occurredAt: opp.occurredAt.toISOString(), mode: opp.mode, consent: opp.consent }, draftedBy: "fixed follow-up template" }),
        },
      });
      out.created++;
      await dispatchAttempt(d, a.id);
    } catch (e) {
      if (!isUniqueViolation(e)) console.error("[owner-growth] follow-up failed", opp.id, e instanceof Error ? e.message : e);
    }
  }
  return out;
}

/** A cancelled follow-up is stored as a terminal, denied attempt so it is never reconsidered (and the reason is on record). No owner noise. */
async function cancel(db: FollowUpDb, workspaceId: string, opportunityId: string, firstId: string, key: string, reason: FollowUpSkip, now: number): Promise<boolean> {
  try {
    await db.growthActionAttempt.create({
      data: { workspaceId, opportunityId, workflow: FOLLOW_UP_WORKFLOW, channel: "email", state: "denied", decision: "deny", decisionReasons: [`follow_up_${reason}`], payload: {}, payloadHash: "cancelled", idempotencyKey: key,
        evidence: asRecord({ step: 2, firstAttemptId: firstId, cancelledAt: now, reason }) },
    });
    return true;
  } catch (e) {
    if (isUniqueViolation(e)) return false;
    throw e;
  }
}

/** Attempt states that mean the person has already had (or may have had) the follow-up. */
export const FOLLOW_UP_REACHED = REACHED_STATES;
