// Operator only: node --import tsx scripts/verified-contribution.ts --live-read
// Supply DATABASE_URL and STRIPE_SECRET_KEY via the read-only wrapper. No env files or customer output.
import { PrismaClient } from "@prisma/client";
import Stripe from "stripe";
import { loadFirst10Progress } from "../src/lib/exec/first10";
import { asObj } from "../src/lib/exec/types";
import { checkoutRef, invoiceIntentId, invoiceRef, verifiedContribution,
  type CheckoutEvidence, type InvoiceEvidence } from "../src/lib/revenue/verified-contribution";

async function loadSnapshot(db: PrismaClient) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const [mode] = await tx.$queryRaw<{ readonly: boolean }[]>`SELECT current_setting('transaction_read_only') = 'on' AS readonly`;
    if (!mode?.readonly) throw new Error("Read-only transaction required");
    // Use the existing exclusions/alias/refund policy, NOT the first10 cost or recurring heuristics.
    const { customers } = await loadFirst10Progress(tx);
    const ids = customers.map(c => c.workspaceId);
    const workspaces = await tx.adsWorkspace.findMany({ where: { id: { in: ids } }, select: { id: true, stripeCustomerId: true } });
    const customerIds = new Map(workspaces.map(w => [w.id, w.stripeCustomerId]));
    const events = await tx.adsEvent.findMany({
      where: { workspaceId: { in: ids }, OR: [
        { id: { in: customers.map(c => c.eventId) } }, { name: { in: ["paid_converted", "renewed"] } },
      ] }, select: { id: true, workspaceId: true, name: true, props: true },
    });
    const checkouts: CheckoutEvidence[] = customers.map(first => {
      const purchase = events.find(e => e.id === first.eventId && e.workspaceId === first.workspaceId && e.name === "purchased");
      return { first, workspaceId: first.workspaceId, customerId: customerIds.get(first.workspaceId) ?? null,
        event: purchase ? asObj(purchase.props) : null, session: null };
    });
    const invoices: InvoiceEvidence[] = events.flatMap(e => e.workspaceId && (e.name === "paid_converted" || e.name === "renewed") ? [{
      name: e.name, workspaceId: e.workspaceId, customerId: customerIds.get(e.workspaceId) ?? null,
      event: asObj(e.props), invoice: null, intent: null,
    }] : []);
    const costQuery = { where: { workspaceId: { in: ids } }, select: { workspaceId: true, costMicros: true } };
    const runs = await tx.adRun.findMany(costQuery);
    const renders = await tx.studioRender.findMany(costQuery);
    const leads = await tx.outboundLead.findMany(costQuery);
    return { checkouts, invoices, costs: { runs, renders, leads } };
  }, { isolationLevel: "RepeatableRead", timeout: 30000 });
}

async function main() {
  if (process.argv.length !== 3 || process.argv[2] !== "--live-read") {
    console.error("Usage: node --import tsx scripts/verified-contribution.ts --live-read (read-only wrapper required)");
    if (process.argv[2] !== "--help") process.exitCode = 2;
    return;
  }
  const key = process.env.STRIPE_SECRET_KEY;
  if (!process.env.DATABASE_URL || !key || !/^(rk|sk)_live_[a-zA-Z0-9]+$/.test(key)) {
    console.error("Read-only database and live Stripe environment required.");
    process.exitCode = 2;
    return;
  }
  const db = new PrismaClient({ log: [] });
  const snapshot = await loadSnapshot(db).finally(() => db.$disconnect());
  // Only point reads of ledger references. No Stripe calls while the DB transaction is open.
  const stripe = new Stripe(key, { telemetry: false, timeout: 15000, maxNetworkRetries: 0 });
  let unreadable = 0;
  for (const row of snapshot.checkouts) {
    const ref = row.first.stripeRef;
    if (!checkoutRef(ref) || row.event?.checkoutSessionId !== ref || row.event.mode !== "payment" || row.event.livemode === false) continue;
    try {
      row.session = await stripe.checkout.sessions.retrieve(ref, { expand: ["payment_intent.latest_charge.balance_transaction", "invoice"] });
    } catch { unreadable++; }
  }
  for (const row of snapshot.invoices) {
    const ref = row.event.invoiceId;
    if (!invoiceRef(ref) || row.event.livemode === false) continue;
    try {
      row.invoice = await stripe.invoices.retrieve(ref, { expand: ["payments"] });
      const pi = invoiceIntentId(row.invoice);
      if (pi) row.intent = await stripe.paymentIntents.retrieve(pi, { expand: ["latest_charge.balance_transaction"] });
    } catch { unreadable++; }
  }
  const report = verifiedContribution(snapshot.checkouts, snapshot.invoices, snapshot.costs);
  console.log(JSON.stringify({ unreadableStripeReferences: unreadable, ...report }, null, 2));
  if (unreadable) process.exitCode = 1;
}

main().catch(() => {
  // SDK errors and query diagnostics can include identifiers, URLs or secrets.
  console.error("Verification failed; no complete report available.");
  process.exitCode = 1;
});
