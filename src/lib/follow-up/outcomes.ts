// THE evidence definition for follow-up and store outcomes (pure TS + zod; engine COPYs this file). Reporting is based
// on provider records, not timing proximity or a delivery receipt. Every owner-facing count, digest, export and
// revenue/optimizer input reads outcomes through claimsOf()/tallyOutcomes(); the live worker writes them with decideOutcome().
//  - acquisition: Shopify recorded the buyer's visit arriving through a Komendly-tagged ad link (utm_source=komendly + ad id).
//  - assist:      Shopify recorded a visit through Ozzy's tagged follow-up email link (utm_campaign=ozzy_follow_up + action tag),
//                 resolving to a follow-up this workspace actually sent before the order.
//  - association: the same customer ordered within 14 days after a delivered follow-up, with no source evidence.
//                 Shown as timing only; never counted as a result Ozzy caused.
// A result (`linked`) needs acquisition or assist. One order is one outcome row (id from the order id) and is counted once
// even when it has both an acquisition link and a later assist. Test orders, test-mode sends and internal stores never count.
import { z } from "zod";
import { PILOT_SHOP } from "../shopify/fixture-payment";

export const ASSOCIATION_WINDOW_MS = 14 * 24 * 3_600_000;
const PAID_STATES = ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"];

/** Komendly's own Shopify pilot/fixture store: every record from it is internal test data. */
export const isInternalShop = (shopDomain: string | null | undefined) => shopDomain === PILOT_SHOP;

export const outcomeProps = z.object({
  orderId: z.string(), orderName: z.string(), status: z.enum(["verified_paid", "refunded"]),
  /** True only with source evidence (acquisition or a non-test assist). Legacy rows (no evidenceVersion) set it from timing. */
  matched: z.boolean(), via: z.enum(["ozzy_follow_up", "komendly_ad"]).default("ozzy_follow_up"), adId: z.string().nullable().default(null),
  actionId: z.string().nullable(), matchEvidence: z.string().nullable(), amountMinor: z.number().int(), refundedMinor: z.number().int(),
  currency: z.string(), at: z.number(), test: z.boolean(),
  evidenceVersion: z.literal(2).optional(),
  acquisition: z.object({ adId: z.string(), evidence: z.string() }).nullable().optional(),
  assist: z.object({ actionId: z.string(), evidence: z.string(), test: z.boolean() }).nullable().optional(),
  association: z.object({ actionId: z.string(), hoursAfter: z.number(), test: z.boolean() }).nullable().optional(),
});
export type OutcomeProps = z.infer<typeof outcomeProps>;

export interface OutcomeClaims { test: boolean; acquisition: boolean; assist: boolean; association: boolean; linked: boolean; adId: string | null }
/** What an outcome row may claim. Legacy rows: via=komendly_ad had UTM evidence (acquisition); via=ozzy_follow_up was
 *  timing only (association). */
export function claimsOf(p: OutcomeProps): OutcomeClaims {
  if (p.test) return { test: true, acquisition: false, assist: false, association: false, linked: false, adId: null };
  const v2 = p.evidenceVersion === 2;
  const acquisition = v2 ? Boolean(p.acquisition) : p.via === "komendly_ad" && Boolean(p.adId);
  const assist = v2 ? Boolean(p.assist && !p.assist.test) : false;
  const association = !assist && (v2 ? Boolean(p.association && !p.association.test) : p.via === "ozzy_follow_up" && Boolean(p.actionId));
  return { test: false, acquisition, assist, association, linked: acquisition || assist, adId: acquisition ? (p.acquisition?.adId ?? p.adId) : null };
}

export interface OutcomeTally {
  /** Distinct non-test orders with any outcome row. */ orders: number;
  /** Orders with source evidence (acquisition and/or assist), each counted once. */ linkedOrders: number; linkedNetMinor: number;
  acquisitionOrders: number; acquisitionNetMinor: number;
  assistOrders: number; assistNetMinor: number;
  /** Timing-only (same customer within 14 days, no source evidence). Never a result. */ associatedOrders: number; associatedNetMinor: number;
  refundedMinor: number; currency: string | null;
}
/** Owner-facing totals. Dedupes by order id (last row wins), drops test rows, nets recorded refunds. */
export function tallyOutcomes(rows: ReadonlyArray<OutcomeProps>): OutcomeTally {
  const byOrder = new Map<string, OutcomeProps>();
  for (const r of rows) if (!r.test) byOrder.set(r.orderId, r);
  const t: OutcomeTally = { orders: 0, linkedOrders: 0, linkedNetMinor: 0, acquisitionOrders: 0, acquisitionNetMinor: 0, assistOrders: 0, assistNetMinor: 0, associatedOrders: 0, associatedNetMinor: 0, refundedMinor: 0, currency: null };
  for (const o of byOrder.values()) {
    const c = claimsOf(o); const net = o.amountMinor - o.refundedMinor;
    if (!c.linked && !c.association) continue;
    t.orders++; t.refundedMinor += o.refundedMinor; t.currency ??= o.currency;
    if (c.linked) { t.linkedOrders++; t.linkedNetMinor += net; }
    if (c.acquisition) { t.acquisitionOrders++; t.acquisitionNetMinor += net; }
    if (c.assist) { t.assistOrders++; t.assistNetMinor += net; }
    if (c.association) { t.associatedOrders++; t.associatedNetMinor += net; }
  }
  return t;
}

/** Parses stored outcome props (AdsEvent follow_up_outcome) for the readers above; invalid rows are dropped. */
export const parseOutcomes = (rows: ReadonlyArray<unknown>): OutcomeProps[] => rows.flatMap((r) => { const p = outcomeProps.safeParse(r); return p.success ? [p.data] : []; });

export interface OutcomeOrder {
  id: string; name: string; createdAt: number; test: boolean; financial: string; cancelled: boolean;
  customerRef: string | null; komendlyAdId: string | null; followUpActionId?: string | null;
  total: { amountMinor: number; currency: string }; refundedMinor: number;
}
export interface SentFollowUp { id: string; at: number; customerRef: string; test: boolean }

/** The one rule the live worker uses to record an order outcome (null = nothing to record). `sent` = follow-ups this
 *  workspace delivered (status sent). `internal` = the source itself is test/internal (pilot store). */
export function decideOutcome(o: OutcomeOrder, sent: ReadonlyArray<SentFollowUp>, ctx: { internal: boolean }): OutcomeProps | null {
  if (o.cancelled || !PAID_STATES.includes(o.financial)) return null;
  const acquisition = o.komendlyAdId ? { adId: o.komendlyAdId, evidence: `Shopify order ${o.name}: the buyer's visit came from Komendly ad ${o.komendlyAdId} (utm_source=komendly)` } : null;
  const tagged = o.followUpActionId ? sent.find((a) => a.id === o.followUpActionId && a.at < o.createdAt) : undefined;
  const assist = tagged ? { actionId: tagged.id, test: tagged.test, evidence: `Shopify order ${o.name}: the buyer's visit came through Ozzy's follow-up email link (utm_campaign=ozzy_follow_up)` } : null;
  const near = !assist && o.customerRef ? sent.filter((a) => a.customerRef === o.customerRef && a.at < o.createdAt && o.createdAt - a.at <= ASSOCIATION_WINDOW_MS).sort((a, b) => b.at - a.at)[0] : undefined;
  const association = near ? { actionId: near.id, test: near.test, hoursAfter: Math.round((o.createdAt - near.at) / 3_600_000) } : null;
  if (!acquisition && !assist && !association) return null;
  const evidence = [acquisition?.evidence, assist && !assist.test ? assist.evidence : null,
    association && !association.test ? `Same customer ordered ${association.hoursAfter}h after Ozzy's email. Timing only (no tagged link), so it isn't counted as Ozzy's result.` : null].filter(Boolean).join(" ");
  return outcomeProps.parse({
    orderId: o.id, orderName: o.name, status: o.refundedMinor > 0 ? "refunded" : "verified_paid",
    matched: Boolean(acquisition || (assist && !assist.test)), via: acquisition ? "komendly_ad" : "ozzy_follow_up", adId: acquisition?.adId ?? null,
    actionId: assist?.actionId ?? association?.actionId ?? null, matchEvidence: evidence || null,
    amountMinor: o.total.amountMinor, refundedMinor: o.refundedMinor, currency: o.total.currency, at: o.createdAt,
    // Linked only through test-mode sends (allowlisted internal inboxes) = a test record too.
    test: o.test || ctx.internal || !(acquisition || (assist && !assist.test) || (association && !association.test)),
    evidenceVersion: 2, acquisition, assist, association,
  });
}

export type OrderRef = { workspaceId: string; source: string; orderId: string };
type Evidence = OrderRef & { sourceEventId: string; test: boolean; currency: string; amountMinor: number };
export type OrderEvidence = Evidence & ({ kind: "paid" } | { kind: "processed_refund"; refundId: string });
export interface OrderMatch {
  order: OrderRef;
  /** A match must link an explicit source record to this action, not just a buyer or timestamp. */
  actionKey: string;
  sourceRecordId: string;
  matchEvidenceId: string;
}

const sameOrder = (left: OrderRef, right: OrderRef) =>
  left.workspaceId === right.workspaceId && left.source === right.source && left.orderId === right.orderId;

function invalid(row: OrderEvidence) {
  return !row.sourceEventId.trim() || !/^[A-Z]{3}$/.test(row.currency) || !Number.isSafeInteger(row.amountMinor) || row.amountMinor < 0 ||
    (row.kind === "processed_refund" && !row.refundId.trim());
}

export function reportOrder(order: OrderRef, evidence: ReadonlyArray<OrderEvidence>, match?: OrderMatch) {
  const relevant = evidence.filter((row) => !row.test && sameOrder(order, row));
  const paid = relevant.find((row) => row.kind === "paid");
  if (!paid) return { status: "unknown", reason: "no_paid_evidence" } as const;
  const byRefund = new Map<string, number>();
  for (const row of relevant) {
    if (invalid(row) || row.currency !== paid.currency || (row.kind === "paid" && row.amountMinor !== paid.amountMinor)) {
      return { status: "unknown", reason: "conflicting_evidence" } as const;
    }
    if (row.kind === "processed_refund") {
      const prior = byRefund.get(row.refundId);
      if (prior !== undefined && prior !== row.amountMinor) return { status: "unknown", reason: "conflicting_evidence" } as const;
      byRefund.set(row.refundId, row.amountMinor);
    }
  }
  const refundedMinor = [...byRefund.values()].reduce((sum, value) => sum + value, 0);
  if (refundedMinor > paid.amountMinor) return { status: "unknown", reason: "conflicting_evidence" } as const;
  const matched = match && sameOrder(order, match.order) && match.actionKey.trim() && match.sourceRecordId.trim() && match.matchEvidenceId.trim() ? match : null;
  return {
    status: "verified_paid",
    currency: paid.currency,
    paidMinor: paid.amountMinor,
    recordedRefundMinor: refundedMinor,
    netOfRecordedRefundsMinor: paid.amountMinor - refundedMinor,
    evidenceIds: [...new Set(relevant.map((row) => row.sourceEventId))].sort(),
    matchedActionKey: matched?.actionKey ?? null,
    matchEvidenceId: matched?.matchEvidenceId ?? null,
  } as const;
}
