// Owner growth service: the inquiry pipeline (opportunity -> draft -> enforce() -> send | needs approval | deny).
// Shared by the web app (right after an inquiry arrives) and the engine sweep (rows a crash left undrafted/undispatched).
// Engine-safe: no "@/" aliases, Next or Prisma runtime imports (only a type import; engine/Dockerfile COPYs this file).
// Everything a run needs from the outside (AI, mail, flag, URLs, secret) is injected.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { GrowthActionAttempt, GrowthOpportunity, GrowthPolicy, Prisma, PrismaClient } from "@prisma/client";
import { FOLLOW_UP_WORKFLOW, GROWTH_ACTION_KINDS as K, INQUIRY_WORKFLOW, KOMENDLY_SITE_SOURCE, PILOT_SEND_FLAG, OPEN_STATES, REACHED_STATES, parseBrief, type NormalizedOpportunity } from "./contracts";
import { DRAFT_JSON_SCHEMA, DRAFT_SYSTEM, draftProblems, draftPrompt, holdingReply, parseDraft, ruleHandoff, WORKSPACE_NAME } from "./draft";
import { enforce, replyLimits, REASON_TEXT, type EnforcementResult, type PolicySnapshot, type Reason } from "./enforce";
import { questionRequest, reviewTranslation } from "./localized-reply";
import { pilotEligible, validPilotRule } from "./internal-pilot";
import { findCanonical, MERGE_WINDOW_MS, type PersonRow } from "./person";

type GrowthTables = Pick<PrismaClient, "adsFeatureFlag" | "growthOpportunity" | "growthActionAttempt" | "growthService" | "growthPolicy" | "marketingAction" | "adsWorkspace" | "user" | "brandProfile">;

export type GrowthDb = GrowthTables & Pick<PrismaClient, "$transaction">;

export type TextFn = (req: { system: string; prompt: string; jsonSchema?: Record<string, unknown> }) => Promise<{ text: string; json?: unknown }>;
export interface OutMail { to: string; subject: string; text: string; html: string; replyTo?: string; headers: Record<string, string> }
/** accepted = the mail server took it; logged = no mail server configured (dev); not_sent = definitely not sent; uncertain = may have gone. */
export type SendOutcome = { status: "accepted"; providerRef?: string } | { status: "logged" } | { status: "not_sent"; error: string } | { status: "uncertain"; error: string };

export interface PipelineDeps {
  db: GrowthDb;
  text: TextFn;
  /** Label stored as evidence of who drafted ("AI gateway", "engine codex"). */
  textLabel: string;
  send: (m: OutMail) => Promise<SendOutcome>;
  /** Internal owner alert (not a customer send). */
  notify: (m: { to: string; subject: string; text: string; html: string }) => Promise<void>;
  /** sys_inquiry_reply: real sends only when on. */
  flagOn: () => Promise<boolean>;
  /** Extra restriction only, never a substitute for the existing kill switch or approval. */
  sitePilotWorkspace?: string;
  /** sys_inquiry_followup: real step-2 follow-ups only when on. Missing = off (dry run). */
  followUpFlagOn?: () => Promise<boolean>;
  /** https://www.komendly.com (no trailing slash). */
  appUrl: string;
  /** Signs opt-out links. Missing = nothing is sent for real (every reply must carry a working opt-out). */
  secret: string | null;
  now?: () => number;
}

const DAY = 86_400_000;
export const SWEEP_GRACE_MS = 2 * 60_000;
export const SWEEP_MAX_AGE_MS = 2 * DAY;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const isUniqueViolation = (e: unknown) => !!e && typeof e === "object" && (e as { code?: unknown }).code === "P2002";
export const payloadHash = (p: { subject: string; text: string }, recipient: string | null) => sha256(JSON.stringify([recipient ?? "", p.subject, p.text]));
export const attemptKey = (opportunityId: string) => `${INQUIRY_WORKFLOW}:${opportunityId}`;
export const who = (o: Pick<GrowthOpportunity, "contactName" | "contactEmail" | "contactPhone">) => o.contactName || o.contactEmail || o.contactPhone || "someone";

// ---------- opt-out links ----------
export function optOutToken(opportunityId: string, secret: string): string {
  const sig = createHmac("sha256", secret).update(`growth_optout:v1:${opportunityId}`).digest("base64url").slice(0, 32);
  return `${opportunityId}.${sig}`;
}
export function verifyOptOutToken(token: string, secret: string | null): string | null {
  if (!secret) return null;
  const i = token.lastIndexOf(".");
  if (i <= 0) return null;
  const id = token.slice(0, i);
  const want = optOutToken(id, secret);
  if (want.length !== token.length || !timingSafeEqual(Buffer.from(want), Buffer.from(token))) return null;
  return id;
}
export const optOutUrl = (appUrl: string, opportunityId: string, secret: string) => `${appUrl}/api/ads/inbound/opt-out?t=${encodeURIComponent(optOutToken(opportunityId, secret))}`;

/** The footer every reply carries (added at send time, outside the text the owner approved). */
export function withOptOut(text: string, businessName: string, url: string, followUp = false): string {
  return `${text}\n\n--\nYou're getting this ${followUp ? "follow-up" : "one reply"} because you contacted ${businessName}. To get no more emails from us: ${url}`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const textToHtml = (t: string) => `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1530">${esc(t).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, "<br>")}</div>`;

function monthStart(now: number): Date {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

export async function ensureService(db: GrowthTables, workspaceId: string) {
  return db.growthService.upsert({ where: { workspaceId }, create: { workspaceId }, update: {} });
}

export async function feed(db: GrowthDb, workspaceId: string, kind: string, summary: string, o: { outcome?: string; evidence?: Prisma.InputJsonValue; dedupeKey?: string } = {}): Promise<boolean> {
  try {
    await db.marketingAction.create({ data: { workspaceId, role: "leads", kind, summary, outcome: o.outcome ?? "done", evidence: o.evidence, dedupeKey: o.dedupeKey } });
    return true;
  } catch (e) {
    if (isUniqueViolation(e)) return false;
    throw e;
  }
}

/** First-time milestone stamp (only the first write wins). */
export async function markMilestone(db: GrowthDb, workspaceId: string, field: "briefConfirmedAt" | "firstTestActionAt" | "firstLiveActionAt" | "firstVerifiedResultAt", at: Date) {
  await db.growthService.updateMany({ where: { workspaceId, [field]: null }, data: { [field]: at } });
}

/**
 * The name a customer reply is signed with: the brief's business name, else the website's brand name, else the workspace
 * name unless it is an auto-made one ("Nolan's workspace"), else the owner's own name. Never "X's workspace".
 */
export async function businessName(db: GrowthDb, workspaceId: string, brief: { businessName?: string }): Promise<string> {
  if (brief.businessName?.trim()) return brief.businessName.trim();
  const brand = await db.brandProfile.findFirst({ where: { workspaceId, name: { not: null } }, orderBy: { updatedAt: "desc" }, select: { name: true } });
  if (brand?.name?.trim()) return brand.name.trim();
  const ws = await db.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { name: true, ownerId: true } });
  if (ws?.name?.trim() && !WORKSPACE_NAME.test(ws.name.trim())) return ws.name.trim();
  const owner = ws ? await db.user.findUnique({ where: { id: ws.ownerId }, select: { name: true } }) : null;
  return owner?.name?.trim() || "our team";
}

async function ownerEmail(db: GrowthDb, workspaceId: string): Promise<string | null> {
  const ws = await db.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } });
  if (!ws) return null;
  return (await db.user.findUnique({ where: { id: ws.ownerId }, select: { email: true } }))?.email ?? null;
}

export async function activeStanding(db: GrowthTables, workspaceId: string, workflow: string = INQUIRY_WORKFLOW) {
  return db.growthPolicy.findFirst({ where: { workspaceId, workflow, scope: "standing", status: "active" }, orderBy: { version: "desc" } });
}

// ---------- one person, one reply (person.ts) ----------
const toPerson = (o: Pick<GrowthOpportunity, "id" | "workspaceId" | "mode" | "source" | "contactEmail" | "contactPhone" | "receivedAt" | "mergedIntoId">): PersonRow =>
  ({ id: o.id, workspaceId: o.workspaceId, mode: o.mode, source: o.source, contactEmail: o.contactEmail, contactPhone: o.contactPhone, receivedAt: o.receivedAt.getTime(), mergedIntoId: o.mergedIntoId });

/**
 * If an earlier inquiry from the same person (normalised email or phone, same mode, within 14 days, different source) exists, link this one to it
 * (reversible: `mergedIntoId`, nothing deleted) and return that canonical id. Already linked = its canonical id. Else null.
 */
export async function linkIfDuplicate(db: GrowthDb, opp: GrowthOpportunity, now = new Date()): Promise<string | null> {
  if (opp.mergedIntoId) return opp.mergedIntoId;
  const from = new Date(opp.receivedAt.getTime() - MERGE_WINDOW_MS);
  const rows = await db.growthOpportunity.findMany({
    where: { workspaceId: opp.workspaceId, mode: opp.mode, receivedAt: { gte: from, lt: new Date(opp.receivedAt.getTime() + 1) } },
    select: { id: true, workspaceId: true, mode: true, source: true, contactEmail: true, contactPhone: true, receivedAt: true, mergedIntoId: true }, take: 500,
  });
  const canonicalId = findCanonical(toPerson(opp), rows.map(toPerson));
  if (!canonicalId) return null;
  const done = await db.growthOpportunity.updateMany({ where: { id: opp.id, mergedIntoId: null }, data: { mergedIntoId: canonicalId, mergedAt: now } });
  if (done.count === 1) await feed(db, opp.workspaceId, K.merged, `${who(opp)} wrote in again through ${opp.source.replace("_", " ")}. Same person as an earlier inquiry, so they get one reply, not two.`, { outcome: "skipped", dedupeKey: `merge:${opp.id}`, evidence: { opportunityId: opp.id, canonicalId } });
  return canonicalId;
}

/** Undo a merge (owner/admin action). The row becomes a normal opportunity again and the sweep will answer it. */
export async function unmergeOpportunity(db: GrowthDb, workspaceId: string, opportunityId: string): Promise<boolean> {
  const r = await db.growthOpportunity.updateMany({ where: { id: opportunityId, workspaceId, mergedIntoId: { not: null } }, data: { mergedIntoId: null, mergedAt: null } });
  if (r.count === 1) await feed(db, workspaceId, K.unmerged, "You split two inquiries that Ozzy had treated as the same person.", { outcome: "done", dedupeKey: `unmerge:${opportunityId}:${Date.now()}` });
  return r.count === 1;
}

/** Every opportunity of the person this one belongs to (canonical + its linked duplicates), and whether any of them opted out. */
export async function personGroup(db: GrowthTables, opportunityId: string): Promise<{ ids: string[]; optedOut: boolean; stages: string[]; rows: Array<{ id: string; stage: string; consent: string; contactEmail: string | null; receivedAt: Date; mode: string }> }> {
  const self = await db.growthOpportunity.findUnique({ where: { id: opportunityId }, select: { id: true, mergedIntoId: true } });
  const root = self?.mergedIntoId ?? opportunityId;
  const rows = await db.growthOpportunity.findMany({ where: { OR: [{ id: root }, { mergedIntoId: root }] }, select: { id: true, stage: true, consent: true, contactEmail: true, receivedAt: true, mode: true }, take: 100 });
  const ids = rows.map((r) => r.id);
  if (!ids.includes(opportunityId)) ids.push(opportunityId);
  return { ids, optedOut: rows.some((r) => r.consent === "opted_out"), stages: rows.map((r) => r.stage), rows };
}

export function oppAsNormalized(o: GrowthOpportunity): NormalizedOpportunity {
  return {
    source: o.source as NormalizedOpportunity["source"], sourceObjectId: o.sourceObjectId, mode: o.mode as "live" | "test", consent: o.consent as NormalizedOpportunity["consent"],
    contactName: o.contactName, contactEmail: o.contactEmail, contactPhone: o.contactPhone, zip: o.zip, service: o.service, message: o.message,
    details: (o.details ?? {}) as Record<string, string>, occurredAt: o.occurredAt.getTime(),
  };
}

const snapshot = (p: GrowthPolicy): PolicySnapshot => ({
  id: p.id, workspaceId: p.workspaceId, workflow: p.workflow, scope: p.scope as "standing" | "exact", version: p.version, status: p.status, channel: p.channel,
  recipientsRule: p.recipientsRule, messageRules: p.messageRules, spendLimitMinor: p.spendLimitMinor, maxAgeMinutes: p.maxAgeMinutes, quietHours: p.quietHours,
  stopTriggers: p.stopTriggers, exactKey: p.exactKey, payloadHash: p.payloadHash, expiresAt: p.expiresAt?.getTime() ?? null,
});

/** Replay-safe: one attempt per opportunity (unique idempotency key). Safe to call again after a crash, from web or engine. */
export async function processOpportunity(d: PipelineDeps, opportunityId: string): Promise<GrowthActionAttempt | null> {
  const { db } = d;
  const opp = await db.growthOpportunity.findUnique({ where: { id: opportunityId } });
  if (!opp) return null;
  const key = attemptKey(opp.id);
  const existing = await db.growthActionAttempt.findUnique({ where: { idempotencyKey: key } });
  if (existing) return existing.state === "drafted" ? dispatchAttempt(d, existing.id) : existing;

  // Same person as an earlier inquiry (Meta lead + web form...)? One reply: this row is linked, not answered again.
  const canonicalId = await linkIfDuplicate(db, opp, new Date((d.now ?? Date.now)()));
  if (canonicalId) return db.growthActionAttempt.findFirst({ where: { opportunityId: canonicalId, workflow: INQUIRY_WORKFLOW }, orderBy: { createdAt: "desc" } });

  const service = await ensureService(db, opp.workspaceId);
  const brief = parseBrief(service.brief);
  const name = await businessName(db, opp.workspaceId, brief);
  const inquiry = oppAsNormalized(opp);
  let handoff = ruleHandoff(inquiry, brief);
  let gloss: ReturnType<typeof reviewTranslation>["gloss"] = null;
  const personalized = opp.sourceAccountId === KOMENDLY_SITE_SOURCE && Boolean(inquiry.details.reply_language);
  let draft = holdingReply(name, brief, inquiry);
  let aiRequests: string[] = [];
  let aiFallback = true;
  let draftedBy = "fallback template (AI unavailable)";
  try {
    const out = await d.text(personalized ? questionRequest(name,brief,inquiry) : { system: DRAFT_SYSTEM, prompt: draftPrompt({ businessName: name, brief, inquiry }), jsonSchema: DRAFT_JSON_SCHEMA as unknown as Record<string, unknown> });
    const parsed = parseDraft(out.json ?? out.text);
    const problems = parsed.ok ? draftProblems(parsed.draft.text, { signoffs: [brief.signature ?? "", name] }) : [];
    if (personalized && parsed.ok) {
      const review=reviewTranslation(out.json ?? out.text,brief,inquiry,parsed.draft.subject+"\n"+parsed.draft.text);
      gloss=review.gloss;
      handoff=handoff ?? review.handoff;
      // A complete plan answer need not manufacture a clarifying question.
      const index=problems.indexOf("asks no question");
      if(index!==-1) problems.splice(index,1);
    }
    if (parsed.ok && problems.length) {
      // Keep what the model flagged (handoff, out-of-policy asks) but send the buyer the useful holding reply instead.
      draft = { ...draft, handoff: parsed.draft.handoff, handoffReason: parsed.draft.handoffReason };
      aiRequests = parsed.aiRequests;
      draftedBy = `holding reply (AI draft ${problems.join(", ")})`;
    } else if (parsed.ok) { draft = parsed.draft; aiRequests = parsed.aiRequests; aiFallback = false; draftedBy = d.textLabel; } else draftedBy = `fallback template (${parsed.error})`;
  } catch (e) {
    draftedBy = `fallback template (${e instanceof Error ? e.message.slice(0, 80) : "AI error"})`;
  }
  const policy = await activeStanding(db, opp.workspaceId);
  const payload = { subject: draft.subject, text: draft.text };
  const recipient = opp.contactEmail;
  const handoffReason = handoff ?? (draft.handoff ? draft.handoffReason || "Ozzy thinks you should handle this" : null);
  try {
    const a = await db.growthActionAttempt.create({
      data: {
        workspaceId: opp.workspaceId, opportunityId: opp.id, workflow: INQUIRY_WORKFLOW, channel: "email", recipient, state: "drafted", payload, payloadHash: payloadHash(payload, recipient),
        idempotencyKey: key, policyId: policy?.id ?? null, policyVersion: policy?.version ?? null,
        evidence: { opportunity: { id: opp.id, source: opp.source, occurredAt: opp.occurredAt.toISOString(), receivedAt: opp.receivedAt.toISOString(), mode: opp.mode, consent: opp.consent },
          factsUsed: draft.factsUsed, draftedBy, aiRequests, handoffReason, aiFallback, gloss },
      },
    });
    return dispatchAttempt(d, a.id);
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    return db.growthActionAttempt.findUnique({ where: { idempotencyKey: key } });
  }
}

async function prepareDispatch(db: GrowthTables, a: GrowthActionAttempt, followUp: boolean, live: boolean, hasSecret: boolean, nowFn: () => number, sitePilotWorkspace?: string) {
  const readAt = nowFn();
  // The person's whole merged group: one reply (or one follow-up) per person, and an opt-out anywhere in it counts everywhere.
  const group = a.opportunityId ? await personGroup(db, a.opportunityId) : { ids: [] as string[], optedOut: false };
  const [opp, service, exact, standing, sentToday, recentFailures, suppressedRow, reachedRow, spent] = await Promise.all([
    a.opportunityId ? db.growthOpportunity.findUnique({ where: { id: a.opportunityId } }) : null,
    ensureService(db, a.workspaceId),
    db.growthPolicy.findFirst({ where: { workspaceId: a.workspaceId, scope: "exact", exactKey: a.idempotencyKey, status: "active" }, orderBy: { version: "desc" } }),
    activeStanding(db, a.workspaceId, a.workflow),
    db.growthActionAttempt.count({ where: { workspaceId: a.workspaceId, OR: [
      { state: { in: ["sent", "confirmed"] }, sentAt: { gte: new Date(readAt - DAY) } },
      // In-flight and uncertain attempts have no sentAt. A timeout could still have delivered.
      { state: "unconfirmed", updatedAt: { gte: new Date(readAt - DAY) } },
    ] } }),
    db.growthActionAttempt.count({ where: { workspaceId: a.workspaceId, state: { in: ["failed", "unconfirmed"] }, updatedAt: { gte: new Date(readAt - DAY) } } }),
    a.recipient ? db.growthOpportunity.findFirst({ where: { workspaceId: a.workspaceId, contactEmail: a.recipient.toLowerCase(), consent: "opted_out" }, select: { id: true } }) : null,
    a.opportunityId ? db.growthActionAttempt.findFirst({ where: { opportunityId: { in: group.ids }, workflow: a.workflow, id: { not: a.id }, state: { in: [...REACHED_STATES] } }, select: { id: true } }) : null,
    db.growthActionAttempt.aggregate({ where: { workspaceId: a.workspaceId, state: { in: [...REACHED_STATES] }, sentAt: { gte: monthStart(readAt) } }, _sum: { costMinor: true } }),
  ]);
  const brief = parseBrief(service.brief);
  const policy = exact ?? standing;
  const payload = a.payload as { subject: string; text: string };
  const ev = (a.evidence ?? {}) as { aiRequests?: string[]; handoffReason?: string | null; aiFallback?: boolean; firstReplySentAt?: number };
  // A real send needs: the kill switch on, a real (not test) inquiry, and a working opt-out link.
  // Only choose the internal switch after re-reading workspace ownership, trial status and site.
  // A missing or disabled pilot switch cannot inherit platform sending permission, or vice versa.
  const candidate = a.workflow === INQUIRY_WORKFLOW && opp?.sourceAccountId === KOMENDLY_SITE_SOURCE;
  const desk = candidate ? await db.adsWorkspace.findUnique({ where:{ id:a.workspaceId }, select:{ownerId:true,adsPlan:true,subscriptionStatus:true,suspendedAt:true} }) : null;
  const internal = desk && pilotEligible(a.workspaceId,desk,service);
  const channelEnabled = internal ? (await db.adsFeatureFlag.findUnique({where:{key:PILOT_SEND_FLAG},select:{enabled:true}}))?.enabled === true : live;
  const sendLive = channelEnabled && opp?.mode === "live" && hasSecret;
  let result: EnforcementResult = enforce({
    policy: exact && standing
      ? { ...snapshot(exact), stopTriggers: replyLimits(standing.stopTriggers, exact.stopTriggers) }
      : policy ? snapshot(policy) : null,
    request: {
      workspaceId: a.workspaceId, workflow: a.workflow, channel: a.channel, recipient: a.recipient, idempotencyKey: a.idempotencyKey, payloadHash: a.payloadHash,
      message: payload, costMinor: a.costMinor, draftedUnderVersion: a.policyVersion, live: sendLive, aiRequests: ev.aiRequests ?? [],
      aiHandoff: Boolean(ev.handoffReason) || Boolean(ev.aiFallback),
      followUp, anchorAt: followUp && typeof ev.firstReplySentAt === "number" ? ev.firstReplySentAt : undefined,
    },
    opportunity: opp ? { workspaceId: opp.workspaceId, mode: opp.mode as "live" | "test", stage: opp.stage, consent: opp.consent as NormalizedOpportunity["consent"], contactEmail: opp.contactEmail, zip: opp.zip, occurredAt: opp.occurredAt.getTime() } : null,
    state: { now: nowFn(), readAt, paused: service.status === "paused", suppressed: Boolean(suppressedRow) || group.optedOut, duplicate: Boolean(reachedRow), spentThisMonthMinor: spent._sum.costMinor ?? 0, sentToday, recentFailures, bookingUrl: brief.bookingUrl ?? null },
  });
  if (sendLive && result.decision === "allow") {
    let ownSite = false;
    try {
      const url = new URL(service.siteUrl ?? "");
      ownSite = url.protocol === "https:" && !url.port && ["komendly.com", "www.komendly.com"].includes(url.hostname);
    } catch { /* missing or invalid site cannot qualify */ }
    if (sitePilotWorkspace || ownSite || opp?.sourceAccountId === KOMENDLY_SITE_SOURCE) {
      const workspace = desk;
      // Exact approvals cannot widen the pilot, turn on a follow-up or bypass quiet hours.
      const pilot = workspace && pilotEligible(a.workspaceId,workspace,service);
      const verifiedPricing = pilot && standing && validPilotRule(standing) && opp?.sourceObjectId.startsWith("s_pricing-")
        && (opp.details as {verified_visitor?: string}|null)?.verified_visitor === "yes";
      const permitted = ownSite && (sitePilotWorkspace === a.workspaceId || (pilot && !sitePilotWorkspace)) && service.status === "active" && service.briefConfirmedAt
        && opp?.source === "web_form" && opp.sourceAccountId === KOMENDLY_SITE_SOURCE && opp.consent === "inquiry"
        && a.workflow === INQUIRY_WORKFLOW && !exact && standing && standing.approvedAt >= service.briefConfirmedAt
        && standing.expiresAt && standing.expiresAt.getTime() > nowFn() && opp.receivedAt >= standing.approvedAt
        && workspace && standing.approvedByUserId === workspace.ownerId && !workspace.suspendedAt && a.costMinor === 0
        && (verifiedPricing || (workspace.adsPlan !== "trial" && workspace.subscriptionStatus === "active"));
      if (!permitted) result = { decision: "deny", reasons: ["outside_site_pilot"] };
    }
  }
  if (result.decision === "allow") {
    const claimed = await db.growthActionAttempt.updateMany({ where: { id: a.id, state: a.state, sendCount: a.sendCount, payloadHash: a.payloadHash }, data: { state: "unconfirmed", decision: "allow", decisionReasons: [], sendCount: { increment: 1 }, policyId: policy!.id, policyVersion: a.policyVersion ?? policy!.version } });
    if (claimed.count !== 1) return null;
    if (exact) await db.growthPolicy.update({ where: { id: exact.id }, data: { status: "used" } });
  }
  return { result, policy, opp, service, ev, payload, sendLive, brief };
}

/** Run the gate on fresh state and act on its decision. Never sends twice: a pre-send claim flips state to "unconfirmed". */
export async function dispatchAttempt(d: PipelineDeps, attemptId: string): Promise<GrowthActionAttempt | null> {
  const { db } = d;
  const nowFn = d.now ?? Date.now;
  const a = await db.growthActionAttempt.findUnique({ where: { id: attemptId } });
  if (!a || !(OPEN_STATES as readonly string[]).includes(a.state)) return a;
  const followUp = a.workflow === FOLLOW_UP_WORKFLOW;
  const live = await (followUp ? (d.followUpFlagOn?.() ?? Promise.resolve(false)) : d.flagOn()).catch(() => false);
  // Coordinate web requests, sweeps and policy changes across processes. Reserve the
  // daily slot before releasing the lock; never hold a transaction while sending mail.
  const prepared = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`growth_policy:${a.workspaceId}`}))`;
    const current = await tx.growthActionAttempt.findUnique({ where: { id: a.id } });
    if (!current || current.state !== a.state || current.sendCount !== a.sendCount || current.payloadHash !== a.payloadHash) return null;
    return prepareDispatch(tx, a, followUp, live, Boolean(d.secret), nowFn, d.sitePilotWorkspace);
  });
  if (!prepared) return db.growthActionAttempt.findUnique({ where: { id: a.id } });
  const { result, policy, opp, service, ev, payload, sendLive, brief } = prepared;
  const reasons = result.reasons as string[];
  const reasonText = result.reasons.map((r) => REASON_TEXT[r as Reason]).join(", ");
  const stampTest = async () => { if (opp?.mode === "test") await markMilestone(db, a.workspaceId, "firstTestActionAt", new Date(nowFn())); };

  // Pause holds queued work exactly where it is; resume re-runs it.
  if (result.decision === "deny" && result.reasons.includes("paused")) {
    return db.growthActionAttempt.update({ where: { id: a.id }, data: { decision: "deny", decisionReasons: reasons } });
  }
  if (result.decision === "deny") {
    const r = await db.growthActionAttempt.update({ where: { id: a.id }, data: { state: "denied", decision: "deny", decisionReasons: reasons } });
    await feed(db, a.workspaceId, K.denied, `Didn't reply to ${a.recipient ?? "an inquiry"}: ${reasonText}.`, { outcome: "skipped", dedupeKey: `inq_deny:${a.id}`, evidence: { attemptId: a.id, reasons } });
    await stampTest();
    return r;
  }
  if (result.decision === "needs_approval") {
    const r = await db.growthActionAttempt.update({ where: { id: a.id }, data: { state: "needs_approval", decision: "needs_approval", decisionReasons: reasons, policyId: a.policyId ?? policy?.id ?? null } });
    if (opp && opp.stage === "new" && ev.handoffReason) await db.growthOpportunity.update({ where: { id: opp.id }, data: { stage: "handed_off", stageAt: new Date(nowFn()) } });
    const first = await feed(db, a.workspaceId, ev.handoffReason ? K.handoff : K.needsApproval,
      ev.handoffReason ? `Handed to you: ${opp ? who(opp) : "an inquiry"} (${ev.handoffReason}). A draft reply is ready.`
        : followUp ? `A follow-up to ${opp ? who(opp) : "an inquiry"} who hasn't answered is waiting for you: ${reasonText}.` : `Reply to ${opp ? who(opp) : "an inquiry"} is waiting for you: ${reasonText}.`,
      { dedupeKey: `inq_wait:${a.id}`, evidence: { attemptId: a.id, reasons } });
    // Meta leads already got their own instant lead alert (src/lib/ads/leads): don't email the owner twice. A follow-up waits in the queue and the report; no extra email.
    if (first && opp && opp.source !== "meta_lead" && !followUp) await notifyOwner(d, a.workspaceId, opp, ev.handoffReason ?? reasonText).catch((e) => console.error("[owner-growth] notify failed", e));
    await stampTest();
    return r;
  }

  if (!sendLive) {
    const mode = opp?.mode === "test" ? "test" : "dry_run";
    const why = mode === "test" ? "Test" : !live ? "Dry run" : "Dry run (opt-out links not configured)";
    const r = await db.growthActionAttempt.update({ where: { id: a.id }, data: { state: "approved", mode, providerRef: mode } });
    await feed(db, a.workspaceId, followUp ? K.followUpDryRun : K.dryRun, `${why}: Ozzy would have ${followUp ? "followed up with" : "replied to"} ${a.recipient}. Nothing was sent.`, { dedupeKey: `inq_dry:${a.id}`, evidence: { attemptId: a.id, mode } });
    await stampTest();
    return r;
  }
  const messageId = `<growth-${a.id}@komendly.com>`;
  const name = await businessName(db, a.workspaceId, brief);
  const unsub = optOutUrl(d.appUrl, opp!.id, d.secret!);
  const text = withOptOut(payload.text, name, unsub, followUp);
  let out: SendOutcome;
  try {
    out = await d.send({ to: a.recipient!, subject: payload.subject, text, html: textToHtml(text), replyTo: service.notifyEmail ?? (await ownerEmail(db, a.workspaceId)) ?? undefined,
      headers: { "Message-ID": messageId, "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "X-Komendly-Notice": "owner-growth-reply" } });
  } catch (e) {
    out = { status: "uncertain", error: e instanceof Error ? e.message.slice(0, 300) : "send failed" };
  }
  if (out.status === "logged") return db.growthActionAttempt.update({ where: { id: a.id }, data: { state: "approved", mode: "test", providerRef: "logged" } });
  if (out.status === "not_sent") {
    const r = await db.growthActionAttempt.update({ where: { id: a.id }, data: { state: "failed", mode: "live", error: out.error.slice(0, 300) } });
    await feed(db, a.workspaceId, followUp ? K.followUp : K.replied, `Couldn't send the ${followUp ? "follow-up" : "reply"} to ${a.recipient} (mail server refused). Nothing went out.`, { outcome: "failed", dedupeKey: `inq_fail:${a.id}`, evidence: { attemptId: a.id } });
    return r;
  }
  if (out.status === "uncertain") {
    // The mail server may have accepted it before failing: never auto-retry; the owner checks.
    const r = await db.growthActionAttempt.update({ where: { id: a.id }, data: { state: "unconfirmed", mode: "live", error: out.error.slice(0, 300) } });
    await feed(db, a.workspaceId, K.replied, `A reply to ${a.recipient} may not have gone out. Check before sending again.`, { outcome: "failed", dedupeKey: `inq_unconf:${a.id}`, evidence: { attemptId: a.id } });
    return r;
  }
  const sentAt = new Date(nowFn());
  const r = await db.growthActionAttempt.update({ where: { id: a.id }, data: { state: "sent", mode: "live", providerRef: out.providerRef ?? messageId, sentAt } });
  if (followUp) {
    await feed(db, a.workspaceId, K.followUp, `Followed up with ${opp ? who(opp) : a.recipient}, who hadn't answered Ozzy's first reply.`, { dedupeKey: `inq_sent:${a.id}`, evidence: { attemptId: a.id, providerRef: out.providerRef ?? messageId, policyVersion: policy!.version, scope: policy!.scope } });
    return r;
  }
  if (opp) await db.growthOpportunity.update({ where: { id: opp.id }, data: { stage: "responded", stageAt: sentAt } });
  await markMilestone(db, a.workspaceId, "firstLiveActionAt", sentAt);
  await feed(db, a.workspaceId, K.replied, `Replied to ${opp ? who(opp) : a.recipient} ${Math.max(1, Math.round((sentAt.getTime() - (opp?.receivedAt.getTime() ?? sentAt.getTime())) / 60_000))} min after the inquiry arrived.`, { dedupeKey: `inq_sent:${a.id}`, evidence: { attemptId: a.id, providerRef: out.providerRef ?? messageId, policyVersion: policy!.version, scope: policy!.scope } });
  return r;
}

/** Owner alert (internal, like Meta lead alerts): an inquiry needs them. Not a customer send, so not behind the flag. */
async function notifyOwner(d: PipelineDeps, workspaceId: string, opp: GrowthOpportunity, why: string) {
  const service = await d.db.growthService.findUnique({ where: { workspaceId }, select: { notifyEmail: true } });
  const to = service?.notifyEmail || (await ownerEmail(d.db, workspaceId));
  if (!to) return;
  const lines = [
    `${opp.mode === "test" ? "[TEST] " : ""}New inquiry needs you: ${why}.`, "",
    `From: ${opp.contactName ?? "(no name)"} ${opp.contactEmail ? `<${opp.contactEmail}>` : ""} ${opp.contactPhone ?? ""}`.trim(),
    opp.zip ? `ZIP: ${opp.zip}` : null, opp.service ? `Service: ${opp.service}` : null, opp.message ? `\n${opp.message.slice(0, 1500)}` : null, "",
    `Ozzy drafted a reply. Approve, edit or reject it here: ${d.appUrl}/ads/growth`,
  ].filter((l) => l !== null) as string[];
  const text = lines.join("\n");
  await d.notify({ to, subject: `${opp.mode === "test" ? "[TEST] " : ""}Inquiry from ${who(opp)} needs you`, text, html: textToHtml(text) });
}

/** Opt-out (link in every reply): marks every inquiry from this address in this workspace do-not-contact and holds open replies. */
export async function optOut(db: GrowthDb, opportunityId: string, now = new Date()): Promise<{ workspaceId: string; email: string | null } | null> {
  const opp = await db.growthOpportunity.findUnique({ where: { id: opportunityId } });
  if (!opp) return null;
  const email = opp.contactEmail?.toLowerCase() ?? null;
  // Everyone linked to this person (same phone, other email) is opted out too.
  const group = await personGroup(db, opp.id);
  const where = email ? { workspaceId: opp.workspaceId, OR: [{ contactEmail: email }, { id: { in: group.ids } }] } : { id: { in: group.ids } };
  const already = opp.consent === "opted_out";
  await db.growthOpportunity.updateMany({ where, data: { consent: "opted_out", consentEvidence: `opt-out link ${now.toISOString()}` } });
  const open = await db.growthOpportunity.findMany({ where, select: { id: true } });
  await db.growthActionAttempt.updateMany({ where: { opportunityId: { in: open.map((o) => o.id) }, state: { in: [...OPEN_STATES] } }, data: { state: "denied", decision: "deny", decisionReasons: ["opted_out"] } });
  if (!already) await feed(db, opp.workspaceId, K.denied, `${who(opp)} asked not to be emailed again. Ozzy won't contact them.`, { outcome: "skipped", dedupeKey: `inq_optout:${opp.id}`, evidence: { opportunityId: opp.id } });
  return { workspaceId: opp.workspaceId, email };
}

// ---------- engine sweep ----------
export interface SweepResult { drafted: number; dispatched: number; skippedPaused: number }

/**
 * Pick up work a crash left behind: opportunities saved but never drafted, and attempts drafted but never dispatched.
 * Idempotent (unique idempotency key + atomic pre-send claim), so it is safe next to the web's own run and on restart.
 * Paused workspaces are left alone (resume re-runs their queue). Real sends still need sys_inquiry_reply (inside dispatch).
 */
export async function sweepOwnerGrowth(d: PipelineDeps, o: { limit?: number } = {}): Promise<SweepResult> {
  const { db } = d;
  const now = (d.now ?? Date.now)();
  const limit = o.limit ?? 20;
  const window = { gte: new Date(now - SWEEP_MAX_AGE_MS), lt: new Date(now - SWEEP_GRACE_MS) };
  const paused = new Set((await db.growthService.findMany({ where: { status: "paused" }, select: { workspaceId: true } })).map((s) => s.workspaceId));
  const out: SweepResult = { drafted: 0, dispatched: 0, skippedPaused: 0 };
  const orphans = await db.growthOpportunity.findMany({ where: { receivedAt: window, attempts: { none: {} }, mergedIntoId: null }, orderBy: { receivedAt: "asc" }, take: limit * 2, select: { id: true, workspaceId: true } });
  for (const opp of orphans) {
    if (out.drafted >= limit) break;
    if (paused.has(opp.workspaceId)) { out.skippedPaused++; continue; }
    try {
      if (await processOpportunity(d, opp.id)) out.drafted++;
    } catch (e) {
      console.error("[owner-growth] sweep draft failed", opp.id, e instanceof Error ? e.message : e);
    }
  }
  const stuck = await db.growthActionAttempt.findMany({ where: { state: "drafted", createdAt: window }, orderBy: { createdAt: "asc" }, take: limit * 2, select: { id: true, workspaceId: true } });
  for (const a of stuck) {
    if (out.dispatched >= limit) break;
    if (paused.has(a.workspaceId)) { out.skippedPaused++; continue; }
    try {
      await dispatchAttempt(d, a.id);
      out.dispatched++;
    } catch (e) {
      console.error("[owner-growth] sweep dispatch failed", a.id, e instanceof Error ? e.message : e);
    }
  }
  return out;
}
