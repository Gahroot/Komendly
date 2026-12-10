// Lead retention (prd.md R6, §8): MetaLead rows are hard-deleted 180 days after receipt; rows the owner deleted
// (deletedAt set) lose their PII right away. Pure TS with a structural db type (no Prisma import), so the engine can
// call it with its own client: engine/src/jobs/lead-retention.ts.
// The owner growth service mirrors each lead's name/email/phone/ZIP/answers into GrowthOpportunity (+ drafts in
// GrowthActionAttempt, activity lines in MarketingAction): that PII follows the SAME schedule (180 days, or at once when the
// owner deletes the lead). Stage / outcome / value / dates stay, so counts and results survive; only personal details go.
/** MarketingAction.dedupeKey of a lead's Lead Desk line. */
export const leadActionKey = (leadgenId: string) => `lead:${leadgenId}`;

export const LEAD_RETENTION_DAYS = 180;
export const PURGED_LEAD_SUMMARY = "New lead (details removed)";

/** Rows received before this instant are deleted. */
export function leadRetentionCutoff(now: Date, days = LEAD_RETENTION_DAYS): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

export function isLeadExpired(receivedAt: Date, now: Date, days = LEAD_RETENTION_DAYS): boolean {
  return receivedAt.getTime() < leadRetentionCutoff(now, days).getTime();
}

type Where = Record<string, unknown>;
export interface LeadRetentionDb {
  metaLead: {
    findMany(args: { where: Where; select: { id: true; leadgenId: true }; take: number }): Promise<Array<{ id: string; leadgenId: string }>>;
    deleteMany(args: { where: Where }): Promise<{ count: number }>;
    updateMany(args: { where: Where; data: Record<string, unknown> }): Promise<{ count: number }>;
  };
  marketingAction: { updateMany(args: { where: Where; data: Record<string, unknown> }): Promise<{ count: number }> };
  growthOpportunity: {
    findMany(args: { where: Where; select: { id: true; sourceObjectId: true }; take: number }): Promise<Array<{ id: string; sourceObjectId: string }>>;
    updateMany(args: { where: Where; data: Record<string, unknown> }): Promise<{ count: number }>;
  };
  growthActionAttempt: {
    findMany(args: { where: Where; select: { id: true }; take: number }): Promise<Array<{ id: string }>>;
    updateMany(args: { where: Where; data: Record<string, unknown> }): Promise<{ count: number }>;
  };
}

/** What replaces a mirrored lead's message / drafts once its personal details are removed. */
export const REDACTED_TEXT = "(details removed)";
const GROWTH_PII_LEFT = [{ contactName: { not: null } }, { contactEmail: { not: null } }, { contactPhone: { not: null } }, { zip: { not: null } }, { message: { not: null } }, { service: { not: null } }];
/** MarketingAction.dedupeKey prefixes (src/lib/owner-growth/pipeline.ts feed) that carry an inquiry's name in the summary. */
const OPP_FEED_KEYS = ["inq_rx", "inq_optout", "merge", "pay_verified"];
const ATTEMPT_FEED_KEYS = ["inq_deny", "inq_dry", "inq_fail", "inq_rej", "inq_sent", "inq_unconf", "inq_wait"];
const PENDING_STATES = ["needs_approval", "drafted", "unconfirmed", "approved"];

/**
 * Remove the personal details of the GrowthOpportunity rows (and their drafts + activity lines) given by id.
 * Keeps stage, outcome, value, dates, source and counts. A still-pending draft is rejected so nothing can send a blanked mail.
 * Idempotent.
 */
export async function redactGrowthOpportunities(ids: string[], db: LeadRetentionDb): Promise<number> {
  if (!ids.length) return 0;
  const attempts = await db.growthActionAttempt.findMany({ where: { opportunityId: { in: ids } }, select: { id: true }, take: 5000 });
  const attemptIds = attempts.map((a) => a.id);
  await db.growthActionAttempt.updateMany({ where: { opportunityId: { in: ids }, state: { in: PENDING_STATES } }, data: { state: "rejected", decision: "deny", decisionReasons: ["lead_data_removed"] } });
  if (attemptIds.length) await db.growthActionAttempt.updateMany({ where: { id: { in: attemptIds } }, data: { recipient: null, payload: { subject: REDACTED_TEXT, text: REDACTED_TEXT }, evidence: { redacted: true }, error: null } });
  const keys = [...ids.flatMap((id) => OPP_FEED_KEYS.map((k) => `${k}:${id}`)), ...attemptIds.flatMap((id) => ATTEMPT_FEED_KEYS.map((k) => `${k}:${id}`))];
  await db.marketingAction.updateMany({
    where: { OR: [...(keys.length ? [{ dedupeKey: { in: keys } }] : []), ...ids.map((id) => ({ dedupeKey: { endsWith: `:${id}` }, kind: "stage_updated" })), ...ids.map((id) => ({ evidence: { path: ["opportunityId"], equals: id } }))] },
    data: { summary: PURGED_LEAD_SUMMARY },
  });
  return (await db.growthOpportunity.updateMany({ where: { id: { in: ids } }, data: { contactName: null, contactEmail: null, contactPhone: null, zip: null, service: null, message: null, details: {} } })).count;
}

/** The mirrored Meta-lead opportunities for these leadgen ids (owner deleted the lead): redact now. */
export async function redactMirroredLeads(leadgenIds: string[], db: LeadRetentionDb): Promise<number> {
  if (!leadgenIds.length) return 0;
  const rows = await db.growthOpportunity.findMany({ where: { source: "meta_lead", sourceObjectId: { in: leadgenIds } }, select: { id: true, sourceObjectId: true }, take: 5000 });
  return redactGrowthOpportunities(rows.map((r) => r.id), db);
}

const PII_LEFT = [{ name: { not: null } }, { email: { not: null } }, { phone: { not: null } }, { zip: { not: null } }];

/**
 * Hard-delete MetaLead rows older than 180 days and clear the PII (name/email/phone/zip/answers) of soft-deleted rows.
 * The Lead Desk activity line ("New lead: Jane from 94110") of each affected lead is scrubbed too. Idempotent.
 */
export async function purgeOldLeads(now: Date, db: LeadRetentionDb, o: { batch?: number; maxRounds?: number } = {}): Promise<{ deleted: number; scrubbed: number; growthRedacted: number }> {
  const batch = o.batch ?? 500;
  const cutoff = leadRetentionCutoff(now);
  const scrubActions = (leadgenIds: string[]) =>
    leadgenIds.length ? db.marketingAction.updateMany({ where: { dedupeKey: { in: leadgenIds.map(leadActionKey) } }, data: { summary: PURGED_LEAD_SUMMARY } }) : Promise.resolve({ count: 0 });
  let deleted = 0;
  let scrubbed = 0;
  let growthRedacted = 0;
  for (let round = 0; round < (o.maxRounds ?? 20); round++) {
    const rows = await db.metaLead.findMany({ where: { receivedAt: { lt: cutoff } }, select: { id: true, leadgenId: true }, take: batch });
    if (!rows.length) break;
    deleted += (await db.metaLead.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } })).count;
    await scrubActions(rows.map((r) => r.leadgenId));
    growthRedacted += await redactMirroredLeads(rows.map((r) => r.leadgenId), db);
    if (rows.length < batch) break;
  }
  // Mirrors whose MetaLead is already gone (purged before this existed, or never stored): same 180-day rule on the mirror itself.
  for (let round = 0; round < (o.maxRounds ?? 20); round++) {
    const rows = await db.growthOpportunity.findMany({ where: { source: "meta_lead", occurredAt: { lt: cutoff }, OR: GROWTH_PII_LEFT }, select: { id: true, sourceObjectId: true }, take: batch });
    if (!rows.length) break;
    growthRedacted += await redactGrowthOpportunities(rows.map((r) => r.id), db);
    if (rows.length < batch) break;
  }
  for (let round = 0; round < (o.maxRounds ?? 20); round++) {
    const rows = await db.metaLead.findMany({ where: { deletedAt: { not: null }, OR: PII_LEFT }, select: { id: true, leadgenId: true }, take: batch });
    if (!rows.length) break;
    scrubbed += (await db.metaLead.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { name: null, email: null, phone: null, zip: null, answers: [] } })).count;
    await scrubActions(rows.map((r) => r.leadgenId));
    growthRedacted += await redactMirroredLeads(rows.map((r) => r.leadgenId), db);
    if (rows.length < batch) break;
  }
  return { deleted, scrubbed, growthRedacted };
}
