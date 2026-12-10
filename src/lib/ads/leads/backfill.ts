// Lead reconciliation: Meta's leadgen webhook can miss or lose a delivery, so the engine pages GET {form_id}/leads for the
// lead forms a MarketingMandate owns and stores whatever MetaLead doesn't have yet (engine/src/jobs/lead-backfill.ts).
// Dedupe is the existing unique path: findLead(leadgenId) then storeLead (plain create, null on the unique violation), the
// same functions the webhook uses (./alert.ts). Backfilled leads never email the owner twice:
//   - a lead older than the email window is stored and marked notified WITHOUT sending (it is history, not news);
//   - a lead inside the window goes through processLeadgen, whose notifiedAt claim means only one sender ever wins;
//   - a stored lead whose notifiedAt is set is never touched again.
// Pure TS (no Prisma/Next): the engine passes its own LeadAlertDeps.
import { extractLeadContact, leadSummary, parseLead, processLeadgen, type FetchLike, type LeadAlertDeps, type LeadOwner, type MetaLead } from "./alert";
import type { LeadgenChange } from "./webhook";

export const BACKFILL_EMAIL_WINDOW_MS = 2 * 60 * 60_000;
export const BACKFILL_LOOKBACK_DAYS = 14;

export interface FormLead extends MetaLead { adId: string | null }

/** One page-token-authenticated read of a form's leads, newest first, following Graph cursors (bounded). */
export async function listFormLeads(f: FetchLike, o: { pageToken: string; formId: string; graphVersion: string; sinceUnix?: number; maxPages?: number }): Promise<{ leads: FormLead[]; truncated: boolean }> {
  const out: FormLead[] = [];
  let after: string | undefined;
  const max = o.maxPages ?? 10;
  for (let page = 0; page < max; page++) {
    const q = new URLSearchParams({ fields: "id,created_time,ad_id,ad_name,field_data", limit: "100", access_token: o.pageToken });
    if (o.sinceUnix) q.set("filtering", JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: o.sinceUnix }]));
    if (after) q.set("after", after);
    const res = await f(`https://graph.facebook.com/${o.graphVersion}/${encodeURIComponent(o.formId)}/leads?${q}`, { signal: AbortSignal.timeout(15_000) });
    const json = (await res.json().catch(() => ({}))) as { data?: unknown[]; paging?: { cursors?: { after?: string }; next?: string }; error?: { message?: string } };
    if (!res.ok) throw new Error(`meta_${res.status}: ${json.error?.message ?? "request failed"}`);
    for (const raw of json.data ?? []) {
      const lead = parseLead(raw);
      if (lead) out.push({ ...lead, adId: typeof (raw as { ad_id?: unknown }).ad_id === "string" ? (raw as { ad_id: string }).ad_id : null });
    }
    after = json.paging?.next ? json.paging.cursors?.after : undefined;
    if (!after) return { leads: out, truncated: false };
  }
  return { leads: out, truncated: true };
}

export interface BackfillResult { forms: number; seen: number; stored: number; silent: number; emailed: number; skipped: number; truncated: boolean; errors: string[] }
export const emptyBackfill = (): BackfillResult => ({ forms: 0, seen: 0, stored: 0, silent: 0, emailed: 0, skipped: 0, truncated: false, errors: [] });

export interface BackfillOptions {
  now: Date;
  graphVersion: string;
  fetch: FetchLike;
  /** Leads created within this window may be emailed (when emailsAllowed); older ones are stored silently. */
  emailWindowMs?: number;
  lookbackDays?: number;
  /** False = system flag off: store missed leads, never email (recent ones stay unmarked so they can still be sent when it is on). */
  emailsAllowed: boolean;
  pageToken: string;
  maxPages?: number;
}

/** Reconcile one owner's lead forms. Per-lead errors are collected (and the lead retried next run); it never double-sends. */
export async function backfillLeads(owner: LeadOwner, forms: Array<{ formId: string; pageId: string }>, d: LeadAlertDeps, o: BackfillOptions, into: BackfillResult = emptyBackfill()): Promise<BackfillResult> {
  const windowMs = o.emailWindowMs ?? BACKFILL_EMAIL_WINDOW_MS;
  const sinceUnix = Math.floor((o.now.getTime() - (o.lookbackDays ?? BACKFILL_LOOKBACK_DAYS) * 86_400_000) / 1000);
  for (const form of forms) {
    let page: { leads: FormLead[]; truncated: boolean };
    try {
      page = await listFormLeads(o.fetch, { pageToken: o.pageToken, formId: form.formId, graphVersion: o.graphVersion, sinceUnix, maxPages: o.maxPages });
    } catch (e) {
      into.errors.push(`form ${form.formId}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
      continue;
    }
    into.forms++;
    into.truncated ||= page.truncated;
    for (const lead of page.leads) {
      into.seen++;
      try {
        await reconcileOne(owner, form, lead, d, o, windowMs, into);
      } catch (e) {
        into.errors.push(`lead ${lead.id}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
      }
    }
  }
  return into;
}

async function reconcileOne(owner: LeadOwner, form: { formId: string; pageId: string }, lead: FormLead, d: LeadAlertDeps, o: BackfillOptions, windowMs: number, into: BackfillResult): Promise<void> {
  const created = lead.createdTime ? new Date(lead.createdTime) : null;
  const when = created && !Number.isNaN(created.getTime()) ? created : null;
  const recent = !!when && o.now.getTime() - when.getTime() <= windowMs;
  const change: LeadgenChange = { pageId: form.pageId, formId: form.formId, leadgenId: lead.id, adId: lead.adId, createdTime: when ? Math.floor(when.getTime() / 1000) : null };
  const deps: LeadAlertDeps = { ...d, ownerForChange: async () => owner, getLead: async () => lead };

  const existing = await d.findLead(lead.id);
  if (existing) {
    // Stored but never emailed (e.g. the webhook's send failed and Meta stopped retrying): still news if it is recent.
    if (!existing.deletedAt && existing.workspaceId === owner.workspaceId && !existing.notifiedAt && recent && o.emailsAllowed) {
      const r = await processLeadgen(change, deps);
      if (r.outcome === "sent") into.emailed++; else into.skipped++;
    } else into.skipped++;
    return;
  }
  const contact = extractLeadContact(lead);
  const row = await d.storeLead({ ...contact, workspaceId: owner.workspaceId, leadgenId: lead.id, metaAdId: lead.adId, formId: form.formId, pageId: form.pageId, receivedAt: when ?? o.now });
  if (!row) { into.skipped++; return; } // the webhook stored it between our two reads
  into.stored++;
  if (owner.mandate) await d.recordTeamLead({ workspaceId: owner.workspaceId, leadgenId: lead.id, summary: leadSummary(contact) }).catch(() => undefined);
  if (recent && o.emailsAllowed) {
    const r = await processLeadgen(change, deps); // claims notifiedAt itself; opted-out/blocked outcomes just stay stored
    if (r.outcome === "sent") into.emailed++;
    return;
  }
  if (!recent) {
    // History: mark it handled so it can never be emailed later (by this job or a webhook retry).
    await d.claimNotify(row.id, owner.workspaceId);
    into.silent++;
  }
}
