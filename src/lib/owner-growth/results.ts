// Owner growth service: verified results. Pure TS (no Next/Prisma/Node imports).
// PRD "Evidence and economics": a provider payment is a VERIFIED result (counted once per provider id, refunds tracked,
// currency kept). Linking it to an inquiry: an explicit reference (Stripe metadata komendly_ref / client_reference_id,
// Jobber request -> job -> invoice) is a traceable link; the same email only is an ASSOCIATION, shown but never counted as
// Ozzy's doing. Test-mode payments only link to test inquiries and never count.
import type { NormalizedOpportunity, OutcomeLink } from "./contracts";

const DAY = 86_400_000;
/** An association needs the inquiry to come first, and the payment within this many days of it. */
export const ASSOCIATION_WINDOW_DAYS = 180;

export interface PaymentInput {
  provider: "stripe" | "jobber" | "quickbooks";
  providerPaymentId: string;
  kind: "invoice" | "checkout" | "jobber_invoice" | "qbo_payment";
  mode: "live" | "test";
  amountMinor: number;
  currency: string;
  customerEmail: string | null;
  paymentIntentId?: string | null;
  /** Explicit reference carried by the provider: a GrowthOpportunity id, or the provider's own object id (Jobber request). */
  reference: string | null;
  occurredAt: number;
}

export interface OppForMatch { id: string; mode: string; source: string; sourceObjectId: string; contactEmail: string | null; receivedAt: number }

export function matchPayment(p: Pick<PaymentInput, "provider" | "mode" | "reference" | "customerEmail" | "occurredAt">, opps: OppForMatch[]): { opportunityId: string; link: OutcomeLink } | null {
  const same = opps.filter((o) => o.mode === p.mode);
  if (p.reference) {
    const ref = same.find((o) => o.id === p.reference || (o.source === p.provider && o.sourceObjectId === p.reference));
    if (ref) return { opportunityId: ref.id, link: "reference" };
  }
  const email = p.customerEmail?.trim().toLowerCase();
  if (!email) return null;
  const assoc = same
    .filter((o) => o.contactEmail?.toLowerCase() === email && o.receivedAt <= p.occurredAt && p.occurredAt - o.receivedAt <= ASSOCIATION_WINDOW_DAYS * DAY)
    .sort((a, b) => b.receivedAt - a.receivedAt)[0];
  return assoc ? { opportunityId: assoc.id, link: "association" } : null;
}

export interface RefundInput { id: string; amount: number; currency: string }
/** Apply refunds once each (by refund id). Partial refunds keep the payment; a full refund marks it refunded. */
export function applyRefunds(p: { amountMinor: number; refundedMinor: number; refundIds: string[] }, refunds: RefundInput[]): { refundedMinor: number; refundIds: string[]; status: "paid" | "partially_refunded" | "refunded"; changed: boolean } {
  let refundedMinor = p.refundedMinor;
  const refundIds = [...p.refundIds];
  for (const r of refunds) {
    if (refundIds.includes(r.id) || !(r.amount > 0)) continue;
    refundIds.push(r.id);
    refundedMinor += r.amount;
  }
  refundedMinor = Math.min(refundedMinor, p.amountMinor);
  const status = refundedMinor <= 0 ? "paid" : refundedMinor >= p.amountMinor ? "refunded" : "partially_refunded";
  return { refundedMinor, refundIds, status, changed: refundIds.length !== p.refundIds.length };
}

export interface LinkedPayment { providerPaymentId: string; amountMinor: number; refundedMinor: number; currency: string; link: string | null; occurredAt: number }

/** The opportunity's verified outcome from its linked payments (net of refunds, in the first payment's currency). */
export function opportunityOutcome(payments: LinkedPayment[]): { outcome: "won" | "refunded"; valueMinor: number; currency: string; outcomeAt: Date; outcomeRef: string; outcomeLink: OutcomeLink } | null {
  if (!payments.length) return null;
  const sorted = [...payments].sort((a, b) => a.occurredAt - b.occurredAt);
  const currency = sorted[0]!.currency;
  const net = sorted.filter((p) => p.currency === currency).reduce((s, p) => s + Math.max(0, p.amountMinor - p.refundedMinor), 0);
  const link: OutcomeLink = sorted.some((p) => p.link === "reference") ? "reference" : "association";
  return { outcome: net > 0 ? "won" : "refunded", valueMinor: net, currency, outcomeAt: new Date(sorted[0]!.occurredAt), outcomeRef: sorted[sorted.length - 1]!.providerPaymentId, outcomeLink: link };
}

// ---------- Jobber ----------
/** Fields read from Jobber's Request (graphql.ts REQUEST_QUERY). */
export interface JobberRequest {
  id: string;
  title?: string | null;
  createdAt?: string | null;
  client?: { name?: string | null; emails?: Array<{ address?: string | null; primary?: boolean | null } | null> | null; phones?: Array<{ number?: string | null; primary?: boolean | null } | null> | null } | null;
  property?: { address?: { postalCode?: string | null } | null } | null;
}
/** Fields read from Jobber's Invoice (graphql.ts INVOICE_QUERY). */
export interface JobberInvoice {
  id: string;
  invoiceStatus?: string | null;
  issuedDate?: string | null;
  receivedDate?: string | null;
  amounts?: { total?: number | null; paymentsTotal?: number | null; invoiceBalance?: number | null } | null;
  client?: { emails?: Array<{ address?: string | null; primary?: boolean | null } | null> | null } | null;
  jobs?: { nodes?: Array<{ id?: string | null; request?: { id?: string | null } | null } | null> | null } | null;
}

const primary = <T extends { primary?: boolean | null }>(xs: Array<T | null> | null | undefined): T | null => {
  const list = (xs ?? []).filter((x): x is T => Boolean(x));
  return list.find((x) => x.primary) ?? list[0] ?? null;
};
const zip5 = (z: string | null | undefined) => (z ?? "").match(/\b\d{5}\b/)?.[0] ?? null;

/** A new Jobber request -> an opportunity (source jobber). Contact details come from the request's client. */
export function jobberRequestToOpportunity(r: JobberRequest, now: number): NormalizedOpportunity | null {
  if (!r?.id) return null;
  const email = primary(r.client?.emails)?.address?.trim().toLowerCase() || null;
  const phone = primary(r.client?.phones)?.number?.trim() || null;
  if (!email && !phone) return null;
  const at = r.createdAt ? Date.parse(r.createdAt) : NaN;
  return {
    source: "jobber", sourceObjectId: r.id, mode: "live", consent: "inquiry", contactName: r.client?.name?.trim() || null, contactEmail: email, contactPhone: phone,
    zip: zip5(r.property?.address?.postalCode), service: r.title?.trim().slice(0, 200) || null, message: r.title?.trim().slice(0, 5000) || null,
    details: {}, occurredAt: Number.isFinite(at) && at <= now ? at : now,
  };
}

/** A Jobber invoice with money collected -> a verified payment. Amounts are dollars in Jobber; partial payments count as paid so far. */
export function jobberInvoiceToPayment(i: JobberInvoice, currency: string, now: number): PaymentInput | null {
  const paid = Number(i?.amounts?.paymentsTotal ?? 0);
  if (!i?.id || !(paid > 0)) return null;
  const requestId = (i.jobs?.nodes ?? []).map((j) => j?.request?.id).find((x): x is string => Boolean(x)) ?? null;
  const at = i.receivedDate ? Date.parse(i.receivedDate) : NaN;
  return {
    provider: "jobber", providerPaymentId: i.id, kind: "jobber_invoice", mode: "live", amountMinor: Math.round(paid * 100), currency: currency.toUpperCase(),
    customerEmail: primary(i.client?.emails)?.address?.trim().toLowerCase() || null, paymentIntentId: null, reference: requestId,
    occurredAt: Number.isFinite(at) && at <= now ? at : now,
  };
}

// ---------- Meta lead ads ----------
export interface MetaLeadRow { leadgenId: string; pageId: string | null; name: string | null; email: string | null; phone: string | null; zip: string | null; answers: unknown; receivedAt: Date }

/** A stored MetaLead -> an opportunity (source meta_lead). They filled in this business's lead form: consent "inquiry". */
export function metaLeadToOpportunity(l: MetaLeadRow): NormalizedOpportunity | null {
  if (!l.email && !l.phone) return null;
  const answers = (Array.isArray(l.answers) ? l.answers : []).filter((a): a is { label: string; text: string } => Boolean(a && typeof a.label === "string" && typeof a.text === "string"));
  const details: Record<string, string> = {};
  for (const a of answers.slice(0, 20)) details[a.label.slice(0, 100)] = a.text.slice(0, 2000);
  const message = answers.map((a) => `${a.label}: ${a.text}`).join("\n").slice(0, 5000) || "Filled in your Facebook/Instagram lead form.";
  return {
    source: "meta_lead", sourceObjectId: l.leadgenId, mode: "live", consent: "inquiry", contactName: l.name, contactEmail: l.email?.trim().toLowerCase() || null,
    contactPhone: l.phone, zip: zip5(l.zip), service: null, message, details, occurredAt: l.receivedAt.getTime(),
  };
}
