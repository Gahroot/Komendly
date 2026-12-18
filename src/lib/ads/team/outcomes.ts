// Evidence is tied to the exact Meta lead and placement, never to a contact match.
import { latestStatuses } from '../running/lead-inbox';

export type AdOutcomes = { received: number; qualified: number; booked: number; ownerWins: number; paid: number; declined: number };
export type LeadEvidence = {
  id: string; leadgenId: string; metaAdId: string | null; receivedAt: Date;
};
export type OpportunityEvidence = {
  sourceObjectId: string; stage: string; outcome: string | null; outcomeEvidence: string | null;
  mergedIntoId: string | null;
  payments: Array<{ link: string | null; status: string; amountMinor: number; refundedMinor: number; occurredAt: Date }>;
};
export const emptyOutcomes = (): AdOutcomes => ({ received: 0, qualified: 0, booked: 0, ownerWins: 0, paid: 0, declined: 0 });

/** One inquiry per leadgen id, one paying opportunity regardless of installments or payment replays.
 * A refund removes payment credit. Not interested isn't the same as an unqualified lead. */
export function placementOutcomes(leads: LeadEvidence[], events: Array<{createdAt: Date; props: unknown}>, opportunities: OpportunityEvidence[]) {
  const statuses = latestStatuses(events);
  const opps = new Map(opportunities.map(o => [o.sourceObjectId, o]));
  const seen = new Set<string>();
  const result = new Map<string, AdOutcomes>();
  for (const l of leads) {
    const o = opps.get(l.leadgenId);
    if (!l.metaAdId || o?.mergedIntoId || seen.has(l.leadgenId)) continue;
    seen.add(l.leadgenId);
    const a = result.get(l.metaAdId) ?? emptyOutcomes();
    result.set(l.metaAdId, a);
    a.received++;
    const status = statuses.get(l.id);
    const paid = o?.payments.some(p => p.link === 'reference' && (p.status === 'paid' || p.status === 'partially_refunded') && p.amountMinor > p.refundedMinor && p.occurredAt >= l.receivedAt);
    const ownerWin = o?.outcome === 'won' && o.outcomeEvidence === 'owner';
    const booked = status === 'booked' || (!status && o?.stage === 'booked');
    if (paid) a.paid++;
    else if (ownerWin) a.ownerWins++;
    if (booked) a.booked++;
    if (paid || ownerWin || booked || o?.stage === 'qualified') a.qualified++;
    else if (status === 'not_interested') a.declined++;
  }
  return result;
}

export function combineOutcomes(rows: AdOutcomes[]): AdOutcomes {
  const sum = emptyOutcomes();
  for (const r of rows) for (const k of Object.keys(sum) as (keyof AdOutcomes)[]) sum[k] += r[k];
  return sum;
}
