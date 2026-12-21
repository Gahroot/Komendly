// The real CaptainStore over the engine's Prisma client. Read-only towards Meta (GET through GraphClient); every write is a
// Komendly row. finishTurn and postFollowup are compare-and-set so a retried job, a second replica or a loop tick can't
// double-post.
import type { Prisma } from "@prisma/client";
import { CAPTAIN_FOLLOWUP_EVENT, CAPTAIN_TURN_JOB_TYPE, CaptainTurnPayloadSchema } from "../../../src/lib/captain/contracts";
import { GraphClient } from "../../../src/lib/ads/meta/core/graph-publisher";
import { LEAD_STATUS_EVENT } from "../../../src/lib/ads/running/lead-inbox";
import { STUDIO_TURN_JOB_TYPE, studioDeliveredTurns } from "../../../src/lib/studio/contracts";
import type { Db } from "../db";
import { errMsg } from "../log";
import { workspaceToken } from "../jobs/publish-meta";
import { startWeeklyRun } from "../jobs/weekly";
import { ownBusiness, ownRunWhere } from "./own-business";
import type { CaptainHomeRow, CaptainStore, CreativeRow } from "./store";

const NEWEST = [{ createdAt: "desc" as const }, { id: "desc" as const }];
const OPEN = ["queued", "streaming"];
const PRIORITY = { paid: 10, trial: 0 } as const; // src/lib/ads/run.ts PRIORITY (that file imports node crypto + web code)
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const PREVIEWABLE = (mime: string) => mime.startsWith("image/");

type AdWithAssets = { id: string; runId: string; headline: string; body: string | null; kind: string; status: string; createdAt: Date; assets: Array<{ id: string; ratio: string; mime: string }> };
function creativeRow(a: AdWithAssets): CreativeRow {
  const img = a.assets.find((x) => x.ratio === "poster") ?? a.assets.find((x) => PREVIEWABLE(x.mime));
  return { id: a.id, runId: a.runId, headline: a.headline, body: a.body, kind: a.kind, status: a.status, createdAt: a.createdAt, previewAssetId: img?.id ?? null };
}
const adSelect = { id: true, runId: true, headline: true, body: true, kind: true, status: true, createdAt: true, assets: { select: { id: true, ratio: true, mime: true } } } as const;

/** Captain's video brief marker on the studio user message (attachments without uploadId are ignored by the studio turn). */
interface BriefMarker { captainBriefFor: string; assistantMessageId?: string }
const briefMarker = (attachments: unknown, byMessageId: string): BriefMarker | null => {
  if (!Array.isArray(attachments)) return null;
  for (const a of attachments) if (a && typeof a === "object" && (a as BriefMarker).captainBriefFor === byMessageId) return a as BriefMarker;
  return null;
};

export function prismaCaptainStore(db: Db, o: { graphVersion?: string } = {}): CaptainStore {
  return {
    async session(id) {
      return db.studioSession.findUnique({ where: { id }, select: { id: true, workspaceId: true, userId: true, status: true, archivedAt: true } });
    },
    async message(id) {
      return db.studioMessage.findUnique({ where: { id }, select: { id: true, sessionId: true, role: true, content: true, status: true, createdAt: true } });
    },
    async startTurn({ sessionId, assistantMessageId, jobId }) {
      const r = await db.studioMessage.updateMany({ where: { id: assistantMessageId, sessionId, status: { in: OPEN } }, data: { status: "streaming", jobId } });
      if (r.count !== 1) return false;
      await db.studioSession.update({ where: { id: sessionId }, data: { status: "working", lastActivityAt: new Date() } });
      return true;
    },
    async countEvents(messageId, types) {
      return db.studioEvent.count({ where: { messageId, type: { in: [...types] } } });
    },
    async writeEvents(sessionId, messageId, rows) {
      if (!rows.length) return;
      await db.studioEvent.createMany({ data: rows.map((r) => ({ sessionId, messageId, type: r.type, data: json(r.data) })) });
    },
    async finishTurn({ sessionId, assistantMessageId, status, content, attachments, error }) {
      return db.$transaction(async (tx) => {
        const r = await tx.studioMessage.updateMany({
          where: { id: assistantMessageId, sessionId, status: { in: OPEN } },
          data: { status, content, attachments: json(attachments), error: error ?? null },
        });
        if (r.count !== 1) return false;
        const latest = await tx.studioMessage.findFirst({ where: { sessionId, role: "assistant" }, orderBy: NEWEST, select: { id: true } });
        // A delegated video turn queued after this reply owns the session status; otherwise the chat is free again.
        if (!latest || latest.id === assistantMessageId) await tx.studioSession.update({ where: { id: sessionId }, data: { status: "idle", lastActivityAt: new Date() } });
        else await tx.studioSession.update({ where: { id: sessionId }, data: { lastActivityAt: new Date() } });
        return true;
      });
    },
    async recentMessages(sessionId, before, limit) {
      const rows = await db.studioMessage.findMany({ where: { sessionId, createdAt: { lt: before } }, orderBy: NEWEST, take: limit, select: { role: true, content: true, status: true } });
      return rows.reverse();
    },

    async workspace(workspaceId) {
      return db.adsWorkspace.findUnique({
        where: { id: workspaceId },
        select: { id: true, name: true, ownerId: true, adsPlan: true, subscriptionStatus: true, suspendedAt: true, unlimitedUntil: true, creditBalance: true, studioFreeVideos: true, currentPeriodEnd: true },
      });
    },
    async flag(key) {
      return (await db.adsFeatureFlag.findUnique({ where: { key }, select: { enabled: true } }))?.enabled ?? null;
    },
    async events(workspaceId, names, q = {}) {
      return db.adsEvent.findMany({
        where: { workspaceId, name: { in: [...names] }, ...(q.since ? { createdAt: { gte: q.since } } : {}) },
        orderBy: NEWEST, take: q.take ?? 200, select: { id: true, name: true, workspaceId: true, userId: true, props: true, createdAt: true },
      });
    },
    async event(id) {
      return db.adsEvent.findUnique({ where: { id }, select: { id: true, name: true, workspaceId: true, userId: true, props: true, createdAt: true } });
    },
    async addEvent(e) {
      return (await db.adsEvent.create({ data: { workspaceId: e.workspaceId, userId: e.userId, name: e.name, props: json(e.props) }, select: { id: true } })).id;
    },

    async meta(workspaceId, now) {
      const conn = await db.metaConnection.findUnique({ where: { workspaceId }, select: { adAccountId: true } });
      if (!conn) return { connected: false, needsReconnect: false, reason: "Meta isn't connected" };
      try {
        const token = await workspaceToken(db, workspaceId, now.getTime());
        const graph = new GraphClient({ accessToken: token.accessToken, version: o.graphVersion ?? (process.env.META_GRAPH_VERSION || "v25.0") });
        return { connected: true, adAccountId: conn.adAccountId, graph };
      } catch (e) {
        return { connected: false, needsReconnect: true, reason: errMsg(e).slice(0, 200) };
      }
    },
    async mandate(workspaceId) {
      return db.marketingMandate.findUnique({ where: { workspaceId }, select: { status: true, state: true, stateReason: true, monthlyLimitMinor: true, currency: true, campaignId: true, adAccountId: true } });
    },
    async delegations(workspaceId) {
      return db.marketingDelegation.findMany({ where: { workspaceId }, select: { metaCampaignId: true, status: true }, orderBy: { createdAt: "desc" }, take: 50 });
    },
    async autopilotTimezone(workspaceId) {
      return (await db.adsAutopilot.findUnique({ where: { workspaceId }, select: { timezone: true } }))?.timezone ?? null;
    },

    async leads(workspaceId, q) {
      return db.metaLead.findMany({
        where: { workspaceId, deletedAt: null, receivedAt: { gte: q.from, lte: q.to } },
        orderBy: { receivedAt: "desc" }, take: q.take, select: { id: true, name: true, metaAdId: true, receivedAt: true },
      });
    },
    async lead(workspaceId, leadId) {
      return db.metaLead.findFirst({ where: { id: leadId, workspaceId, deletedAt: null }, select: { id: true, metaAdId: true } });
    },
    async leadStatusEvents(workspaceId, since) {
      return db.adsEvent.findMany({ where: { workspaceId, name: LEAD_STATUS_EVENT, createdAt: { gte: since } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { createdAt: true, props: true } });
    },
    async leadEvidence(workspaceId, from, to) {
      // Same reads as engine/src/jobs/lead-evidence.ts, for every ad of the workspace.
      const leads = await db.metaLead.findMany({ where: { workspaceId, deletedAt: null, receivedAt: { gte: from, lte: to } }, select: { id: true, leadgenId: true, metaAdId: true, receivedAt: true } });
      if (!leads.length) return { leads, events: [], opportunities: [] };
      const [events, opportunities] = await Promise.all([
        db.adsEvent.findMany({ where: { workspaceId, name: LEAD_STATUS_EVENT, createdAt: { gte: from, lte: to } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { createdAt: true, props: true } }),
        db.growthOpportunity.findMany({ where: { workspaceId, mode: "live", source: "meta_lead", sourceObjectId: { in: leads.map((l) => l.leadgenId) } },
          select: { sourceObjectId: true, mergedIntoId: true, stage: true, outcome: true, outcomeEvidence: true,
            payments: { where: { workspaceId, mode: "live", link: "reference", occurredAt: { lte: to } }, select: { link: true, status: true, amountMinor: true, refundedMinor: true, occurredAt: true } } } }),
      ]);
      return { leads, events, opportunities: opportunities.map((x) => ({ ...x, sourceObjectId: x.sourceObjectId ?? "" })) };
    },
    async brand(workspaceId) {
      const own = await ownBusiness(db, workspaceId);
      if (!own) return null;
      const b = own.brand;
      return { name: b?.name ?? null, url: b?.landingPage || b?.url || `https://${own.domain}`, mainOffer: b?.mainOffer ?? null, audience: b?.audience ?? null, voice: b?.voice ?? null, domain: own.domain, source: own.source };
    },
    async growthBrief(workspaceId) {
      const g = await db.growthService.findUnique({ where: { workspaceId }, select: { brief: true, briefConfirmedAt: true } });
      return g ? { brief: g.brief, confirmed: !!g.briefConfirmedAt } : null;
    },
    async creative(workspaceId, q) {
      const run = q.ownOnly === false ? { kind: { not: "gift" } } : ownRunWhere(await ownBusiness(db, workspaceId));
      const ads = await db.ad.findMany({ where: { workspaceId, createdAt: { gte: q.since }, run: run as Prisma.AdRunWhereInput }, orderBy: [{ createdAt: "desc" }, { index: "asc" }], take: q.take, select: adSelect });
      return ads.map(creativeRow);
    },
    async adById(workspaceId, adId) {
      const a = await db.ad.findFirst({ where: { id: adId, workspaceId }, select: adSelect });
      return a ? creativeRow(a) : null;
    },
    async readyAdIds(workspaceId, ids) {
      if (!ids.length) return [];
      return (await db.ad.findMany({ where: { workspaceId, id: { in: [...ids] }, status: "ready" }, select: { id: true } })).map((a) => a.id);
    },
    async marketingActions(workspaceId, since) {
      return db.marketingAction.findMany({ where: { workspaceId, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 40, select: { createdAt: true, role: true, kind: true, summary: true, outcome: true } });
    },

    async studioGate(sessionId) {
      const [s, renders] = await Promise.all([
        db.studioSession.findUnique({ where: { id: sessionId }, select: { freeVideo: true, autopilotWeek: true } }),
        db.studioRender.findMany({ where: { sessionId }, select: { messageId: true } }),
      ]);
      return { priorRenders: studioDeliveredTurns(renders), sessionFree: !!s?.freeVideo, autopilot: s?.autopilotWeek != null };
    },
    async existingVideo(sessionId, byMessageId) {
      const reply = await db.studioMessage.findUnique({ where: { id: byMessageId }, select: { createdAt: true } });
      const msgs = await db.studioMessage.findMany({ where: { sessionId, role: "user", ...(reply ? { createdAt: { gte: reply.createdAt } } : {}) }, select: { attachments: true }, take: 20 });
      for (const m of msgs) {
        const b = briefMarker(m.attachments, byMessageId);
        if (b?.assistantMessageId) return { assistantMessageId: b.assistantMessageId };
      }
      return null;
    },
    async enqueueVideo({ workspaceId, sessionId, brief, byMessageId, paid }) {
      return db.$transaction(async (tx) => {
        // One video per Captain reply, even when two attempts race.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`captain-video:${byMessageId}`}))`;
        const prior = await tx.studioMessage.findMany({ where: { sessionId, role: "user" }, orderBy: NEWEST, take: 20, select: { attachments: true } });
        for (const m of prior) {
          const b = briefMarker(m.attachments, byMessageId);
          if (b?.assistantMessageId) {
            const a = await tx.studioMessage.findUnique({ where: { id: b.assistantMessageId }, select: { jobId: true } });
            return { assistantMessageId: b.assistantMessageId, jobId: a?.jobId ?? "" };
          }
        }
        const user = await tx.studioMessage.create({ data: { sessionId, role: "user", content: brief, attachments: [{ captainBriefFor: byMessageId }], status: "done" } });
        const assistant = await tx.studioMessage.create({ data: { sessionId, role: "assistant", status: "queued" } });
        const job = await tx.adJob.create({ data: {
          type: STUDIO_TURN_JOB_TYPE, workspaceId, payload: { sessionId, userMessageId: user.id, assistantMessageId: assistant.id },
          priority: paid ? PRIORITY.paid : PRIORITY.trial, maxAttempts: 2,
        } });
        await tx.studioMessage.update({ where: { id: assistant.id }, data: { jobId: job.id } });
        await tx.studioMessage.update({ where: { id: user.id }, data: { attachments: [{ captainBriefFor: byMessageId, assistantMessageId: assistant.id }] } });
        await tx.studioSession.update({ where: { id: sessionId }, data: { status: "queued", lastActivityAt: new Date() } });
        return { assistantMessageId: assistant.id, jobId: job.id };
      });
    },
    async startAdsDrop({ workspaceId, ownerId, week, now, focus }) {
      return startWeeklyRun(db, { id: workspaceId, ownerId }, week, now, focus, "owner");
    },

    async followups(since) {
      return db.adsEvent.findMany({
        where: { name: CAPTAIN_FOLLOWUP_EVENT, createdAt: { gte: since } }, orderBy: NEWEST, take: 1000,
        select: { id: true, name: true, workspaceId: true, userId: true, props: true, createdAt: true },
      });
    },
    async run(runId) {
      const r = await db.adRun.findUnique({ where: { id: runId }, select: { status: true, workspaceId: true, ads: { where: { status: "ready" }, orderBy: { index: "asc" }, select: adSelect } } });
      return r ? { status: r.status, workspaceId: r.workspaceId, ads: r.ads.map(creativeRow) } : null;
    },
    async replyStatus(messageId) {
      return db.studioMessage.findUnique({ where: { id: messageId }, select: { status: true, sessionId: true } });
    },
    async postFollowup({ followupId, workspaceId, sessionId, content, attachments, marker }) {
      return db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`captain-followup:${followupId}`}))`;
        const done = await tx.adsEvent.findFirst({ where: { workspaceId, name: CAPTAIN_FOLLOWUP_EVENT, props: { path: ["followupId"], equals: followupId } }, select: { id: true } });
        if (done) return null;
        const s = await tx.studioSession.findUnique({ where: { id: sessionId }, select: { workspaceId: true, status: true, archivedAt: true } });
        if (!s || s.workspaceId !== workspaceId || s.archivedAt || s.status === "queued" || s.status === "working") return null;
        const msg = await tx.studioMessage.create({ data: { sessionId, role: "assistant", content, attachments: json(attachments), status: "done" }, select: { id: true } });
        await tx.studioEvent.create({ data: { sessionId, messageId: msg.id, type: "done", data: { messageId: msg.id } } });
        await tx.studioSession.update({ where: { id: sessionId }, data: { lastActivityAt: new Date() } });
        await tx.adsEvent.create({ data: { workspaceId, userId: null, name: CAPTAIN_FOLLOWUP_EVENT, props: json({ ...marker, followupId, postedMessageId: msg.id }) } });
        return msg.id;
      });
    },

    async captainHomes() {
      // Live subscriptions only (the check-in loop re-checks the plan); a Captain chat = an assistant message with a captain attachment.
      return db.$queryRaw<CaptainHomeRow[]>`
        SELECT DISTINCT ON (s."workspaceId") s.id AS "sessionId", s."workspaceId" AS "workspaceId", s.status AS status, s."lastActivityAt" AS "lastActivityAt"
        FROM "StudioSession" s JOIN "AdsWorkspace" w ON w.id = s."workspaceId"
        WHERE s."archivedAt" IS NULL AND s."userId" = w."ownerId" AND w."suspendedAt" IS NULL
          AND w."subscriptionStatus" IN ('active', 'trialing', 'past_due')
          AND EXISTS (SELECT 1 FROM "StudioMessage" m WHERE m."sessionId" = s.id AND m.role = 'assistant'
            AND jsonb_typeof(m.attachments) = 'array' AND m.attachments @> '[{"captain":{}}]'::jsonb)
        ORDER BY s."workspaceId", s."lastActivityAt" DESC, s.id DESC`;
    },
    async startCheckin({ workspaceId, sessionId, ownerId, kind, ref, now }) {
      return db.$transaction(async (tx) => {
        // One check-in per workspace, kind and ref (ISO week / period end), even when two ticks or replicas race.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`captain-checkin:${workspaceId}:${kind}:${ref}`}))`;
        const done = await tx.adsEvent.findFirst({
          where: { workspaceId, name: CAPTAIN_FOLLOWUP_EVENT, AND: [{ props: { path: ["kind"], equals: kind } }, { props: { path: ["ref"], equals: ref } }] },
          select: { id: true },
        });
        if (done) return { started: false as const, reason: "exists" as const };
        const s = await tx.studioSession.findUnique({ where: { id: sessionId }, select: { workspaceId: true, status: true, archivedAt: true } });
        if (!s || s.workspaceId !== workspaceId || s.archivedAt) return { started: false as const, reason: "gone" as const };
        if (s.status === "queued" || s.status === "working") return { started: false as const, reason: "busy" as const };
        const claimed = await tx.studioSession.updateMany({ where: { id: sessionId, status: { notIn: ["queued", "working"] } }, data: { status: "queued", lastActivityAt: now } });
        if (claimed.count !== 1) return { started: false as const, reason: "busy" as const };
        const assistant = await tx.studioMessage.create({ data: { sessionId, role: "assistant", status: "queued" }, select: { id: true } });
        const followup = await tx.adsEvent.create({
          data: { workspaceId, userId: null, name: CAPTAIN_FOLLOWUP_EVENT, props: json({ kind, sessionId, ref, postedMessageId: assistant.id, at: now.toISOString() }) },
          select: { id: true },
        });
        const payload = CaptainTurnPayloadSchema.parse({ sessionId, assistantMessageId: assistant.id, userId: ownerId, followupId: followup.id });
        const job = await tx.adJob.create({ data: { type: CAPTAIN_TURN_JOB_TYPE, workspaceId, payload, priority: PRIORITY.paid, maxAttempts: 2 }, select: { id: true } });
        await tx.studioMessage.update({ where: { id: assistant.id }, data: { jobId: job.id } });
        return { started: true as const, followupId: followup.id, assistantMessageId: assistant.id, jobId: job.id };
      });
    },
  };
}
