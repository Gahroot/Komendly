// Pure, aggregate-only boundary. Neither arbitrary ledger strings nor Stripe objects belong in output.
import type Stripe from "stripe";
import type { First10Customer } from "../exec/first10";

interface Identity { workspaceId: string; customerId: string | null }
export interface CheckoutEvidence extends Identity {
  first: Pick<First10Customer, "stripeRef" | "what" | "amountCents" | "workspaceId">;
  event: Record<string, unknown> | null;
  session: Stripe.Checkout.Session | null;
}
export interface InvoiceEvidence extends Identity {
  name: string;
  event: Record<string, unknown>;
  invoice: Stripe.Invoice | null;
  intent: Stripe.PaymentIntent | null;
}
type Cost = { workspaceId: string | null; costMicros: bigint };
export interface CostEvidence { leads: Cost[]; runs: Cost[]; renders: Cost[] }

const id = (v: string | { id: string } | null | undefined) => typeof v === "string" ? v : v?.id;
const expanded = <T extends object>(v: T | string | null | undefined) => typeof v === "object" ? v : null;
const positive = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
export const checkoutRef = (v: unknown): v is string => typeof v === "string" && /^cs_live_[a-zA-Z0-9]+$/.test(v);
export const invoiceRef = (v: unknown): v is string => typeof v === "string" && /^in_[a-zA-Z0-9]+$/.test(v);

// Never accept a paid flag alone, out-of-band payments, split payments or incomplete pages.
export function invoiceIntentId(invoice: Stripe.Invoice) {
  const payments = invoice.payments;
  if (!payments || payments.has_more !== false) return null;
  const paid = payments.data.filter(p => p.status === "paid");
  const p = paid[0];
  if (paid.length !== 1 || !p.livemode || id(p.invoice) !== invoice.id || p.amount_paid !== invoice.amount_paid ||
      p.currency !== "usd" || p.payment.type !== "payment_intent") return null;
  const ref = id(p.payment.payment_intent);
  return ref && /^pi_[a-zA-Z0-9]+$/.test(ref) ? ref : null;
}

function payment(pi: Stripe.PaymentIntent | null, who: Identity, cents: number) {
  if (!pi || !pi.id?.startsWith("pi_") || !pi.livemode || pi.status !== "succeeded" || pi.amount !== cents ||
      pi.amount_received !== cents || pi.currency !== "usd" || id(pi.customer) !== who.customerId) return null;
  const ch = expanded(pi.latest_charge);
  if (!ch || !ch.id?.startsWith("ch_") || !ch.livemode || ch.status !== "succeeded" || !ch.paid || !ch.captured ||
      id(ch.payment_intent) !== pi.id || id(ch.customer) !== who.customerId || ch.amount !== cents ||
      ch.amount_captured !== cents || ch.currency !== "usd") return null;
  for (const m of [pi.metadata, ch.metadata]) {
    if ((m?.workspaceId != null && m.workspaceId !== who.workspaceId) || (m?.product != null && m.product !== "ads")) return null;
  }
  const bt = expanded(ch.balance_transaction);
  const fee = bt && bt.id?.startsWith("txn_") && id(bt.source) === ch.id && ["charge", "payment"].includes(bt.type) &&
    bt.amount === cents && bt.currency === "usd" && positive(bt.fee) && bt.net === cents - bt.fee ? bt.fee : null;
  const refund = Number.isSafeInteger(ch.amount_refunded) && ch.amount_refunded >= 0 && ch.amount_refunded <= cents &&
    ch.refunded === (ch.amount_refunded === cents) ? ch.amount_refunded : null;
  return { charge: ch.id, cents, fee, refund, disputed: ch.disputed, receipt: !!ch.receipt_url };
}
type Payment = NonNullable<ReturnType<typeof payment>>;
const clean = (p: Payment) => p.refund === 0 && p.disputed === false;

function checkoutIssue({ first, workspaceId, customerId, event, session: s }: CheckoutEvidence) {
  if (!checkoutRef(first.stripeRef)) return "unsupportedFirstReference";
  if (!event || event.checkoutSessionId !== first.stripeRef || event.mode !== "payment" || event.livemode === false ||
      event.amountCents !== first.amountCents || event.key !== first.what) return "ledgerMismatch";
  if (!s) return "missingCheckout";
  if (s.id !== first.stripeRef || !s.livemode || s.mode !== "payment" || s.subscription || s.status !== "complete" ||
      s.payment_status !== "paid") return "notLivePaidOneTime";
  const m = s.metadata;
  if (!customerId?.startsWith("cus_") || id(s.customer) !== customerId || !workspaceId || first.workspaceId !== workspaceId ||
      m?.workspaceId !== workspaceId) return "identityMismatch";
  if (m.product !== "ads" || !m.kind || m.kind !== event.kind || !first.what ||
      (m.offer ?? m.plan ?? m.topup) !== first.what) return "productMismatch";
  if (event.currency !== "usd" || s.currency !== "usd") return "currencyMismatch";
  if (!positive(first.amountCents) || s.amount_total !== first.amountCents) return "amountMismatch";
  const inv = expanded(s.invoice);
  if (inv && (!inv.livemode || inv.status !== "paid" || inv.currency !== "usd" || inv.amount_paid !== first.amountCents ||
      id(inv.customer) !== customerId || inv.parent?.subscription_details ||
      (inv.metadata?.workspaceId != null && inv.metadata.workspaceId !== workspaceId) ||
      (inv.metadata?.product != null && inv.metadata.product !== "ads"))) return "conflictingInvoice";
  return null;
}

// A first subscription_cycle can be the first payment after a free trial. Require a separate paid baseline.
function subscriptionPayment(row: InvoiceEvidence) {
  const { customerId, workspaceId, invoice: inv, intent, event } = row;
  const sub = inv?.parent?.subscription_details;
  const subscription = id(sub?.subscription);
  const paidAt = inv?.status_transitions?.paid_at;
  if (!inv || !invoiceRef(event.invoiceId) || inv.id !== event.invoiceId || !inv.livemode || inv.status !== "paid" ||
      !positive(paidAt) || !positive(inv.amount_paid) || inv.amount_paid !== event.amountCents || inv.currency !== "usd" ||
      event.livemode === false || (event.currency != null && event.currency !== "usd") || !customerId?.startsWith("cus_") ||
      id(inv.customer) !== customerId || !subscription?.startsWith("sub_") || sub?.metadata?.product !== "ads" ||
      sub.metadata.workspaceId !== workspaceId || !sub.metadata.plan || sub.metadata.plan !== event.plan ||
      !intent || invoiceIntentId(inv) !== intent.id) return null;
  const initial = row.name === "paid_converted";
  if ((!initial && row.name !== "renewed") || (inv.billing_reason !== "subscription_cycle" &&
      !(initial && inv.billing_reason === "subscription_create"))) return null;
  const paid = payment(intent, row, inv.amount_paid);
  return paid && clean(paid) ? { ...paid, initial, subscription, customerId, workspaceId, paidAt, created: inv.created, invoice: inv.id } : null;
}

function summarize(payments: Payment[]) {
  const amounts = payments.map(p => p.cents);
  const fees = payments.flatMap(p => p.fee == null ? [] : [p.fee]);
  const grossCents = amounts.length ? amounts.reduce((a, b) => a + b) : null;
  const knownProcessingCents = fees.length ? fees.reduce((a, b) => a + b) : null;
  const missingProcessing = payments.length - fees.length;
  return { count: payments.length, grossCents, knownProcessingCents, missingProcessing,
    afterProcessingOnlyCents: grossCents != null && knownProcessingCents != null && !missingProcessing ? grossCents - knownProcessingCents : null };
}

// Lifetime, potentially overlapping estimates. Never allocate these to a receipt or treat default zero as proof.
function recorded(costs: Cost[], cohort: Set<string>) {
  const rows = costs.filter(r => r.workspaceId && cohort.has(r.workspaceId));
  const positiveRows = rows.filter(r => r.costMicros > BigInt(0));
  const micros = positiveRows.reduce((sum, r) => sum + r.costMicros, BigInt(0));
  return { rows: rows.length, unknownRows: rows.length - positiveRows.length,
    workspacesWithoutPositiveRecord: cohort.size - new Set(positiveRows.map(r => r.workspaceId)).size,
    recordedUsdMicros: positiveRows.length ? micros.toString() : null };
}

export function verifiedContribution(checkouts: CheckoutEvidence[], invoices: InvoiceEvidence[], costs: CostEvidence) {
  const failures: Record<string, number> = {};
  const fail = (key: string) => { failures[key] = (failures[key] ?? 0) + 1; };
  const charges = new Set<string>(), sessions = new Set<string>(), invoiceIds = new Set<string>();
  const cohort = new Set(checkouts.map(c => c.workspaceId));
  const matched: Payment[] = [];
  let missingCheckoutInvoices = 0;
  for (const row of checkouts) {
    const issue = checkoutIssue(row);
    if (issue) { fail(issue); continue; }
    const s = row.session!;
    const paid = payment(expanded(s.payment_intent), row, row.first.amountCents);
    if (!paid) { fail("missingOrInvalidCharge"); continue; }
    const invoice = id(s.invoice);
    if (sessions.has(s.id) || charges.has(paid.charge) || (invoice && invoiceIds.has(invoice))) { fail("duplicateReceipt"); continue; }
    sessions.add(s.id);
    charges.add(paid.charge);
    if (invoice) invoiceIds.add(invoice);
    if (!expanded(s.invoice)) missingCheckoutInvoices++;
    matched.push(paid);
  }

  const anchors: NonNullable<ReturnType<typeof subscriptionPayment>>[] = [];
  const renewals: Payment[] = [];
  let rejectedInvoices = 0;
  // Process conversions first, irrespective of webhook delivery order.
  for (const row of [...invoices].sort((a, b) => a.name.localeCompare(b.name))) {
    const p = subscriptionPayment(row);
    if (!p || !checkouts.some(c => c.workspaceId === p.workspaceId && c.customerId === p.customerId) ||
        invoiceIds.has(p.invoice) || charges.has(p.charge)) { rejectedInvoices++; continue; }
    invoiceIds.add(p.invoice);
    charges.add(p.charge);
    if (p.initial) anchors.push(p);
    else if (anchors.some(a => a.subscription === p.subscription && a.workspaceId === p.workspaceId &&
      a.customerId === p.customerId && a.created < p.created && a.paidAt < p.paidAt)) renewals.push(p);
    else rejectedInvoices++;
  }
  return {
    currency: "usd", first10Candidates: checkouts.length, failures,
    oneTime: { matchedCharges: matched.length, missingCheckoutInvoices, missingChargeReceipts: matched.filter(p => !p.receipt).length,
      refundedCharges: matched.filter(p => positive(p.refund)).length, disputedCharges: matched.filter(p => p.disputed === true).length,
      unknownReversalStatus: matched.filter(p => p.refund == null || typeof p.disputed !== "boolean").length,
      refundedCents: matched.length && matched.every(p => p.refund != null) ? matched.reduce((s, p) => s + p.refund!, 0) : null,
      clean: summarize(matched.filter(clean)) },
    subscriptionEvidence: { ledgerInvoiceEvents: invoices.length, verifiedBaselines: anchors.length, rejectedInvoices,
      distinctCleanRenewals: summarize(renewals) },
    first10WorkspaceLifetimeEstimatesNotAdditive: { acquisitionLeads: recorded(costs.leads, cohort),
      fulfillmentRuns: recorded(costs.runs, cohort), studioRenders: recorded(costs.renders, cohort) },
    acquisitionCostCents: null, fulfillmentCostCents: null, contributionCents: null, profitCents: null,
    limitations: "Only matched, unrefunded, undisputed charges in clean totals. Ledger-linked renewals only. Acquisition spend, fulfillment invoices, labor and overhead not reconciled. Null means unknown or no qualifying receipts.",
  };
}
