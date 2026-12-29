// Owner growth service, batch 2: verified results + every channel in one inbox. Prisma/Next glue.
// - Stripe: read-only restricted key (sealed with ADS_TOKEN_KEY), polled hourly by /api/cron/owner-growth.
// - Jobber: the existing Marketplace connection; REQUEST_CREATE -> inquiry, INVOICE_* with money collected -> verified payment.
// - Meta lead ads: each stored MetaLead is mirrored into GrowthOpportunity (source meta_lead).
// - Coverage per channel, the rolling results summary and the opt-in weekly digest (flag sys_growth_digest).
// Evidence rules: docs/product/owner-growth-service.md ("Verified results").
import { after } from "next/server";
import type { AdsWorkspace, GrowthOpportunity } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { appBaseUrl, sendAdsMail } from "@/lib/ads/mailer";
import { isPaidWorkspace } from "@/lib/ads/billing-gates";
import { getPlan } from "@/lib/ads/billing-config";
import { AdsHttpError } from "@/lib/ads/workspace";
import type { TeamAccess } from "@/lib/ads/team/server";
import { decryptToken, encryptToken, tokenKey } from "@/lib/ads/meta/core/crypto";
import { systemEnabled } from "@/lib/growth/systems";
import { GROWTH_TOPICS, jobberEnv, type JobberWebhook } from "@/lib/integrations/jobber/core";
import { fetchInvoice, fetchRequest, JobberAuthError } from "@/lib/integrations/jobber/graphql";
import { accessToken, CONNECTION_EVENT, findConnection, WEBHOOK_EVENT } from "@/lib/integrations/jobber/server";
import { GROWTH_ACTION_KINDS as K, GROWTH_DIGEST_FLAG, INQUIRY_WORKFLOW, type NormalizedOpportunity } from "./contracts";
import { businessName, feed, isUniqueViolation, markMilestone, who } from "./pipeline";
import { applyRefunds, matchPayment, metaLeadToOpportunity, opportunityOutcome, type MetaLeadRow, type PaymentInput } from "./results";
import { isMetaLeadReviewWorkspace } from "@/lib/ads/meta/review-policy";
import type { ConnectionStatus, NormalizedEvent } from "./providers/contract";
import { getProvider } from "./providers/registry";
import { checkKeyShape, fetchStripeBatch, probeKey, StripeKeyError } from "./stripe-read";
import { buildSummary, coverage, renderDigest, type ChannelCoverage, type ResultsSummary } from "./summary";

const db = prisma;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const OPEN_STAGES = ["new", "responded", "handed_off", "qualified", "booked", "cancelled", "no_show", "held", "quoted"];

function sealKey(): Buffer {
  try {
    return tokenKey(process.env.ADS_TOKEN_KEY);
  } catch {
    throw new AdsHttpError(503, "unavailable", "Connecting Stripe isn't available right now. Try again later.");
  }
}
const canDecide = (a: TeamAccess) => a.role === "owner" || a.role === "admin";
function requireDecider(a: TeamAccess) {
  if (!canDecide(a)) throw new AdsHttpError(403, "owner_only", "Only the account owner or an admin can change connections.");
}

// ---------- opportunities from other channels ----------
async function storeOpportunity(workspaceId: string, n: NormalizedOpportunity, consentEvidence: string, now: Date): Promise<GrowthOpportunity | null> {
  try {
    const opp = await db.growthOpportunity.create({
      data: {
        workspaceId, source: n.source, sourceObjectId: n.sourceObjectId, mode: n.mode, consent: n.consent, consentEvidence,
        contactName: n.contactName, contactEmail: n.contactEmail, contactPhone: n.contactPhone, zip: n.zip, service: n.service, message: n.message,
        details: n.details, occurredAt: new Date(n.occurredAt), receivedAt: now,
      },
    });
    const via = n.source === "meta_lead" ? " (Facebook/Instagram lead ad)" : n.source === "jobber" ? " (Jobber request)" : "";
    await feed(db, workspaceId, K.received, `New inquiry from ${who(opp)}${via}.`, { dedupeKey: `inq_rx:${opp.id}`, evidence: { opportunityId: opp.id, source: n.source, mode: n.mode } });
    return opp;
  } catch (e) {
    if (isUniqueViolation(e)) return null;
    throw e;
  }
}

/** Run the reply pipeline after the response when we're inside a request; the engine sweep covers anything this misses. */
function processLater(opportunityId: string) {
  const run = async () => {
    const { processOpportunity } = await import("./server");
    await processOpportunity(opportunityId).catch((e) => console.error("[owner-growth] process failed", opportunityId, e));
  };
  try {
    after(run);
  } catch {
    // Outside a request scope (cron): the engine sweep drafts it within a few minutes.
  }
}

/**
 * Meta lead (already stored in MetaLead) -> GrowthOpportunity, for workspaces that use the growth service. Idempotent
 * (unique on workspace + source + leadgen id). The lead alert email already went to the owner, so no second alert.
 */
export async function mirrorMetaLead(lead: MetaLeadRow & { workspaceId: string }, o: { process?: boolean; now?: Date } = {}): Promise<GrowthOpportunity | null> {
  const svc = await db.growthService.findUnique({ where: { workspaceId: lead.workspaceId }, select: { id: true } });
  if (!svc) return null;
  const n = metaLeadToOpportunity(lead);
  if (!n) return null;
  const review = isMetaLeadReviewWorkspace(lead.workspaceId);
  const opp = await storeOpportunity(lead.workspaceId, review ? { ...n, mode: "test" } : n, review ? "Meta review test form" : "submitted the business's Meta lead form", o.now ?? new Date());
  if (opp && o.process !== false) processLater(opp.id);
  return opp;
}

/** Catch-up for leads the webhook stored before the mirror ran (or before the workspace set up the service). */
export async function mirrorRecentMetaLeads(now = new Date(), days = 7): Promise<number> {
  const svcs = await db.growthService.findMany({ select: { workspaceId: true } });
  if (!svcs.length) return 0;
  const leads = await db.metaLead.findMany({ where: { workspaceId: { in: svcs.map((s) => s.workspaceId) }, receivedAt: { gte: new Date(now.getTime() - days * DAY) }, deletedAt: null }, take: 500 });
  if (!leads.length) return 0;
  const have = new Set((await db.growthOpportunity.findMany({ where: { source: "meta_lead", sourceObjectId: { in: leads.map((l) => l.leadgenId) } }, select: { workspaceId: true, sourceObjectId: true } })).map((o) => `${o.workspaceId}:${o.sourceObjectId}`));
  let n = 0;
  for (const l of leads) {
    if (have.has(`${l.workspaceId}:${l.leadgenId}`)) continue;
    if (await mirrorMetaLead(l, { process: false, now })) n++;
  }
  return n;
}

// ---------- verified payments ----------
export async function recomputeOutcome(opportunityId: string, now: Date) {
  const opp = await db.growthOpportunity.findUnique({ where: { id: opportunityId } });
  if (!opp) return;
  const pays = await db.growthPayment.findMany({ where: { opportunityId, mode: opp.mode } });
  const o = opportunityOutcome(pays.map((p) => ({ providerPaymentId: p.providerPaymentId, amountMinor: p.amountMinor, refundedMinor: p.refundedMinor, currency: p.currency, link: p.link, occurredAt: p.occurredAt.getTime() })));
  if (!o) return;
  const firstTime = opp.outcomeEvidence !== "provider";
  await db.growthOpportunity.update({
    where: { id: opp.id },
    data: { outcome: o.outcome, outcomeEvidence: "provider", outcomeValueMinor: o.valueMinor, currency: o.currency, outcomeAt: o.outcomeAt, outcomeRef: o.outcomeRef, outcomeLink: o.outcomeLink, stage: o.outcome === "won" ? "won" : "closed", stageAt: now },
  });
  if (opp.mode === "live" && o.outcome === "won") await markMilestone(db, opp.workspaceId, "firstVerifiedResultAt", now);
  if (firstTime && opp.mode === "live") {
    const how = o.outcomeLink === "reference" ? "linked by its invoice/job reference" : "same customer email (association only, not counted as Ozzy's)";
    await feed(db, opp.workspaceId, K.paymentVerified, `Verified payment from ${who(opp)}: ${(o.valueMinor / 100).toLocaleString("en-US", { style: "currency", currency: o.currency })}, ${how}.`, { dedupeKey: `pay_verified:${opp.id}`, evidence: { opportunityId: opp.id, outcomeRef: o.outcomeRef, link: o.outcomeLink } });
  }
}

/** Store one provider payment once (unique provider id), tie it to an inquiry if it can be, and update that inquiry's outcome. */
export async function recordPayment(workspaceId: string, p: PaymentInput, now = new Date()): Promise<{ status: "new" | "updated" | "same"; opportunityId: string | null }> {
  const key = { workspaceId_provider_providerPaymentId: { workspaceId, provider: p.provider, providerPaymentId: p.providerPaymentId } };
  const existing = await db.growthPayment.findUnique({ where: key });
  if (existing) {
    // Jobber partial payments grow the collected amount on the same invoice: update it, never add a second record.
    if (existing.amountMinor === p.amountMinor) return { status: "same", opportunityId: existing.opportunityId };
    const r = applyRefunds({ amountMinor: p.amountMinor, refundedMinor: existing.refundedMinor, refundIds: existing.refundIds }, []);
    await db.growthPayment.update({ where: { id: existing.id }, data: { amountMinor: p.amountMinor, status: r.status } });
    if (existing.opportunityId) await recomputeOutcome(existing.opportunityId, now);
    return { status: "updated", opportunityId: existing.opportunityId };
  }
  const candidates = await db.growthOpportunity.findMany({
    where: { workspaceId, mode: p.mode, OR: [...(p.reference ? [{ id: p.reference }, { source: p.provider, sourceObjectId: p.reference }] : []), ...(p.customerEmail ? [{ contactEmail: p.customerEmail }] : [])] },
    select: { id: true, mode: true, source: true, sourceObjectId: true, contactEmail: true, receivedAt: true }, orderBy: { receivedAt: "desc" }, take: 50,
  });
  const m = (p.reference || p.customerEmail) ? matchPayment(p, candidates.map((c) => ({ ...c, receivedAt: c.receivedAt.getTime() }))) : null;
  try {
    await db.growthPayment.create({
      data: {
        workspaceId, provider: p.provider, providerPaymentId: p.providerPaymentId, kind: p.kind, mode: p.mode, amountMinor: p.amountMinor, currency: p.currency,
        customerEmail: p.customerEmail, paymentIntentId: p.paymentIntentId ?? null, reference: p.reference, opportunityId: m?.opportunityId ?? null, link: m?.link ?? null,
        occurredAt: new Date(p.occurredAt), receivedAt: now,
      },
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { status: "same", opportunityId: null };
    throw e;
  }
  if (m) await recomputeOutcome(m.opportunityId, now);
  return { status: "new", opportunityId: m?.opportunityId ?? null };
}

/** Stripe refunds -> the payment they belong to (by payment intent), each refund counted once. */
export async function applyStripeRefunds(workspaceId: string, refunds: Array<{ id: string; amount: number; currency: string; payment_intent: string | null }>, now = new Date()): Promise<number> {
  const byPi = new Map<string, typeof refunds>();
  for (const r of refunds) if (r.payment_intent) byPi.set(r.payment_intent, [...(byPi.get(r.payment_intent) ?? []), r]);
  let changed = 0;
  for (const [pi, rs] of byPi) {
    const pay = await db.growthPayment.findFirst({ where: { workspaceId, provider: "stripe", paymentIntentId: pi } });
    if (!pay) continue;
    const r = applyRefunds(pay, rs);
    if (!r.changed) continue;
    await db.growthPayment.update({ where: { id: pay.id }, data: { refundedMinor: r.refundedMinor, refundIds: r.refundIds, status: r.status } });
    if (pay.opportunityId) await recomputeOutcome(pay.opportunityId, now);
    changed++;
  }
  return changed;
}

// ---------- Stripe connection ----------
export async function connectStripe(a: TeamAccess, rawKey: unknown, deps: { fetch?: typeof fetch } = {}) {
  requireDecider(a);
  const shape = checkKeyShape(rawKey);
  if (!shape.ok) throw new AdsHttpError(400, "invalid", shape.error);
  const key = String(rawKey).trim();
  const probe = await probeKey(deps.fetch ?? fetch, key);
  if (!probe.ok) throw new AdsHttpError(400, "stripe_key", probe.error);
  const secretEnc = encryptToken(key, sealKey());
  const ws = a.workspace.id;
  await db.growthConnection.upsert({
    where: { workspaceId_provider: { workspaceId: ws, provider: "stripe" } },
    create: { workspaceId: ws, provider: "stripe", status: "connected", mode: shape.mode, secretEnc, accountLabel: shape.label },
    update: { status: "connected", mode: shape.mode, secretEnc, accountLabel: shape.label, lastError: null, lastOkAt: null },
  });
  await feed(db, ws, K.sourceConnected, `You connected Stripe (${shape.label}, read-only). Paid invoices and checkouts now count as verified results.`);
  await syncStripe(ws, deps).catch((e) => console.error("[owner-growth] first stripe sync failed", e));
}

export async function disconnectStripe(a: TeamAccess) {
  requireDecider(a);
  await db.growthConnection.updateMany({ where: { workspaceId: a.workspace.id, provider: "stripe" }, data: { status: "disconnected", secretEnc: null } });
  await feed(db, a.workspace.id, K.sourceConnected, "You disconnected Stripe. Komendly deleted the key.");
}

/** One workspace's Stripe sync. Payments dedupe on their id; refunds on theirs. Errors are kept on the connection (coverage shows them). */
export async function syncStripe(workspaceId: string, deps: { fetch?: typeof fetch; now?: Date } = {}): Promise<{ payments: number; refunds: number } | null> {
  const now = deps.now ?? new Date();
  const conn = await db.growthConnection.findUnique({ where: { workspaceId_provider: { workspaceId, provider: "stripe" } } });
  if (!conn || conn.status === "disconnected" || !conn.secretEnc) return null;
  let key: string;
  try {
    key = decryptToken(conn.secretEnc, tokenKey(process.env.ADS_TOKEN_KEY));
  } catch {
    await db.growthConnection.update({ where: { id: conn.id }, data: { lastSyncAt: now, lastError: "Can't read the stored key. Reconnect Stripe." , status: "error" } });
    return null;
  }
  const sinceMs = conn.lastOkAt ? conn.lastOkAt.getTime() - 2 * DAY : now.getTime() - 90 * DAY;
  let batch;
  try {
    batch = await fetchStripeBatch(deps.fetch ?? fetch, key, { sinceMs });
  } catch (e) {
    const auth = e instanceof StripeKeyError;
    await db.growthConnection.update({ where: { id: conn.id }, data: { lastSyncAt: now, status: auth ? "error" : conn.status, lastError: auth ? "Stripe refused the key (revoked or missing read access). Reconnect Stripe." : `Stripe sync failed: ${e instanceof Error ? e.message.slice(0, 200) : "error"}` } });
    return null;
  }
  let payments = 0;
  for (const p of batch.payments) if ((await recordPayment(workspaceId, p, now)).status !== "same") payments++;
  const refunds = await applyStripeRefunds(workspaceId, batch.refunds, now);
  const newest = Math.max(0, ...batch.payments.map((p) => p.occurredAt), ...batch.refunds.map((r) => r.created * 1000));
  await db.growthConnection.update({ where: { id: conn.id }, data: { status: "connected", lastSyncAt: now, lastOkAt: now, lastError: null, ...(newest && (!conn.lastEventAt || newest > conn.lastEventAt.getTime()) ? { lastEventAt: new Date(newest) } : {}) } });
  return { payments, refunds };
}

/** Cron: Stripe connections not synced in the last ~hour. */
export async function syncDueStripe(now = new Date(), limit = 25): Promise<number> {
  const due = await db.growthConnection.findMany({ where: { provider: "stripe", status: { in: ["connected", "error"] }, secretEnc: { not: null }, OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: new Date(now.getTime() - 55 * 60_000) } }] }, select: { workspaceId: true }, take: limit, orderBy: { lastSyncAt: "asc" } });
  let n = 0;
  for (let i = 0; i < due.length; i += 4) {
    const settled = await Promise.allSettled(due.slice(i, i + 4).map((c) => syncStripe(c.workspaceId, { now })));
    for (let j = 0; j < settled.length; j++) {
      const r = settled[j]!;
      if (r.status === "fulfilled") n++;
      else console.error("[owner-growth] stripe sync failed", due[i + j]!.workspaceId, r.reason);
    }
  }
  return n;
}

// ---------- Jobber (normalized through the provider registry: providers/existing.ts) ----------
const firstOf = <T extends NormalizedEvent["type"]>(evs: NormalizedEvent[], type: T) => evs.find((e): e is Extract<NormalizedEvent, { type: T }> => e.type === type) ?? null;

export type JobberGrowthResult = "request" | "duplicate" | "payment" | "no_payment" | "ignored" | "no_connection" | "no_growth_service" | "off" | "auth_failed" | "no_env";

/** REQUEST_CREATE -> inquiry (source jobber); INVOICE_CREATE/UPDATE with money collected -> verified payment. Run after the 200. */
export async function ingestJobberEvent(hook: JobberWebhook, deps: { fetch?: typeof fetch; now?: () => Date } = {}): Promise<JobberGrowthResult> {
  if (!(GROWTH_TOPICS as readonly string[]).includes(hook.topic) || !hook.itemId) return "ignored";
  const env = jobberEnv();
  if (!env) return "no_env";
  const conn = await findConnection(db, hook.accountId);
  if (!conn?.workspaceId || conn.props.status !== "linked") return "no_connection";
  if (!(await systemEnabled(db, "jobber"))) return "off";
  const svc = await db.growthService.findUnique({ where: { workspaceId: conn.workspaceId }, select: { id: true } });
  if (!svc) return "no_growth_service";
  const now = (deps.now ?? (() => new Date()))();
  try {
    const token = await accessToken(db, env, conn.id, deps);
    if (hook.topic === "REQUEST_CREATE") {
      const n = firstOf(getProvider("jobber").normalize.request!(await fetchRequest(env, token, hook.itemId, deps.fetch ?? fetch), { now: now.getTime() }), "opportunity")?.opportunity;
      if (!n) return "ignored";
      const opp = await storeOpportunity(conn.workspaceId, n, "sent a request to the business in Jobber", now);
      if (!opp) return "duplicate";
      const { processOpportunity } = await import("./server");
      await processOpportunity(opp.id);
      return "request";
    }
    const inv = await fetchInvoice(env, token, hook.itemId, deps.fetch ?? fetch);
    const p = firstOf(getProvider("jobber").normalize.invoice!(inv, { now: now.getTime() }), "payment")?.payment ?? null;
    if (!p) return "no_payment";
    await recordPayment(conn.workspaceId, p, now);
    return "payment";
  } catch (e) {
    if (e instanceof JobberAuthError) return "auth_failed";
    throw e;
  }
}

// ---------- coverage + summary ----------
export interface ResultsBlock {
  channels: ChannelCoverage[];
  summary: ResultsSummary;
  stripe: { status: string; mode: string; label: string | null; lastOkAt: string | null; lastError: string | null } | null;
  digest: { optIn: boolean; to: string | null; available: boolean; lastSentAt: string | null };
}

const connStatus = (c: { status: string; mode: string; lastOkAt: Date | null; lastEventAt: Date | null; lastError: string | null } | null): ConnectionStatus =>
  ({ status: c?.status ?? null, mode: c?.mode ?? null, lastOkAt: c?.lastOkAt?.getTime() ?? null, lastEventAt: c?.lastEventAt?.getTime() ?? null, lastError: c?.lastError ?? null });

export async function loadResultsBlock(ws: AdsWorkspace, o: { now?: number; days?: number; paused: boolean; hasStandingPolicy: boolean; hasInboundLink: boolean }): Promise<ResultsBlock> {
  const now = o.now ?? Date.now();
  const days = o.days ?? 30;
  const from = new Date(now - days * DAY);
  const [lastWeb, metaConn, lastMeta, jobberConn, lastJobber, stripe, calcom, quickbooks, recentOpps, openOpps, payments, attempts, pending, spend, svc, owner, digestFlag] = await Promise.all([
    db.growthOpportunity.findFirst({ where: { workspaceId: ws.id, source: { in: ["web_form", "webhook", "email_forward"] } }, orderBy: { receivedAt: "desc" }, select: { receivedAt: true } }),
    db.metaConnection.findFirst({ where: { workspaceId: ws.id }, select: { id: true, pageId: true } }),
    db.metaLead.findFirst({ where: { workspaceId: ws.id }, orderBy: { receivedAt: "desc" }, select: { receivedAt: true } }),
    db.adsEvent.findFirst({ where: { name: CONNECTION_EVENT, workspaceId: ws.id }, orderBy: { createdAt: "desc" }, select: { props: true } }),
    db.adsEvent.findFirst({ where: { name: WEBHOOK_EVENT, workspaceId: ws.id }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    db.growthConnection.findUnique({ where: { workspaceId_provider: { workspaceId: ws.id, provider: "stripe" } } }),
    db.growthConnection.findUnique({ where: { workspaceId_provider: { workspaceId: ws.id, provider: "calcom" } } }),
    db.growthConnection.findUnique({ where: { workspaceId_provider: { workspaceId: ws.id, provider: "quickbooks" } } }),
    db.growthOpportunity.findMany({ where: { workspaceId: ws.id, mode: "live", mergedIntoId: null, receivedAt: { gte: from } }, include: { attempts: { select: { state: true } } }, take: 2000 }),
    db.growthOpportunity.findMany({ where: { workspaceId: ws.id, mode: "live", mergedIntoId: null, outcome: null, stage: { in: OPEN_STAGES } }, include: { attempts: { select: { state: true } } }, take: 2000 }),
    db.growthPayment.findMany({ where: { workspaceId: ws.id, mode: "live", occurredAt: { gte: from } }, take: 5000 }),
    db.growthActionAttempt.findMany({ where: { workspaceId: ws.id, workflow: INQUIRY_WORKFLOW, updatedAt: { gte: from } }, include: { opportunity: { select: { mode: true } } }, take: 5000 }),
    db.growthActionAttempt.findMany({ where: { workspaceId: ws.id, state: { in: ["needs_approval", "unconfirmed"] } }, select: { createdAt: true }, take: 500 }),
    db.adPerformanceDay.aggregate({ where: { workspaceId: ws.id, day: { gte: from.toISOString().slice(0, 10) } }, _sum: { spendMinor: true } }),
    db.growthService.findUnique({ where: { workspaceId: ws.id }, select: { digestOptIn: true, digestSentAt: true } }),
    db.user.findUnique({ where: { id: ws.ownerId }, select: { email: true } }),
    db.adsFeatureFlag.findUnique({ where: { key: GROWTH_DIGEST_FLAG }, select: { enabled: true } }).catch(() => null),
  ]);
  const channels = coverage({
    now,
    webForm: { hasLink: o.hasInboundLink, lastEventAt: lastWeb?.receivedAt.getTime() ?? null },
    meta: { connected: Boolean(metaConn?.pageId), lastEventAt: lastMeta?.receivedAt.getTime() ?? null },
    jobber: { status: (jobberConn?.props as { status?: string } | null)?.status ?? null, lastEventAt: lastJobber?.createdAt.getTime() ?? null },
    stripe: { status: stripe?.status ?? null, mode: stripe?.mode ?? null, lastOkAt: stripe?.lastOkAt?.getTime() ?? null, lastEventAt: stripe?.lastEventAt?.getTime() ?? null, lastError: stripe?.lastError ?? null },
    calcom: connStatus(calcom),
    quickbooks: connStatus(quickbooks),
  });
  const opps = new Map([...recentOpps, ...openOpps].map((x) => [x.id, x]));
  const paid = isPaidWorkspace(ws);
  const plan = paid ? getPlan(ws.adsPlan) : undefined;
  const sendCost = attempts.reduce((s, a) => s + (a.costMinor ?? 0), 0);
  const adSpend = spend._sum?.spendMinor ?? 0;
  const summary = buildSummary({
    now, days, paused: o.paused, hasStandingPolicy: o.hasStandingPolicy,
    opps: [...opps.values()].map((x) => ({
      id: x.id, mode: x.mode, stage: x.stage, receivedAt: x.receivedAt.getTime(), outcome: x.outcome, outcomeEvidence: x.outcomeEvidence, outcomeLink: x.outcomeLink ?? null,
      outcomeValueMinor: x.outcomeValueMinor, outcomeAt: x.outcomeAt?.getTime() ?? null, outcomeProofType: (x.outcomeProof as { type?: string } | null)?.type ?? null, ozzyReplied: x.attempts.some((t) => t.state === "sent" || t.state === "confirmed"),
    })),
    payments: payments.map((p) => ({ mode: p.mode, amountMinor: p.amountMinor, refundedMinor: p.refundedMinor, currency: p.currency, occurredAt: p.occurredAt.getTime(), opportunityId: p.opportunityId, link: p.link })),
    attempts: attempts.map((t) => ({ state: t.state, mode: t.mode, createdAt: t.createdAt.getTime(), sentAt: t.sentAt?.getTime() ?? null, updatedAt: t.updatedAt.getTime(), handoff: Boolean((t.evidence as { handoffReason?: string | null } | null)?.handoffReason), test: t.opportunity?.mode === "test" })),
    pendingCreatedAt: pending.map((p) => p.createdAt.getTime()),
    coverage: channels,
    costs: {
      feeMinor: plan ? plan.priceCents : null, feeLabel: plan ? `${plan.name} plan, list price per month` : null, trackedSpendMinor: sendCost + adSpend,
      spendNote: adSpend ? null : "Ad spend is tracked only for Meta ads Komendly runs; other spend isn't counted.",
    },
  });
  return {
    channels, summary,
    stripe: stripe && stripe.status !== "disconnected" ? { status: stripe.status, mode: stripe.mode, label: stripe.accountLabel, lastOkAt: stripe.lastOkAt?.toISOString() ?? null, lastError: stripe.lastError } : null,
    digest: { optIn: Boolean(svc?.digestOptIn), to: owner?.email ?? null, available: Boolean(digestFlag?.enabled), lastSentAt: svc?.digestSentAt?.toISOString() ?? null },
  };
}

// ---------- weekly digest ----------
export async function setDigest(a: TeamAccess, on: unknown) {
  if (typeof on !== "boolean") throw new AdsHttpError(400, "invalid", "Choose on or off.");
  if (a.role !== "owner") throw new AdsHttpError(403, "owner_only", "The weekly email goes to the account owner, so only they can turn it on or off.");
  await db.growthService.upsert({ where: { workspaceId: a.workspace.id }, create: { workspaceId: a.workspace.id, digestOptIn: on }, update: { digestOptIn: on } });
}

const DIGEST_EVERY_MS = 7 * DAY - 2 * HOUR; // hourly cron: allow a little drift so it lands about the same time each week

/** Opted-in owners whose last digest is a week old. Off unless AdsFeatureFlag sys_growth_digest is on (EMERGENCY_FLAGS). */
export async function sendDueDigests(origin: string, now = new Date(), deps: { send?: typeof sendAdsMail; limit?: number } = {}): Promise<{ sent: number; skipped?: string }> {
  const flag = await db.adsFeatureFlag.findUnique({ where: { key: GROWTH_DIGEST_FLAG }, select: { enabled: true } }).catch(() => null);
  if (!flag?.enabled) return { sent: 0, skipped: `flag ${GROWTH_DIGEST_FLAG} is off` };
  const cutoff = new Date(now.getTime() - DIGEST_EVERY_MS);
  const due = await db.growthService.findMany({ where: { digestOptIn: true, OR: [{ digestSentAt: null }, { digestSentAt: { lt: cutoff } }] }, take: deps.limit ?? 50 });
  const send = deps.send ?? sendAdsMail;
  const url = `${appBaseUrl(origin)}/ads/growth`;
  let sent = 0;
  for (const svc of due) {
    // Claim before sending (compare-and-set on the previous value): a concurrent run can't send the same week twice.
    const claim = await db.growthService.updateMany({ where: { id: svc.id, digestOptIn: true, digestSentAt: svc.digestSentAt }, data: { digestSentAt: now } });
    if (claim.count !== 1) continue;
    try {
      const ws = await db.adsWorkspace.findUnique({ where: { id: svc.workspaceId } });
      const owner = ws ? await db.user.findUnique({ where: { id: ws.ownerId }, select: { email: true } }) : null;
      if (!ws || ws.suspendedAt || !owner?.email) continue;
      const policy = await db.growthPolicy.findFirst({ where: { workspaceId: ws.id, workflow: INQUIRY_WORKFLOW, scope: "standing", status: "active" }, select: { id: true } });
      // One unified report (results + Meta + heartbeat, with prior-period comparison); see report-server.ts for the delivery rules.
      const { prepareWeeklyReport } = await import("./report-server");
      const prepared = await prepareWeeklyReport(ws, { brief: svc.brief, status: svc.status }, { now: now.getTime(), origin, hasStandingPolicy: Boolean(policy) });
      if ("skip" in prepared) continue;
      const m = prepared.mail;
      try {
        await send({ to: owner.email, subject: m.subject, text: m.text, html: m.html, headers: { "X-Komendly-Notice": "owner-growth-digest" } });
      } catch (e) {
        await prepared.release();
        throw e;
      }
      await prepared.done();
      sent++;
    } catch (e) {
      console.error("[owner-growth] digest failed", svc.workspaceId, e);
      await db.growthService.updateMany({ where: { id: svc.id, digestSentAt: now }, data: { digestSentAt: svc.digestSentAt } }).catch(() => undefined);
    }
  }
  return { sent };
}
