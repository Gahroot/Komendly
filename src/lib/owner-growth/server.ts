// Owner growth service: Prisma/Next glue. Inbound inquiry -> GrowthOpportunity -> AI draft -> enforce() -> send (only
// when allowed AND flag sys_inquiry_reply is on) else needs approval / handoff. Design: docs/product/owner-growth-service.md
import { createHmac, timingSafeEqual } from "node:crypto";
import { Prisma, type AdsWorkspace, type GrowthActionAttempt, type GrowthOpportunity } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { gatewayText } from "@/lib/ai-gateway/client";
import { appBaseUrl, sendAdsMail } from "@/lib/ads/mailer";
import {pilotHistory} from "./pilot-history-server";
import { pilotEligible, validPilotRule } from "./internal-pilot";
import { isPaidWorkspace } from "@/lib/ads/billing-gates";
import { isAdLocked } from "@/lib/ads/bonus-access";
import { AdsHttpError } from "@/lib/ads/workspace";
import type { TeamAccess } from "@/lib/ads/team/server";
import { loadResultsBlock, type ResultsBlock } from "./results-server";
import { providerConnectionsView, type ProviderConnectionsView } from "./providers-server";
import {
  FOLLOW_UP_FLAG, FOLLOW_UP_WORKFLOW, GROWTH_ACTION_KINDS as K, INQUIRY_REPLY_FLAG, KOMENDLY_SITE_SOURCE, INQUIRY_WORKFLOW, OPEN_STATES, parseBrief, briefSchema,
  PILOT_DAILY_LIMIT, PILOT_SCOPE, PILOT_SEND_FLAG, pilotApprovalText, standingApprovalText, standingPolicyInputSchema, quietHoursSchema, stopTriggersSchema, type Brief, ownerPaidSchema, type OwnerProof,
} from "./contracts";
import { REASON_TEXT, type Reason } from "./enforce";
import { followUpApprovalText, FOLLOW_UP_MAX_AGE_MINUTES } from "./followup";
import { normalizeInbound } from "./inbound";
import { briefGaps, milestoneMinutes, proposeBrief, sampleInquiry, type BriefProposal, type MilestoneMinutes } from "./onboarding";
import { z } from "zod";
import { brandRefreshView, ensureBrandRefresh } from "@/lib/ads/brand-refresh-server";
import { domainOf, normalizeUrl } from "@/lib/ads/run";
import { logoUrlFor } from "@/lib/ads/brand-logo";
import { presignGet } from "@/lib/ads/storage";
import type { BrandProfile } from "@prisma/client";
import { inferBusinessType, pickQuotes, safeFontFamily, type Quote, type TypeGuess } from "./dna";
import {
  businessName as pipelineBusinessName, dispatchAttempt as pipelineDispatch, ensureService as pipelineEnsure, feed as pipelineFeed, isUniqueViolation, markMilestone, payloadHash,
  optOut as pipelineOptOut, processOpportunity as pipelineProcess, unmergeOpportunity as pipelineUnmerge, sha256, verifyOptOutToken, who, type OutMail, type PipelineDeps, type SendOutcome, type TextFn,
} from "./pipeline";

const db = prisma;
const isUnique = isUniqueViolation;
const DAY = 86_400_000;
export const MAX_INBOUND_PER_DAY = 200;

// ---------- inbound URL ----------
export function inboundSecret(): string | null {
  return process.env.GROWTH_INBOUND_SECRET?.trim() || process.env.LIFECYCLE_EMAIL_SECRET?.trim() || null;
}
export function inboundToken(workspaceId: string, version: number, secret = inboundSecret()): string | null {
  if (!secret) return null;
  return createHmac("sha256", secret).update(`growth_inbound:v1:${workspaceId}:${version}`).digest("base64url").slice(0, 32);
}
export function verifyInboundToken(workspaceId: string, version: number, token: string, secret = inboundSecret()): boolean {
  const want = inboundToken(workspaceId, version, secret);
  if (!want || token.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(want), Buffer.from(token));
}
export function inboundUrl(origin: string, workspaceId: string, version: number): string | null {
  const t = inboundToken(workspaceId, version);
  return t ? `${appBaseUrl(origin)}/api/ads/inbound/${workspaceId}/${t}` : null;
}





export const ensureService = (workspaceId: string) => pipelineEnsure(db, workspaceId);
const feed = (workspaceId: string, kind: string, summary: string, o: Parameters<typeof pipelineFeed>[4] = {}) => pipelineFeed(db, workspaceId, kind, summary, o);
async function activeStanding(workspaceId: string) {
  return db.growthPolicy.findFirst({ where: { workspaceId, workflow: INQUIRY_WORKFLOW, scope: "standing", status: "active" }, orderBy: { version: "desc" } });
}

// ---------- ingest ----------
export type IngestResult = { status: "accepted" | "duplicate"; opportunityId: string; mode: "live" | "test" };

/** Public endpoint body -> opportunity row. Throws AdsHttpError (401/403/422/429). Processing happens in processOpportunity. */
export async function ingestInbound(workspaceId: string, token: string, body: unknown, now = Date.now(), siteSignature?: string): Promise<IngestResult> {
  const ws = await db.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { id: true, suspendedAt: true, growthService: { select: { inboundKeyVersion: true } } } });
  // Same answer for unknown workspace and bad token: don't leak which workspaces exist.
  const version = ws?.growthService?.inboundKeyVersion ?? 1;
  if (!ws || !verifyInboundToken(workspaceId, version, token)) throw new AdsHttpError(401, "bad_token", "This inbound link isn't valid.");
  if (ws.suspendedAt) throw new AdsHttpError(403, "suspended", "This account is on hold.");
  // The public inbound URL and a caller-supplied source field are NOT proof of origin.
  // Only a server-to-server submission from the website may attest the exact body.
  const trustedSite = verifySiteSubmission(workspaceId, body, siteSignature, now);
  return createOpportunity(workspaceId, body, now, trustedSite);
}

function verifySiteSubmission(workspaceId: string, body: unknown, signature: string | undefined, now: number) {
  const secret = process.env.KOMENDLY_SITE_SIGNING_SECRET?.trim();
  if (!secret || secret.length < 32 || !signature || workspaceId !== process.env.KOMENDLY_INQUIRY_WORKSPACE_ID?.trim()) return false;
  const match = /^(\d{13})\.([a-f0-9]{64})$/.exec(signature);
  if (!match || Math.abs(now - Number(match[1])) > 300_000) return false;
  const expected = createHmac("sha256", secret).update(JSON.stringify(["site-v1", workspaceId, match[1], body])).digest();
  return timingSafeEqual(expected, Buffer.from(match[2], "hex"));
}

/** Normalize + store (deduped on source object id). Callers have already authenticated the workspace. */
async function createOpportunity(workspaceId: string, body: unknown, now: number, trustedSite = false): Promise<IngestResult> {
  const n = normalizeInbound(body, { now, hash: sha256 });
  if (!n.ok) throw new AdsHttpError(422, "invalid", n.error);
  const recent = await db.growthOpportunity.count({ where: { workspaceId, receivedAt: { gte: new Date(now - DAY) } } });
  if (recent >= MAX_INBOUND_PER_DAY) throw new AdsHttpError(429, "rate_limited", "Too many inquiries today for this link.");
  const v = n.value;
  const form = body as { email?: unknown; id?: unknown };
  // Never use an address scraped from the message as the visitor's reply address.
  const attested = trustedSite && v.mode === "live" && v.source === "web_form" && v.consent === "inquiry"
    && typeof form.id === "string" && form.id.trim() && typeof form.email === "string" && form.email.trim().toLowerCase() === v.contactEmail;
  try {
    const opp = await db.growthOpportunity.create({
      data: {
        workspaceId, source: v.source, sourceAccountId: attested ? KOMENDLY_SITE_SOURCE : null, sourceObjectId: v.sourceObjectId, mode: v.mode, consent: v.consent, consentEvidence: v.consent === "inquiry" ? "contacted the business through its inbound form" : "sent by the form",
        contactName: v.contactName, contactEmail: v.contactEmail, contactPhone: v.contactPhone, zip: v.zip, service: v.service, message: v.message,
        details: v.details, occurredAt: new Date(v.occurredAt), receivedAt: new Date(now),
      },
    });
    await feed(workspaceId, K.received, `${v.mode === "test" ? "Test inquiry" : "New inquiry"} from ${who(opp)}${v.service ? ` about ${v.service.slice(0, 60)}` : ""}.`, { dedupeKey: `inq_rx:${opp.id}`, evidence: { opportunityId: opp.id, source: v.source, mode: v.mode } });
    return { status: "accepted", opportunityId: opp.id, mode: v.mode };
  } catch (e) {
    if (!isUnique(e)) throw e;
    const existing = await db.growthOpportunity.findUnique({ where: { workspaceId_source_sourceObjectId: { workspaceId, source: v.source, sourceObjectId: v.sourceObjectId } }, select: { id: true, mode: true } });
    return { status: "duplicate", opportunityId: existing!.id, mode: existing!.mode as "live" | "test" };
  }
}

/** Opt-out link handler (public, token-checked). Returns false for a bad/expired link. */
export async function optOutByToken(token: string): Promise<boolean> {
  const id = verifyOptOutToken(token, inboundSecret());
  if (!id) return false;
  return Boolean(await pipelineOptOut(db, id));
}

// ---------- pipeline wiring (shared with the engine sweep: ./pipeline.ts) ----------
/** AI text through the gateway (owner's Codex subscription via the engine; fails closed -> holding reply). */
const gatewayDraft: TextFn = (req) => gatewayText(req, { purpose: "inquiry_reply", requester: "owner_growth", timeoutMs: 40_000 });

async function webSend(m: OutMail): Promise<SendOutcome> {
  try {
    const r = await sendAdsMail({ to: m.to, subject: m.subject, text: m.text, html: m.html, replyTo: m.replyTo, headers: m.headers });
    return r === "logged" ? { status: "logged" } : { status: "accepted", providerRef: m.headers["Message-ID"] };
  } catch (e) {
    return { status: "uncertain", error: e instanceof Error ? e.message : "send failed" };
  }
}

async function flagOn(key: string): Promise<boolean> {
  return Boolean((await db.adsFeatureFlag.findUnique({ where: { key }, select: { enabled: true } }).catch(() => null))?.enabled);
}

export function webDeps(origin?: string, o: { text?: TextFn; now?: () => number } = {}): PipelineDeps {
  return {
    db, text: o.text ?? gatewayDraft, textLabel: "AI gateway", send: webSend,
    notify: async (m) => { await sendAdsMail(m); },
    sitePilotWorkspace: process.env.KOMENDLY_INQUIRY_WORKSPACE_ID?.trim(),
    flagOn: () => flagOn(INQUIRY_REPLY_FLAG),
    followUpFlagOn: () => flagOn(FOLLOW_UP_FLAG),
    appUrl: appBaseUrl(origin ?? "https://www.komendly.com"), secret: inboundSecret(), now: o.now,
  };
}

/** Draft + gate + (maybe) send for one opportunity. Idempotent. */
export function processOpportunity(opportunityId: string, deps: { text?: TextFn; now?: () => number; origin?: string } = {}) {
  return pipelineProcess(webDeps(deps.origin, deps), opportunityId);
}
export function dispatchAttempt(attemptId: string, o: { origin?: string; now?: () => number } = {}) {
  return pipelineDispatch(webDeps(o.origin, o), attemptId);
}

// ---------- owner actions ----------
const canDecide = (a: TeamAccess) => a.role === "owner" || a.role === "admin";
function requireDecider(a: TeamAccess) {
  if (!canDecide(a)) throw new AdsHttpError(403, "owner_only", "Only the account owner or an admin can approve replies.");
}
function requirePaid(ws: AdsWorkspace) {
  if (!isPaidWorkspace(ws)) throw new AdsHttpError(402, "needs_plan", "Sending replies needs an active plan. Ozzy keeps drafting them meanwhile.");
}

async function ownAttempt(a: TeamAccess, id: string) {
  const row = await db.growthActionAttempt.findFirst({ where: { id, workspaceId: a.workspace.id } });
  if (!row) throw new AdsHttpError(404, "not_found", "Not found.");
  return row;
}

/** Approve (optionally edited) = an exact, single-use policy for exactly that payload, then dispatch through the gate. */
export async function approveAttempt(a: TeamAccess, id: string, edit: { subject?: unknown; text?: unknown } = {}, origin?: string) {
  requireDecider(a);
  requirePaid(a.workspace);
  const row = await ownAttempt(a, id);
  if (row.state !== "needs_approval" && row.state !== "drafted") throw new AdsHttpError(409, "not_pending", "This reply isn't waiting for approval anymore.");
  const cur = row.payload as { subject: string; text: string };
  const subject = typeof edit.subject === "string" && edit.subject.trim() ? edit.subject.trim().slice(0, 160) : cur.subject;
  const text = typeof edit.text === "string" && edit.text.trim() ? edit.text.trim().slice(0, 4000) : cur.text;
  const edited = subject !== cur.subject || text !== cur.text;
  const payload = { subject, text };
  const hash = payloadHash(payload, row.recipient);
  const now = new Date();
  await db.$transaction(async (tx) => {
    const n = await tx.growthActionAttempt.updateMany({ where: { id: row.id, state: row.state }, data: { state: "approved", payload, payloadHash: hash, editedByOwner: row.editedByOwner || edited, approvedAt: now, approvedByUserId: a.user.id } });
    if (n.count !== 1) throw new AdsHttpError(409, "not_pending", "This reply changed. Refresh and try again.");
    await tx.growthPolicy.updateMany({ where: { workspaceId: row.workspaceId, scope: "exact", exactKey: row.idempotencyKey, status: "active" }, data: { status: "superseded" } });
    const last = await tx.growthPolicy.findFirst({ where: { workspaceId: row.workspaceId, workflow: row.workflow, scope: "exact" }, orderBy: { version: "desc" }, select: { version: true } });
    await tx.growthPolicy.create({ data: {
      workspaceId: row.workspaceId, workflow: row.workflow, scope: "exact", version: (last?.version ?? 0) + 1, channel: row.channel, exactKey: row.idempotencyKey, payloadHash: hash,
      expiresAt: new Date(now.getTime() + 7 * DAY), approvalText: `Send this exact ${edited ? "edited " : ""}reply to ${row.recipient}.`, approvedAt: now, approvedByUserId: a.user.id,
    } });
  });
  return dispatchAttempt(row.id, { origin });
}

export async function rejectAttempt(a: TeamAccess, id: string, o: { suppress?: boolean } = {}) {
  requireDecider(a);
  const row = await ownAttempt(a, id);
  if (!(OPEN_STATES as readonly string[]).includes(row.state)) throw new AdsHttpError(409, "not_pending", "This reply isn't waiting anymore.");
  const r = await db.growthActionAttempt.update({ where: { id: row.id }, data: { state: "rejected", approvedByUserId: a.user.id } });
  if (row.opportunityId) await db.growthOpportunity.update({ where: { id: row.opportunityId }, data: { stage: "handed_off", stageAt: new Date(), ...(o.suppress ? { consent: "opted_out", consentEvidence: "owner marked do-not-contact" } : {}) } });
  await feed(row.workspaceId, K.rejected, `You chose not to send the reply to ${row.recipient ?? "this inquiry"}${o.suppress ? " and marked them do-not-contact" : ""}.`, { outcome: "skipped", dedupeKey: `inq_rej:${row.id}` });
  return r;
}

/** Pause: anyone in the workspace. Resume: owner/admin; re-runs queued items through the gate. */
export async function setPaused(a: TeamAccess, paused: boolean, origin?: string) {
  if (!paused) requireDecider(a);
  const svc = await ensureService(a.workspace.id);
  if ((svc.status === "paused") === paused) return svc;
  const updated = await db.growthService.update({ where: { id: svc.id }, data: paused ? { status: "paused", pausedAt: new Date(), pausedByUserId: a.user.id } : { status: "active", pausedAt: null, pausedByUserId: null } });
  await feed(a.workspace.id, paused ? K.paused : K.resumed, paused ? "You paused Ozzy. Nothing queued or new will be sent." : "You turned Ozzy back on.");
  if (!paused) {
    const queued = await db.growthActionAttempt.findMany({ where: { workspaceId: a.workspace.id, state: { in: ["drafted", "approved"] }, providerRef: null }, select: { id: true }, take: 50 });
    for (const q of queued) await dispatchAttempt(q.id, { origin });
  }
  return updated;
}

/** Standing policy (auto-send): human owner only, paid. autoSend false = observe + draft (every reply waits). */
export async function setStandingPolicy(a: TeamAccess, body: unknown) {
  if (a.role !== "owner") throw new AdsHttpError(403, "owner_only", "Only the account owner can change what Ozzy may send on its own.");
  const parsed = standingPolicyInputSchema.safeParse(body);
  if (!parsed.success) throw new AdsHttpError(400, "invalid", parsed.error.issues[0]?.path.includes("agreed") ? "Please tick the box to approve the rule." : "Ozzy couldn't save that rule. Check the ZIP codes and the daily limit, then try again.");
  const v = parsed.data;
  const ws = a.workspace;
  const service = await ensureService(ws.id);
  const pilot = pilotEligible(ws.id, ws, service);
  if (v.autoSend && !pilot) requirePaid(ws);
  if (v.autoSend && pilot && (ws.ownerId !== a.user.id || v.maxSendsPerDay > PILOT_DAILY_LIMIT || v.allowPrices || v.zips.length || v.expiresInDays > 90)) {
    throw new AdsHttpError(403, "pilot_limits", "Only the owner may approve the limited website rule, up to five first replies per day.");
  }
  const brief = parseBrief(service.brief);
  const businessName = await pipelineBusinessName(db, ws.id, brief);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + v.expiresInDays * DAY);
  const text = pilot ? pilotApprovalText(v.maxSendsPerDay,expiresAt.toISOString().slice(0,10),v.quietHours) : standingApprovalText({ businessName, zips: v.zips, maxSendsPerDay: v.maxSendsPerDay, expiresOn: expiresAt.toISOString().slice(0, 10), quietHours: v.quietHours });
  const shown = (body as { approvalText?: unknown }).approvalText;
  if (v.autoSend && (pilot || typeof shown === "string") && shown !== text) throw new AdsHttpError(409, "text_changed", "The rule text changed. Please read it again and confirm.", { approvalText: text });
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`growth_policy:${ws.id}`}))`;
    await tx.growthPolicy.updateMany({ where: { workspaceId: ws.id, workflow: INQUIRY_WORKFLOW, scope: "standing", status: "active" }, data: { status: v.autoSend ? "superseded" : "revoked" } });
    await tx.marketingAction.create({ data: { workspaceId: ws.id, role: "leads", kind: K.policySet, summary: v.autoSend ? `You let Ozzy reply to new inquiries on its own (up to ${v.maxSendsPerDay} a day).` : "You set Ozzy to ask you before every reply." } });
    if (!v.autoSend) return null;
    const last = await tx.growthPolicy.findFirst({ where: { workspaceId: ws.id, workflow: INQUIRY_WORKFLOW, scope: "standing" }, orderBy: { version: "desc" }, select: { version: true } });
    return tx.growthPolicy.create({ data: {
      workspaceId: ws.id, workflow: INQUIRY_WORKFLOW, scope: "standing", version: (last?.version ?? 0) + 1, channel: "email",
      recipientsRule: pilot ? { siteScope: PILOT_SCOPE, zips: [], requireEmail: true, consent: ["inquiry"] } : { zips: v.zips, requireEmail: true, consent: ["inquiry", "opted_in"] },
      messageRules: { maxChars: 1200, allowPrices: v.allowPrices, allowLinks: false, forbidPhrases: v.forbidPhrases },
      spendLimitMinor: 0, maxAgeMinutes: 24 * 60, quietHours: v.quietHours ?? Prisma.DbNull, stopTriggers: { maxSendsPerDay: v.maxSendsPerDay, maxRecentFailures: 3 },
      expiresAt, approvalText: text, approvedAt: now, approvedByUserId: a.user.id,
    } });
  });
}

/**
 * Standing rule for the step-2 follow-up (one nudge to an unanswered inquiry). Owner only, paid, human only. It rides on the
 * first-reply rule it needs (same ZIPs, quiet hours and daily limit), so it can't be wider than what the owner already allowed.
 * enabled false revokes it (follow-ups then wait for approval one by one).
 */
export async function setFollowUpPolicy(a: TeamAccess, body: unknown) {
  if (a.role !== "owner") throw new AdsHttpError(403, "owner_only", "Only the account owner can change what Ozzy may send on its own.");
  const b = (body ?? {}) as { enabled?: unknown; agreed?: unknown; approvalText?: unknown };
  const ws = a.workspace;
  if (b.enabled === false) {
    await db.growthPolicy.updateMany({ where: { workspaceId: ws.id, workflow: FOLLOW_UP_WORKFLOW, scope: "standing", status: "active" }, data: { status: "revoked" } });
    await feed(ws.id, K.policySet, "You set Ozzy to ask you before every follow-up.");
    return null;
  }
  if (b.enabled !== true || b.agreed !== true) throw new AdsHttpError(400, "invalid", "Please tick the box to approve the rule.");
  requirePaid(ws);
  const base = await activeStanding(ws.id);
  if (!base) throw new AdsHttpError(409, "needs_reply_rule", "Turn on automatic first replies first. Follow-ups use the same rules and daily limit.");
  const service = await ensureService(ws.id);
  const businessName = await pipelineBusinessName(db, ws.id, parseBrief(service.brief));
  const now = new Date();
  const expiresAt = new Date(Math.min(now.getTime() + 90 * DAY, base.expiresAt?.getTime() ?? Infinity));
  const quiet = quietHoursSchema.safeParse(base.quietHours);
  const stops = stopTriggersSchema.safeParse(base.stopTriggers);
  const text = followUpApprovalText({ businessName, maxSendsPerDay: stops.success ? stops.data.maxSendsPerDay : 25, expiresOn: expiresAt.toISOString().slice(0, 10), quietHours: quiet.success ? quiet.data : null });
  if (typeof b.approvalText === "string" && b.approvalText !== text) throw new AdsHttpError(409, "text_changed", "The rule text changed. Please read it again and confirm.", { approvalText: text });
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`growth_policy:${ws.id}`}))`;
    await tx.growthPolicy.updateMany({ where: { workspaceId: ws.id, workflow: FOLLOW_UP_WORKFLOW, scope: "standing", status: "active" }, data: { status: "superseded" } });
    await tx.marketingAction.create({ data: { workspaceId: ws.id, role: "leads", kind: K.policySet, summary: "You let Ozzy send one follow-up to inquiries that didn't answer." } });
    const last = await tx.growthPolicy.findFirst({ where: { workspaceId: ws.id, workflow: FOLLOW_UP_WORKFLOW, scope: "standing" }, orderBy: { version: "desc" }, select: { version: true } });
    return tx.growthPolicy.create({ data: {
      workspaceId: ws.id, workflow: FOLLOW_UP_WORKFLOW, scope: "standing", version: (last?.version ?? 0) + 1, channel: "email",
      recipientsRule: base.recipientsRule ?? {}, messageRules: { maxChars: 1200, allowPrices: false, allowLinks: false, forbidPhrases: (base.messageRules as { forbidPhrases?: string[] } | null)?.forbidPhrases ?? [] },
      spendLimitMinor: 0, maxAgeMinutes: FOLLOW_UP_MAX_AGE_MINUTES, quietHours: base.quietHours ?? Prisma.DbNull, stopTriggers: base.stopTriggers ?? {},
      expiresAt, approvalText: text, approvedAt: now, approvedByUserId: a.user.id,
    } });
  });
}

/** Owner/admin: split two inquiries Ozzy treated as the same person. The row is answered like any new inquiry. */
export async function unmergeInquiry(a: TeamAccess, opportunityId: string) {
  requireDecider(a);
  const ok = await pipelineUnmerge(db, a.workspace.id, opportunityId);
  if (!ok) throw new AdsHttpError(404, "not_found", "That inquiry isn't linked to another one.");
}

/**
 * Owner-entered result (kept apart from provider-verified ones): won / lost, or "paid" with amount, date and optional proof
 * (a note, a file reference, or a bank record: the wire reference / last 4 of the account / the day it landed). A bank record
 * is stored so a later bank-feed adapter can match amount + date + reference and upgrade it; until then it is owner-entered.
 */
export async function recordOwnerOutcome(a: TeamAccess, opportunityId: string, body: unknown) {
  requireDecider(a);
  const parsed = ownerPaidSchema.safeParse(body ?? {});
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.path[0] === "outcome" ? "Pick won, lost or paid." : "Ozzy couldn't save that. Check the amount and date, then try again.";
    throw new AdsHttpError(400, "invalid", msg);
  }
  const b = parsed.data;
  const dollars = typeof b.value === "number" ? b.value : typeof b.value === "string" && b.value.trim() ? Number(b.value.replace(/[$,\s]/g, "")) : null;
  if (dollars !== null && (!Number.isFinite(dollars) || dollars < 0 || dollars > 10_000_000)) throw new AdsHttpError(400, "invalid", "Enter the job value in dollars.");
  if (b.outcome === "paid" && !(dollars && dollars > 0)) throw new AdsHttpError(400, "invalid", "Enter the amount you were paid.");
  const now = new Date();
  let paidAt: Date | null = null;
  if (b.outcome === "paid" && b.paidOn) {
    paidAt = new Date(`${b.paidOn}T12:00:00Z`);
    if (!Number.isFinite(paidAt.getTime()) || paidAt.getTime() > now.getTime() + 86_400_000) throw new AdsHttpError(400, "invalid", "The payment date can't be in the future.");
  }
  const opp = await db.growthOpportunity.findFirst({ where: { id: opportunityId, workspaceId: a.workspace.id } });
  if (!opp) throw new AdsHttpError(404, "not_found", "Not found.");
  if (opp.outcomeEvidence === "provider") throw new AdsHttpError(409, "verified", "This result is already verified by your billing or job system.");
  const outcome = b.outcome === "lost" ? "lost" : "won";
  const bank = b.proofType === "bank_record" || Boolean(b.bankReference || b.accountLast4);
  const proof: OwnerProof | null = b.outcome === "paid" || b.note || b.fileRef || bank
    ? { type: bank ? "bank_record" : "owner_entered", note: b.note || null, fileRef: b.fileRef || null, bankReference: b.bankReference || null, accountLast4: b.accountLast4 || null, paidOn: b.paidOn ?? null, enteredAt: now.toISOString(), enteredByUserId: a.user.id }
    : null;
  const r = await db.growthOpportunity.update({
    where: { id: opp.id },
    data: { outcome, outcomeEvidence: "owner", outcomeValueMinor: dollars === null ? null : Math.round(dollars * 100), outcomeAt: paidAt ?? now, outcomeProof: proof ? (proof as unknown as Prisma.InputJsonObject) : Prisma.DbNull, stage: outcome, stageAt: now },
  });
  const verb = b.outcome === "paid" ? `as paid${paidAt ? ` on ${b.paidOn}` : ""}` : `as ${outcome}`;
  await feed(a.workspace.id, K.outcome, `You marked ${who(opp)} ${verb}${dollars ? ` ($${dollars.toLocaleString("en-US")})` : ""}${proof?.type === "bank_record" ? " with a bank record (not verified)" : ""}.`, { evidence: { opportunityId: opp.id, evidence: "owner", proof: proof?.type ?? null } });
  return r;
}

// ---------- owner view ----------
const isBankRecord = (o: { outcomeProof?: unknown }) => (o.outcomeProof as { type?: string } | null)?.type === "bank_record";
export interface GrowthItem {
  gloss?: {language:string;englishQuestion:string;englishAnswer:string} | null;
  id: string; state: string; mode: string; recipient: string | null; subject: string; text: string; reasons: string[]; handoffReason: string | null;
  createdAt: string; sentAt: string | null; providerRef: string | null; editedByOwner: boolean; draftedBy: string | null; fallback: boolean;
  opportunity: { id: string; name: string | null; email: string | null; phone: string | null; zip: string | null; service: string | null; message: string | null; mode: string; stage: string; receivedAt: string; occurredAt: string; outcome: string | null; outcomeEvidence: string | null; outcomeValueMinor: number | null } | null;
}
export interface GrowthView {
  onboarding: ProposalView & { briefConfirmed: boolean; gaps: string[]; minutes: MilestoneMinutes; hasTestAction: boolean; hasLiveAction: boolean };
  pilotHistory?: Awaited<ReturnType<typeof pilotHistory>>; websitePilot?: boolean; paused: boolean; canDecide: boolean; isOwner: boolean; paid: boolean; sendingLive: boolean; inboundUrl: string | null; businessName: string;
  brief: Brief; notifyEmail: string | null;
  policy: { version: number; approvalText: string; expiresAt: string | null; zips: string[]; maxSendsPerDay: number; quietHours: unknown } | null;
  needsApproval: GrowthItem[]; handled: GrowthItem[];
  results: {
    windowDays: number;
    inquiries: number; testInquiries: number; replied: number; handedOff: number; medianFirstResponseMin: number | null;
    verified: { won: number; valueMinor: number }; ownerEntered: { won: number; lost: number; valueMinor: number };
    /** Part of ownerEntered.won the owner backed with a bank record (still owner-entered, not verified). */
    ownerBankRecord: { won: number; valueMinor: number };
    pipeline: Record<string, number>; openOpportunities: GrowthItem["opportunity"][];
  };
  /** Batch 2: per-channel coverage, rolling month summary (verified vs owner-entered vs pipeline), Stripe + digest settings. */
  proof: ResultsBlock;
  /** Cal.com + QuickBooks connection details (registry providers backed by GrowthConnection). */
  connections: ProviderConnectionsView;
  /** "Ads from your website": the latest finished ad pack for this site (stable preview URLs), or null = none yet. */
  ads: SiteAds | null;
}
export interface SiteAds { runId: string; images: { id: string; url: string; headline: string }[] }

/** Ready static ads from this workspace's latest finished run for the site's domain. Expired files and locked bonus ads are left out. */
async function siteAds(workspaceId: string, siteUrl: string | null, now: number): Promise<SiteAds | null> {
  if (!siteUrl) return null;
  let domain: string;
  try { domain = domainOf(normalizeUrl(siteUrl)); } catch { return null; }
  const runs = await db.adRun.findMany({ where: { workspaceId, status: { in: ["completed", "partial"] }, url: { contains: domain } }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, url: true } });
  for (const run of runs) {
    try { if (domainOf(normalizeUrl(run.url)) !== domain) continue; } catch { continue; }
    const ads = await db.ad.findMany({
      where: { runId: run.id, status: "ready", kind: "static" }, orderBy: { index: "asc" }, take: 12,
      select: { headline: true, visualBrief: true, assets: { where: { ratio: { in: ["4:5", "1:1"] }, mime: { startsWith: "image/" }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date(now) } }] }, select: { id: true }, take: 1 } },
    });
    const images = ads.filter((a) => a.assets[0] && !isAdLocked(a.visualBrief, false)).slice(0, 4).map((a) => ({ id: a.assets[0]!.id, url: `/api/ads/assets/${a.assets[0]!.id}/preview`, headline: a.headline }));
    if (images.length) return { runId: run.id, images };
  }
  return null;
}

const oppView = (o: GrowthOpportunity | null): GrowthItem["opportunity"] => o && {
  id: o.id, name: o.contactName, email: o.contactEmail, phone: o.contactPhone, zip: o.zip, service: o.service, message: o.message, mode: o.mode, stage: o.stage,
  receivedAt: o.receivedAt.toISOString(), occurredAt: o.occurredAt.toISOString(), outcome: o.outcome, outcomeEvidence: o.outcomeEvidence, outcomeValueMinor: o.outcomeValueMinor,
};
function itemView(a: GrowthActionAttempt & { opportunity: GrowthOpportunity | null }): GrowthItem {
  const p = a.payload as { subject?: string; text?: string };
  const ev = (a.evidence ?? {}) as { handoffReason?: string | null; draftedBy?: string; aiFallback?: boolean };
  return {
    id: a.id, state: a.state, mode: a.mode, recipient: a.recipient, subject: p.subject ?? "", text: p.text ?? "", reasons: a.decisionReasons.map((r) => REASON_TEXT[r as Reason] ?? r),
    handoffReason: ev.handoffReason ?? null, createdAt: a.createdAt.toISOString(), sentAt: a.sentAt?.toISOString() ?? null, providerRef: a.providerRef, editedByOwner: a.editedByOwner,
    gloss:(ev as {gloss?:GrowthItem["gloss"]}).gloss ?? null, draftedBy: ev.draftedBy ?? null, fallback: Boolean(ev.aiFallback), opportunity: oppView(a.opportunity),
  };
}

export async function loadGrowthView(a: TeamAccess, origin: string, now = Date.now()): Promise<GrowthView> {
  const ws = a.workspace;
  const service = await ensureService(ws.id);
  const brief = parseBrief(service.brief);
  const since = new Date(now - 30 * DAY);
  const [policy, live, pending, done, opps, businessName] = await Promise.all([
    activeStanding(ws.id),
    flagOn(pilotEligible(ws.id,ws,service) ? PILOT_SEND_FLAG : INQUIRY_REPLY_FLAG),
    db.growthActionAttempt.findMany({ where: { workspaceId: ws.id, state: { in: ["needs_approval", "unconfirmed", "drafted"] } }, include: { opportunity: true }, orderBy: { createdAt: "desc" }, take: 50 }),
    db.growthActionAttempt.findMany({ where: { workspaceId: ws.id, state: { in: ["approved", "sent", "confirmed", "failed", "rejected", "denied"] }, NOT: { payloadHash: "cancelled" } }, include: { opportunity: true }, orderBy: { updatedAt: "desc" }, take: 30 }),
    db.growthOpportunity.findMany({ where: { workspaceId: ws.id, mergedIntoId: null, receivedAt: { gte: since } }, include: { attempts: { select: { state: true, sentAt: true, workflow: true } } }, orderBy: { receivedAt: "desc" }, take: 1000 }),
    pipelineBusinessName(db, ws.id, brief),
  ]);
  const liveOpps = opps.filter((o) => o.mode === "live");
  const responseMins = liveOpps.flatMap((o) => o.attempts.filter((t) => t.sentAt && t.workflow === INQUIRY_WORKFLOW).map((t) => (t.sentAt!.getTime() - o.receivedAt.getTime()) / 60_000)).sort((x, y) => x - y);
  const pipeline: Record<string, number> = {};
  for (const o of liveOpps) if (!o.outcome) pipeline[o.stage] = (pipeline[o.stage] ?? 0) + 1;
  const sum = (xs: typeof liveOpps) => xs.reduce((s, o) => s + (o.outcomeValueMinor ?? 0), 0);
  const verifiedWon = liveOpps.filter((o) => o.outcomeEvidence === "provider" && o.outcome === "won");
  const ownerWon = liveOpps.filter((o) => o.outcomeEvidence === "owner" && o.outcome === "won");
  const rule = policy ? (policy.recipientsRule as { zips?: string[] }) : null;
  const [proposal, owner] = await Promise.all([proposalView(ws.id, service), db.user.findUnique({ where: { id: ws.ownerId }, select: { createdAt: true } })]);
  const t = (d: Date | null | undefined) => d?.getTime() ?? null;
  const websitePilot = pilotEligible(ws.id, ws, service);
  const inbound = websitePilot ? null : inboundUrl(origin, ws.id, service.inboundKeyVersion);
  const [proof, calcomConn, qboConn, ads] = await Promise.all([
    loadResultsBlock(ws, { now, days: 30, paused: service.status === "paused", hasStandingPolicy: Boolean(policy), hasInboundLink: Boolean(inbound) }),
    db.growthConnection.findUnique({ where: { workspaceId_provider: { workspaceId: ws.id, provider: "calcom" } } }),
    db.growthConnection.findUnique({ where: { workspaceId_provider: { workspaceId: ws.id, provider: "quickbooks" } } }),
    siteAds(ws.id, service.siteUrl, now).catch(() => null),
  ]);
  return {
    proof, ads,
    connections: providerConnectionsView({ calcom: calcomConn, quickbooks: qboConn }, { origin, workspaceId: ws.id, canDecide: canDecide(a) }),
    onboarding: {
      ...proposal, briefConfirmed: Boolean(service.briefConfirmedAt), gaps: briefGaps(brief), hasTestAction: Boolean(service.firstTestActionAt), hasLiveAction: Boolean(service.firstLiveActionAt),
      minutes: milestoneMinutes({ signupAt: t(owner?.createdAt), briefConfirmedAt: t(service.briefConfirmedAt), firstTestActionAt: t(service.firstTestActionAt), firstLiveActionAt: t(service.firstLiveActionAt), firstVerifiedResultAt: t(service.firstVerifiedResultAt) }),
    },
    pilotHistory: websitePilot && ws.ownerId===a.user.id && a.role==="owner" ? await pilotHistory(ws.id) : undefined,
    websitePilot, paused: service.status === "paused", canDecide: canDecide(a), isOwner: a.role === "owner", paid: isPaidWorkspace(ws), sendingLive: live && (!websitePilot || Boolean(service.status === "active" && policy?.expiresAt && +policy.expiresAt > now && validPilotRule(policy) && policy.approvedByUserId === ws.ownerId && service.briefConfirmedAt && policy.approvedAt >= service.briefConfirmedAt)),
    inboundUrl: inbound, businessName, brief, notifyEmail: service.notifyEmail,
    policy: policy && { version: policy.version, approvalText: policy.approvalText, expiresAt: policy.expiresAt?.toISOString() ?? null, zips: rule?.zips ?? [], maxSendsPerDay: (policy.stopTriggers as { maxSendsPerDay?: number }).maxSendsPerDay ?? 0, quietHours: policy.quietHours },
    needsApproval: pending.map(itemView),
    handled: done.map(itemView),
    results: {
      windowDays: 30,
      inquiries: liveOpps.length, testInquiries: opps.length - liveOpps.length,
      replied: liveOpps.filter((o) => o.attempts.some((t) => t.state === "sent" || t.state === "confirmed")).length,
      handedOff: liveOpps.filter((o) => o.stage === "handed_off").length,
      medianFirstResponseMin: responseMins.length ? Math.round(responseMins[Math.floor(responseMins.length / 2)] * 10) / 10 : null,
      verified: { won: verifiedWon.length, valueMinor: sum(verifiedWon) },
      ownerEntered: { won: ownerWon.length, lost: liveOpps.filter((o) => o.outcomeEvidence === "owner" && o.outcome === "lost").length, valueMinor: sum(ownerWon) },
      ownerBankRecord: { won: ownerWon.filter(isBankRecord).length, valueMinor: sum(ownerWon.filter(isBankRecord)) },
      pipeline,
      openOpportunities: liveOpps.filter((o) => !o.outcome).slice(0, 20).map(oppView),
    },
  };
}

// ---------- onboarding: URL -> brief -> policy -> first action ----------
const READ_FRESH_MS = 30 * DAY;

/**
 * Owner pasted their business URL: reuse the existing website read (BrandProfile, filled by the engine's `brand_refresh`
 * job through an AdJob row; no HTTP between web and engine). A recent read is used as-is; otherwise one is queued.
 */
export async function startBriefFromUrl(a: TeamAccess, rawUrl: unknown) {
  requireDecider(a);
  if (typeof rawUrl !== "string" || !rawUrl.trim() || rawUrl.length > 500) throw new AdsHttpError(400, "invalid", "Paste your website address.");
  let url: string, domain: string;
  try {
    url = normalizeUrl(rawUrl);
    domain = domainOf(url);
    if (!domain.includes(".")) throw new Error("no dot");
  } catch {
    throw new AdsHttpError(400, "invalid", "That doesn't look like a website address.");
  }
  const ws = a.workspace;
  const brand = await db.brandProfile.upsert({ where: { workspaceId_domain: { workspaceId: ws.id, domain } }, create: { workspaceId: ws.id, domain, url }, update: {} });
  await ensureService(ws.id);
  await db.growthService.update({ where: { workspaceId: ws.id }, data: { siteUrl: url, brandProfileId: brand.id } });
  const hasContent = Boolean(brand.mainOffer || brand.name || (Array.isArray(brand.facts) && brand.facts.length));
  if (!hasContent || Date.now() - brand.updatedAt.getTime() > READ_FRESH_MS) await ensureBrandRefresh({ brand: { id: brand.id, workspaceId: ws.id }, userId: a.user.id });
}

/** Read the site again (owner asked). */
export async function rereadSite(a: TeamAccess) {
  requireDecider(a);
  const svc = await ensureService(a.workspace.id);
  if (!svc.brandProfileId) throw new AdsHttpError(400, "no_site", "Add your website first.");
  await ensureBrandRefresh({ brand: { id: svc.brandProfileId, workspaceId: a.workspace.id }, userId: a.user.id });
}

/** What the website read saved about how the business looks (BrandProfile logo, colours, photos). Read-only; empty when unknown. */
export interface BrandVisuals {
  id: string; logoUrl: string | null; colors: { hex: string; role: string }[]; photos: { url: string; kind: string }[];
  /** Business DNA card: the read website as-is (fonts by Google Fonts family name, voice, offer, audience, top quotes). */
  name?: string | null; url?: string | null; fonts?: { family: string; role: string }[]; voice?: string | null; offer?: string | null; audience?: string | null;
  quotes?: Quote[]; inferred?: TypeGuess;
}
export type ProposalView = { status: "none" | "reading" | "ready" | "failed"; message: string | null; proposal: BriefProposal | null; siteUrl: string | null; brand?: BrandVisuals | null };

const HEX_RE = /^#(?:[0-9a-fA-F]{3}){1,2}$/;
/** Same rule as ads edit-server isOwnImageKey: only this workspace's uploads/brand files are signed. */
const isOwnImageKey = (ws: string, key: string) => key.startsWith(`ws/${ws}/`) && /^(uploads|brand)\/[A-Za-z0-9_\-./]+$/.test(key.slice(ws.length + 4)) && !key.split("/").some((seg) => seg === "" || seg === "." || seg === "..");
async function brandVisuals(workspaceId: string, b: BrandProfile): Promise<BrandVisuals> {
  const colors = (Array.isArray(b.colors) ? (b.colors as Array<{ hex?: unknown; role?: unknown } | null>) : [])
    .filter((c): c is { hex: string; role?: unknown } => typeof c?.hex === "string" && HEX_RE.test(c.hex.trim()))
    .map((c) => ({ hex: c.hex.trim().toUpperCase(), role: typeof c.role === "string" ? c.role : "brand" }))
    .filter((c, i, all) => all.findIndex((x) => x.hex === c.hex) === i).slice(0, 6);
  const keys = (Array.isArray(b.assets) ? (b.assets as Array<{ key?: unknown; kind?: unknown } | null>) : [])
    .filter((a): a is { key: string; kind?: unknown } => typeof a?.key === "string" && a.kind !== "icon" && isOwnImageKey(workspaceId, a.key)).slice(0, 6);
  const photos: BrandVisuals["photos"] = [];
  for (const a of keys) {
    try { photos.push({ url: await presignGet(a.key, { seconds: 600 }), kind: typeof a.kind === "string" ? a.kind : "photo" }); } catch { /* one unsignable key never hides the rest */ }
  }
  const fonts = (Array.isArray(b.fonts) ? b.fonts : []).flatMap((f) => {
    const family = safeFontFamily((f as { family?: unknown })?.family);
    const role = (f as { role?: unknown })?.role;
    return family ? [{ family, role: typeof role === "string" ? role : "body" }] : [];
  }).slice(0, 3);
  return {
    id: b.id, logoUrl: b.logoKey ? logoUrlFor(`/api/ads/brands/${b.id}/logo`, b.logoKey) : null, colors, photos,
    name: b.name, url: b.url, fonts, voice: b.voice, offer: b.mainOffer, audience: b.audience, quotes: pickQuotes(b.proof),
    inferred: inferBusinessType(b, proposeBrief(b).zips),
  };
}

async function proposalView(workspaceId: string, svc: { siteUrl: string | null; brandProfileId: string | null }): Promise<ProposalView> {
  if (!svc.brandProfileId) return { status: "none", message: null, proposal: null, siteUrl: svc.siteUrl };
  const brand = await db.brandProfile.findFirst({ where: { id: svc.brandProfileId, workspaceId } });
  if (!brand) return { status: "none", message: null, proposal: null, siteUrl: svc.siteUrl };
  const [refresh, visuals] = await Promise.all([
    brandRefreshView({ id: brand.id, workspaceId }).catch(() => null),
    brandVisuals(workspaceId, brand).catch(() => null),
  ]);
  const proposal = proposeBrief(brand);
  const hasContent = Boolean(brand.mainOffer || brand.name || proposal.facts.length);
  if (refresh?.state === "pending") return { status: "reading", message: "Ozzy is reading your website. This usually takes a minute or two.", proposal: hasContent ? proposal : null, siteUrl: svc.siteUrl, brand: visuals };
  if (!hasContent && refresh?.state === "failed") return { status: "failed", message: refresh.result && !refresh.result.ok ? refresh.result.message : "We couldn't read your website.", proposal: null, siteUrl: svc.siteUrl, brand: visuals };
  if (!hasContent) return { status: "reading", message: "Waiting for the website read to start.", proposal: null, siteUrl: svc.siteUrl, brand: visuals };
  return { status: "ready", message: null, proposal, siteUrl: svc.siteUrl, brand: visuals };
}

const confirmSchema = z.object({
  brief: briefSchema,
  notifyEmail: z.string().trim().max(320).optional().nullable(),
  confirm: z.boolean().default(false),
});

/** Save the brief; `confirm: true` = the owner confirmed it (needs one offer and a success definition; area, hours, capacity optional). */
export async function saveBrief(a: TeamAccess, body: unknown) {
  requireDecider(a);
  const parsed = confirmSchema.safeParse(body ?? {});
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path?.slice(-1)[0] ?? "");
    const label: Record<string, string> = { bookingUrl: "booking link (it needs to be a full web address)", serviceZips: "ZIP codes (5 digits each)", notifyEmail: "email address" };
    throw new AdsHttpError(400, "invalid", `Ozzy couldn't save your ${label[field] ?? "details"}. Please check ${label[field] ? "it" : "them"} and try again.`);
  }
  const { brief, confirm } = parsed.data;
  const n = parsed.data.notifyEmail?.trim().toLowerCase();
  const notifyEmail = n && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(n) ? n : null;
  if (confirm) {
    const gaps = briefGaps(brief);
    if (gaps.length) throw new AdsHttpError(400, "incomplete", `Please confirm ${gaps.join(", ")} first.`);
  }
  await ensureService(a.workspace.id);
  const r = await db.growthService.update({ where: { workspaceId: a.workspace.id }, data: { brief, notifyEmail } });
  if (confirm) {
    await markMilestone(db, a.workspace.id, "briefConfirmedAt", new Date());
    await feed(a.workspace.id, K.policySet, `You confirmed your business brief${brief.offer ? ` (leading with ${brief.offer.slice(0, 60)})` : ""}.`);
  }
  return r;
}

/** "Send a test inquiry": a labelled test (mode test, never sent for real) through the same pipeline, awaited. */
export async function sendTestInquiry(a: TeamAccess, origin?: string, deps: { text?: TextFn } = {}) {
  requireDecider(a);
  const svc = await ensureService(a.workspace.id);
  const brief = parseBrief(svc.brief);
  const body = { ...sampleInquiry(brief, svc.notifyEmail ?? a.user.email ?? null), id: `test-${Date.now().toString(36)}` };
  const r = await createOpportunity(a.workspace.id, body, Date.now());
  return processOpportunity(r.opportunityId, { origin, text: deps.text });
}
