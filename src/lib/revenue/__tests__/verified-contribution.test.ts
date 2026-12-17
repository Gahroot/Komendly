import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { verifiedContribution, type CheckoutEvidence, type InvoiceEvidence } from "../verified-contribution";

const costs = { leads: [], renders: [], runs: [] };
function fixture(n: number) {
  const customer = `cus_private${n}`, workspaceId = `privateWorkspace${n}`;
  const metadata = { product: "ads", workspaceId, kind: "topup", topup: "unlock_pack" };
  const common = { customer, currency: "usd", livemode: true, metadata };
  const pi = `pi_private${n}`, ch = `ch_private${n}`, ref = `cs_live_private${n}`;
  const balance = { id: `txn_private${n}`, type: "charge", source: ch, amount: 900, currency: "usd", fee: 56, net: 844 };
  const charge = { ...common, id: ch, payment_intent: pi, amount: 900, amount_captured: 900, status: "succeeded", paid: true,
    captured: true, disputed: false, refunded: false, amount_refunded: 0, balance_transaction: balance, receipt_url: "https://private" };
  const intent = { ...common, id: pi, amount: 900, amount_received: 900, status: "succeeded", latest_charge: charge };
  const session = { ...common, id: ref, mode: "payment", payment_status: "paid", status: "complete", amount_total: 900,
    invoice: { ...common, id: `in_one${n}`, status: "paid", amount_paid: 900 }, payment_intent: intent };
  const row: CheckoutEvidence = { workspaceId, customerId: customer,
    first: { workspaceId, stripeRef: ref, amountCents: 900, what: metadata.topup },
    event: { checkoutSessionId: ref, amountCents: 900, key: metadata.topup, kind: "topup", mode: "payment", currency: "usd" },
    session: session as unknown as Stripe.Checkout.Session };
  return { row, session, intent, charge, balance };
}
function subscription(n: number, initial = false) {
  const { row } = fixture(1);
  const { intent, charge } = fixture(n);
  intent.customer = charge.customer = row.customerId!;
  intent.metadata.workspaceId = row.workspaceId;
  const id = `in_sub${n}`;
  const sub = { subscription: "sub_private", metadata: { workspaceId: row.workspaceId, product: "ads", plan: "starter" } };
  const payment = { invoice: id, status: "paid", amount_paid: 900, currency: "usd", livemode: true,
    payment: { type: "payment_intent", payment_intent: intent.id } };
  const invoice = { id, created: n, status: "paid", status_transitions: { paid_at: n }, customer: row.customerId,
    currency: "usd", livemode: true, billing_reason: initial ? "subscription_create" : "subscription_cycle", amount_paid: 900,
    payments: { has_more: false, data: [payment] }, parent: { subscription_details: sub } };
  const evidence: InvoiceEvidence = { name: initial ? "paid_converted" : "renewed", workspaceId: row.workspaceId,
    customerId: row.customerId, event: { invoiceId: id, plan: "starter", amountCents: 900 },
    invoice: invoice as unknown as Stripe.Invoice, intent: intent as unknown as Stripe.PaymentIntent };
  return { evidence, invoice, sub, charge, payment };
}

describe("first10 live receipt verification", () => {
  it("reconciles four one-time receipts without leaking private data or counting generated invoices as renewals", () => {
    const rows = [1, 2, 3, 4].map(n => fixture(n).row);
    const report = verifiedContribution(rows, [], costs);
    expect(report.oneTime.clean).toEqual({ count: 4, grossCents: 3600, knownProcessingCents: 224, missingProcessing: 0, afterProcessingOnlyCents: 3376 });
    expect(report.subscriptionEvidence.distinctCleanRenewals).toMatchObject({ count: 0, grossCents: null });
    expect(JSON.stringify(report)).not.toMatch(/private|unlock_pack|https:|cs_live_|cus_|ch_|pi_/);
    expect(report).toMatchObject({ acquisitionCostCents: null, fulfillmentCostCents: null, contributionCents: null, profitCents: null });
  });

  it.each<[string, (f: ReturnType<typeof fixture>) => void]>([
    ["missing checkout", f => { f.row.session = null; }], ["wrong reference", f => { f.session.id += "x"; }],
    ["test", f => { f.session.livemode = false; }], ["unpaid", f => { f.session.payment_status = "unpaid"; }],
    ["subscription", f => { f.session.mode = "subscription"; }], ["wrong customer", f => { f.session.customer += "x"; }],
    ["wrong workspace", f => { f.session.metadata.workspaceId += "x"; }], ["wrong ledger", f => { f.row.event!.amountCents = 1; }],
    ["product", f => { f.session.metadata.product = "testimonials"; }], ["SKU", f => { f.session.metadata.topup += "x"; }],
    ["amount", f => { f.session.amount_total++; }], ["currency", f => { f.session.currency = "eur"; }],
    ["invoice conflict", f => { f.session.invoice.status = "open"; }], ["failed intent", f => { f.intent.status = "failed"; }],
    ["intent amount", f => { f.intent.amount_received--; }], ["wrong charge", f => { f.charge.payment_intent += "x"; }],
    ["uncaptured", f => { f.charge.captured = false; }], ["charge currency", f => { f.charge.currency = "eur"; }],
    ["missing charge", f => { Object.assign(f.intent, { latest_charge: "ch_unexpanded" }); }],
  ])("excludes %s", (_, change) => {
    const f = fixture(1);
    change(f);
    const r = verifiedContribution([f.row], [], costs);
    expect(Object.values(r.failures)).toEqual([1]);
    expect(r.oneTime.clean).toMatchObject({ count: 0, grossCents: null, knownProcessingCents: null });
  });

  it("does not repeat money or count partial refunds, disputes or incomplete reversal evidence as clean", () => {
    const [a, b, c, d] = [1, 2, 3, 4].map(fixture);
    b.charge.amount_refunded = 100;
    c.charge.disputed = true;
    Object.assign(d.charge, { disputed: undefined });
    const r = verifiedContribution([a.row, a.row, b.row, c.row, d.row], [], costs);
    expect(r.failures).toEqual({ duplicateReceipt: 1 });
    expect(r.oneTime).toMatchObject({ matchedCharges: 4, refundedCharges: 1, refundedCents: 100, disputedCharges: 1,
      unknownReversalStatus: 1, clean: { count: 1, grossCents: 900 } });
  });

  it("flags unavailable receipts, inconsistent fees and zero/default estimates instead of inferring free services", () => {
    const [a, b, c, d] = [1, 2, 3, 4].map(fixture);
    Object.assign(b.charge, { balance_transaction: null, receipt_url: null });
    Object.assign(b.session, { invoice: null });
    c.balance.currency = "eur";
    d.balance.source += "x";
    const run = { workspaceId: a.row.workspaceId, costMicros: BigInt(1201) };
    const r = verifiedContribution([a.row, b.row, c.row, d.row], [], { ...costs, runs: [run, { ...run, costMicros: BigInt(0) }] });
    expect(r.oneTime).toMatchObject({ missingCheckoutInvoices: 1, missingChargeReceipts: 1,
      clean: { missingProcessing: 3, knownProcessingCents: 56, afterProcessingOnlyCents: null } });
    expect(r.first10WorkspaceLifetimeEstimatesNotAdditive).toMatchObject({ acquisitionLeads: { recordedUsdMicros: null },
      fulfillmentRuns: { unknownRows: 1, recordedUsdMicros: "1201", workspacesWithoutPositiveRecord: 3 } });
  });
});

describe("distinct paid subscription cycles", () => {
  const run = (...rows: InvoiceEvidence[]) => verifiedContribution([fixture(1).row], rows, costs).subscriptionEvidence;
  it("requires a distinct prior live paid baseline, including after trials, and ignores replays", () => {
    const anchor = subscription(2, true), cycle = subscription(3);
    anchor.invoice.billing_reason = "subscription_cycle";
    expect(run(anchor.evidence).distinctCleanRenewals.count).toBe(0);
    expect(run(cycle.evidence).distinctCleanRenewals.count).toBe(0);
    expect(run(cycle.evidence, anchor.evidence, cycle.evidence)).toMatchObject({ verifiedBaselines: 1, rejectedInvoices: 1,
      distinctCleanRenewals: { count: 1, grossCents: 900 } });
    anchor.invoice.livemode = false;
    expect(run(anchor.evidence, cycle.evidence).distinctCleanRenewals.count).toBe(0);
  });
  it.each<[string, (f: ReturnType<typeof subscription>) => void]>([
    ["update", f => { f.invoice.billing_reason = "subscription_update"; }], ["test", f => { f.invoice.livemode = false; }],
    ["unpaid", f => { f.invoice.status = "open"; }], ["unrelated", f => { f.sub.subscription += "x"; }],
    ["older", f => { f.invoice.created = 1; }], ["zero", f => { f.invoice.amount_paid = 0; }],
    ["dispute", f => { f.charge.disputed = true; }], ["refund", f => { f.charge.amount_refunded = 500; }],
    ["unlinked", f => { f.payment.payment.payment_intent += "x"; }], ["incomplete", f => { f.invoice.payments.has_more = true; }],
  ])("does not count %s as a renewal", (_, change) => {
    const cycle = subscription(3);
    change(cycle);
    expect(run(subscription(2, true).evidence, cycle.evidence).distinctCleanRenewals.count).toBe(0);
  });
});
