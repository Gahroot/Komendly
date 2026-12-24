// The real CaptainStore over the engine's Prisma client. Read-only towards Meta (GET through GraphClient); every write is a
// Komendly row. finishTurn and postFollowup are compare-and-set so a retried job, a second replica or a loop tick can't
// double-post.
import { billTo, withHome } from "../../../src/lib/ads/client-workspaces";
import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { CAPTAIN_FOLLOWUP_EVENT, CAPTAIN_MEMORY_EVENT, CAPTAIN_TURN_JOB_TYPE, CaptainTurnPayloadSchema } from "../../../src/lib/captain/contracts";
import { GraphClient } from "../../../src/lib/ads/meta/core/graph-publisher";
import { LEAD_STATUS_EVENT } from "../../../src/lib/ads/running/lead-inbox";
import { STUDIO_TURN_JOB_TYPE, studioDeliveredTurns } from "../../../src/lib/studio/contracts";
import type { Db } from "../db";
import { errMsg } from "../log";
import { workspaceToken } from "../jobs/publish-meta";
import { startWeeklyRun } from "../jobs/weekly";
import { briefIsOwn, ownBusiness, ownRunWhere, siteFacts, type OwnBusiness } from "./own-business";
import {
  EDIT_INFLIGHT_WINDOW_MS, EDIT_JOB_PRIORITY, EDIT_JOB_TYPE, EDIT_PASS_DAYS, EDIT_PASS_NOTE, EDIT_RATE, AdEditPatchSchema, EditJobResultSchema, buildEditJobPayload, mapEditJob,
} from "../../../src/lib/ads/edit-contract";
import {
  CONVERT_DAILY_LIMIT_PER_WORKSPACE, CONVERT_ERROR_TEXT, CONVERT_INFLIGHT_WINDOW_MS, CONVERT_JOB_PRIORITY, CONVERT_JOB_TYPE, CONVERT_PASS_LIMIT, CONVERT_PASS_PERIOD_DAYS, ConvertJobResultSchema,
  buildConvertJobPayload, mapConvertJob,
} from "../../../src/lib/ads/convert-contract";
import { decideEditAccess } from "../../../src/lib/ads/edit-access-rule";
import { EDITOR_PASS_REFUNDED_NOTE } from "../../../src/lib/ads/billing-config";
import { checkReadiness, readAccountInfo, suggestGeo } from "../../../src/lib/ads/google/core/ops";
import { readGoogleLive } from "../../../src/lib/ads/google/core/live";
import { workspaceGoogle } from "../jobs/google-auth";
import type { AdEditProgress, CaptainHomeRow, CaptainStore, CreativeRow, GoogleCampaignRow } from "./store";

const NEWEST = [{ createdAt: "desc" as const }, { id: "desc" as const }];
const OPEN = ["queued", "streaming"];
const PRIORITY = { paid: 10, trial: 0 } as const; // src/lib/ads/run.ts PRIORITY (that file imports node crypto + web code)
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const PREVIEWABLE = (mime: string) => mime.startsWith("image/");

type AdWithAssets = { id: string; runId: string; headline: string; body: string | null; kind: string; status: string; createdAt: Date; visualBrief: unknown; assets: Array<{ id: string; ratio: string; mime: string }> };
/** Ids in the ad's edit history, oldest first. */
const editIds = (visualBrief: unknown): string[] => {
  const edits = (visualBrief as { edits?: unknown } | null)?.edits;
  return Array.isArray(edits) ? edits.flatMap((e) => (typeof (e as { id?: unknown } | null)?.id === "string" ? [(e as { id: string }).id] : [])) : [];
};
function creativeRow(a: AdWithAssets): CreativeRow {
  const img = a.assets.find((x) => x.ratio === "poster") ?? a.assets.find((x) => PREVIEWABLE(x.mime));
  return { id: a.id, runId: a.runId, headline: a.headline, body: a.body, kind: a.kind, status: a.status, createdAt: a.createdAt, previewAssetId: img?.id ?? null, version: editIds(a.visualBrief).at(-1) ?? null };
}
const adSelect = { id: true, runId: true, headline: true, body: true, kind: true, status: true, createdAt: true, visualBrief: true, assets: { select: { id: true, ratio: true, mime: true } } } as const;

/** Captain's video brief marker on the studio user message (attachments without uploadId are ignored by the studio turn). */
interface BriefMarker { captainBriefFor: string; assistantMessageId?: string }
const briefMarker = (attachments: unknown, byMessageId: string): BriefMarker | null => {
  if (!Array.isArray(attachments)) return null;
  for (const a of attachments) if (a && typeof a === "object" && (a as BriefMarker).captainBriefFor === byMessageId) return a as BriefMarker;
  return null;
};

const jobSelect = { id: true, payload: true, status: true, attempts: true, maxAttempts: true, result: true } as const;
const progress = (v: { state: string; error?: string }): AdEditProgress =>
  v.state === "done" ? { state: "done" } : v.state === "failed" ? { state: "failed", ...(v.error ? { error: v.error } : {}) } : { state: "working" };
const DAY = 86_400_000;
type JobTx = Pick<Prisma.TransactionClient, "adJob">;

/** Is another job of this type still changing the ad? (src/lib/ads/edit-server.ts and convert-server.ts use the same rule.) */
async function inFlight(tx: JobTx, adId: string, type: string, windowMs: number, finished: (result: unknown) => boolean): Promise<boolean> {
  const jobs = await tx.adJob.findMany({
    where: { adId, type, status: { in: ["queued", "running", "failed"] }, createdAt: { gte: new Date(Date.now() - windowMs) } }, orderBy: { createdAt: "desc" }, take: 5, select: jobSelect,
  });
  return jobs.some((j) => j.status !== "failed" || (!finished(j.result) && j.attempts < j.maxAttempts));
}
const editing = (tx: JobTx, adId: string) => inFlight(tx, adId, EDIT_JOB_TYPE, EDIT_INFLIGHT_WINDOW_MS, (r) => EditJobResultSchema.safeParse(r).success);
const converting = (tx: JobTx, adId: string) => inFlight(tx, adId, CONVERT_JOB_TYPE, CONVERT_INFLIGHT_WINDOW_MS, (r) => ConvertJobResultSchema.safeParse(r).success);

async function editPassOf(db: Pick<Prisma.TransactionClient, "creditLedger" | "adsWorkspace">, workspaceId: string, now: Date) {
  const rows = await db.creditLedger.findMany({
    where: { workspaceId: await billTo(db, workspaceId), note: { in: [EDIT_PASS_NOTE, EDITOR_PASS_REFUNDED_NOTE] }, createdAt: { gte: new Date(now.getTime() - EDIT_PASS_DAYS * DAY) } },
    orderBy: { createdAt: "desc" }, select: { note: true, createdAt: true },
  });
  return { boughtAt: rows.find((r) => r.note === EDIT_PASS_NOTE)?.createdAt ?? null, refundedAt: rows.find((r) => r.note === EDITOR_PASS_REFUNDED_NOTE)?.createdAt ?? null };
}

export function prismaCaptainStore(db: Db, o: { graphVersion?: string } = {}): CaptainStore {
  const ownCache = new Map<string, Promise<OwnBusiness | null>>();
  const getOwn = (workspaceId: string): Promise<OwnBusiness | null> => {
    let p = ownCache.get(workspaceId);
    if (!p) {
      p = ownBusiness(db, workspaceId).catch((err) => { ownCache.delete(workspaceId); throw err; });
      ownCache.set(workspaceId, p);
    }
    return p;
  };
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
      const ws = await db.adsWorkspace.findUnique({
        where: { id: workspaceId },
        select: { parentWorkspaceId: true, id: true, name: true, ownerId: true, adsPlan: true, subscriptionStatus: true, suspendedAt: true, unlimitedUntil: true, creditBalance: true, studioFreeVideos: true, currentPeriodEnd: true },
      });
      return ws ? withHome(db, ws) : null;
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
      if (e.name === CAPTAIN_MEMORY_EVENT) ownCache.delete(e.workspaceId);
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
      const own = await getOwn(workspaceId);
      if (!own) return null;
      const b = own.brand;
      return { name: b?.name ?? null, url: b?.landingPage || b?.url || `https://${own.domain}`, mainOffer: b?.mainOffer ?? null, audience: b?.audience ?? null, voice: b?.voice ?? null, domain: own.domain, source: own.source, facts: siteFacts(b?.facts), readAt: b?.updatedAt ?? null };
    },
    async growthBrief(workspaceId) {
      const g = await db.growthService.findUnique({ where: { workspaceId }, select: { brief: true, briefConfirmedAt: true, brandProfileId: true } });
      if (!g) return null;
      const b = g.brandProfileId ? await db.brandProfile.findFirst({ where: { id: g.brandProfileId, workspaceId }, select: { domain: true } }) : null;
      return briefIsOwn(b?.domain ?? null, await getOwn(workspaceId)) ? { brief: g.brief, confirmed: !!g.briefConfirmedAt } : null;
    },
    async creative(workspaceId, q) {
      const run = q.ownOnly === false ? { kind: { not: "gift" } } : ownRunWhere(await getOwn(workspaceId));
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

    newId() {
      return `c${Date.now().toString(36)}${randomBytes(9).toString("hex")}`;
    },
    async editableAd(workspaceId, adId) {
      const a = await db.ad.findFirst({ where: { id: adId, workspaceId }, select: { id: true, runId: true, kind: true, status: true, visualBrief: true } });
      return a ? { ...a, hasEdits: editIds(a.visualBrief).length > 0 } : null;
    },
    async editPass(workspaceId, now) {
      return editPassOf(db, workspaceId, now);
    },
    async queueEdit(workspaceId, e) {
      const patch = e.patch === null ? null : AdEditPatchSchema.parse(e.patch);
      // No baseEditId: chat edits apply to the ad as it is now (the job still refuses what the layout can't do).
      const payload = patch ? buildEditJobPayload({ adId: e.adId, editId: e.editId, requestedBy: e.requestedBy, patch }) : buildEditJobPayload({ adId: e.adId, editId: e.editId, requestedBy: e.requestedBy, undo: true });
      return db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"edit:" + e.adId}))`;
        if (await tx.adJob.findFirst({ where: { adId: e.adId, type: EDIT_JOB_TYPE, payload: { path: ["editId"], equals: e.editId } }, select: { id: true } })) return { ok: true as const };
        if ((await editing(tx, e.adId)) || (await converting(tx, e.adId))) return { ok: false as const, busy: true, reason: "This ad is still being changed. Try again when that's finished." };
        const recent = await tx.adJob.count({ where: { workspaceId, type: EDIT_JOB_TYPE, createdAt: { gte: new Date(Date.now() - EDIT_RATE.windowSeconds * 1000) } } });
        if (recent >= EDIT_RATE.limit) return { ok: false as const, busy: false, reason: "That's a lot of ad changes in a short time. Try again in a little while." };
        await tx.adJob.create({ data: { type: EDIT_JOB_TYPE, runId: e.runId, adId: e.adId, workspaceId, payload: json(payload), priority: EDIT_JOB_PRIORITY, maxAttempts: 2 } });
        return { ok: true as const };
      });
    },
    async queueConvert(workspaceId, e) {
      const payload = buildConvertJobPayload({ adId: e.adId, convertId: e.convertId!, requestedBy: e.requestedBy });
      return db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"convert:" + e.adId}))`;
        if ((await converting(tx, e.adId)) || (await editing(tx, e.adId))) return { ok: false as const, busy: true, reason: CONVERT_ERROR_TEXT.busy };
        const since = (ms: number) => tx.adJob.count({ where: { type: CONVERT_JOB_TYPE, workspaceId, createdAt: { gte: new Date(Date.now() - ms) } } });
        if ((await since(DAY)) >= CONVERT_DAILY_LIMIT_PER_WORKSPACE) return { ok: false as const, busy: false, reason: CONVERT_ERROR_TEXT.daily_limit };
        const ws = await withHome(tx, await tx.adsWorkspace.findUniqueOrThrow({ where: { id: workspaceId } }));
        const pass = await editPassOf(tx, ws.parentWorkspaceId ?? ws.id, new Date());
        const access = decideEditAccess({ workspace: ws, passBoughtAt: pass.boughtAt, passRefundedAt: pass.refundedAt });
        if (access.reason === "pass" && (await since(CONVERT_PASS_PERIOD_DAYS * DAY)) >= CONVERT_PASS_LIMIT) return { ok: false as const, busy: false, reason: CONVERT_ERROR_TEXT.pass_limit };
        await tx.adJob.create({ data: { type: CONVERT_JOB_TYPE, runId: e.runId, adId: e.adId, workspaceId, payload: json(payload), priority: CONVERT_JOB_PRIORITY, maxAttempts: 2 } });
        return { ok: true as const };
      });
    },
    async editState(workspaceId, adId, editId) {
      const j = await db.adJob.findFirst({ where: { workspaceId, adId, type: EDIT_JOB_TYPE, payload: { path: ["editId"], equals: editId } }, orderBy: { createdAt: "desc" }, select: jobSelect });
      return j ? progress(mapEditJob(j)) : null;
    },
    async convertState(workspaceId, adId, convertId) {
      const j = await db.adJob.findFirst({ where: { workspaceId, adId, type: CONVERT_JOB_TYPE, payload: { path: ["convertId"], equals: convertId } }, orderBy: { createdAt: "desc" }, select: jobSelect });
      return j ? progress(mapConvertJob(j)) : { state: "failed", error: CONVERT_ERROR_TEXT.erase_failed };
    },

    async google(workspaceId) {
      const row = await db.googleAdsConnection.findUnique({ where: { workspaceId } });
      if (!row) return { connected: false, reason: "Google Ads isn't connected yet." };
      if (!row.customerId) return { connected: false, reason: "Pick which Google Ads account to use first." };
      let g: Awaited<ReturnType<typeof workspaceGoogle>>;
      try { g = await workspaceGoogle(db, workspaceId, process.env, row); } catch { return { connected: false, reason: "The Google sign-in expired. Please connect Google Ads again." }; }
      const customerId = row.customerId;
      const info = row.currency ? null : await readAccountInfo(g.client, customerId).catch(() => null);
      // Saved only while this is still the connected account; the approve step compares the card with the saved currency.
      if (info) await db.googleAdsConnection.updateMany({ where: { workspaceId, customerId, currency: null }, data: { currency: info.currency, accountName: row.accountName ?? info.accountName, timeZone: row.timeZone ?? info.timeZone } });
      return {
        connected: true, customerId, accountName: row.accountName ?? info?.accountName ?? null, currency: row.currency ?? info?.currency ?? null,
        readiness: () => checkReadiness(g.auth, customerId, row.loginCustomerId ?? undefined),
        geo: (q) => suggestGeo(g.auth, q),
        live: (resources, signal) => readGoogleLive(g.client, customerId, resources, signal),
      };
    },
    async googleCampaigns(workspaceId) {
      const rows = await db.googlePublish.findMany({ where: { workspaceId }, orderBy: NEWEST, take: 100 });
      return rows.map((r): GoogleCampaignRow => {
        const m = r.metrics as Partial<NonNullable<GoogleCampaignRow["metrics"]>> | null;
        const metrics = m && typeof m.cost === "number" && typeof m.impressions === "number" && typeof m.clicks === "number" && typeof m.conversions === "number"
          ? { cost: m.cost, impressions: m.impressions, clicks: m.clicks, conversions: m.conversions, currency: typeof m.currency === "string" ? m.currency : "USD", since: String(m.since ?? "").slice(0, 10) } : null;
        return {
          id: r.id, runId: r.runId, jobId: r.jobId, kind: r.kind, status: r.status, error: r.error, customerId: r.customerId, campaignName: r.campaignName, campaignResource: r.campaignResource,
          serving: r.serving, policy: r.policy, policyIssues: Array.isArray(r.policyIssues) ? r.policyIssues.filter((x): x is string => typeof x === "string") : [], metrics,
        };
      });
    },
    async googleHostRun(workspaceId) {
      const own = ownRunWhere(await getOwn(workspaceId)) as Prisma.AdRunWhereInput;
      const run = await db.adRun.findFirst({
        where: { AND: [{ workspaceId, status: { in: ["completed", "partial"] } }, own] }, orderBy: NEWEST,
        select: { id: true, ads: { where: { status: "ready" }, orderBy: { index: "asc" }, select: { id: true, qcReport: true } } },
      });
      if (!run) return null;
      return { runId: run.id, adId: run.ads.find((a) => (a.qcReport as { pass?: unknown } | null)?.pass === true)?.id ?? null };
    },
    async jobState(jobId) {
      const j = await db.adJob.findUnique({ where: { id: jobId }, select: { status: true, payload: true, attempts: true, maxAttempts: true } });
      // A failed row with tries left is about to run again.
      return j ? { status: j.status === "failed" && j.attempts < j.maxAttempts ? "running" : j.status, payload: (j.payload ?? {}) as Record<string, unknown> } : null;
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
      const m = await db.studioMessage.findUnique({ where: { id: messageId }, select: { status: true, sessionId: true, createdAt: true } });
      if (!m) return null;
      const newer = await db.studioMessage.findFirst({ where: { sessionId: m.sessionId, role: "assistant", createdAt: { gt: m.createdAt } }, select: { id: true } });
      return { status: m.status, sessionId: m.sessionId, newerReply: Boolean(newer) };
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
        FROM "StudioSession" s JOIN "AdsWorkspace" w ON w.id = s."workspaceId" JOIN "AdsWorkspace" h ON h.id = COALESCE(w."parentWorkspaceId", w.id)
        WHERE s."archivedAt" IS NULL AND s."userId" = w."ownerId" AND w."suspendedAt" IS NULL AND h."suspendedAt" IS NULL
          AND h."subscriptionStatus" IN ('active', 'trialing', 'past_due')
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
