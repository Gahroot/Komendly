// The sources the growth service already had, registered through the adapter contract. Behaviour is unchanged: the
// normalizers are the existing functions (../results.ts, ../stripe-read.ts) and the coverage text is what summary.ts showed.
import { iso, type NormalizedEvent, type ProviderAdapter } from "./contract";
import { jobberInvoiceToPayment, jobberRequestToOpportunity, metaLeadToOpportunity, type JobberInvoice, type JobberRequest, type MetaLeadRow } from "../results";
import { invoiceToPayment, sessionToPayment } from "../stripe-read";

/** A polled payment source is stale when its last good sync is older than this (the sync runs hourly). */
export const STRIPE_STALE_MS = 6 * 3_600_000;
/** Jobber amounts carry no currency: taken in the workspace's currency (USD). */
export const JOBBER_CURRENCY = "USD";

const pay = (p: ReturnType<typeof invoiceToPayment>): NormalizedEvent[] => (p ? [{ type: "payment", payment: p }] : []);
const opp = (o: ReturnType<typeof metaLeadToOpportunity>): NormalizedEvent[] => (o ? [{ type: "opportunity", opportunity: o }] : []);

export const webFormAdapter: ProviderAdapter = {
  id: "web_form", label: "Website form", capabilities: ["lead"], authKinds: ["webhook_secret"], delivery: "webhook", gives: "inquiries",
  normalize: {}, // inbound.ts normalizes form posts (signed per-workspace URL)
  coverage: (s) => (s.lastEventAt
    ? { state: "connected", lastEventAt: iso(s.lastEventAt), note: "Inquiries arrive in real time." }
    : { state: "not_connected", lastEventAt: null, note: s.hasLink ? "Waiting for the first inquiry from your form." : "Inquiry link unavailable." }),
};

export const metaLeadAdapter: ProviderAdapter = {
  id: "meta_lead", label: "Facebook & Instagram lead ads", capabilities: ["lead"], authKinds: ["oauth"], delivery: "both", gives: "inquiries",
  normalize: { lead: (raw) => opp(metaLeadToOpportunity(raw as MetaLeadRow)) },
  coverage: (s) => (s.status === "connected"
    ? { state: "connected", lastEventAt: iso(s.lastEventAt), note: s.lastEventAt ? "Leads arrive in real time." : "Connected. No lead yet." }
    : { state: "not_connected", lastEventAt: null, note: "Not connected." }),
};

export const jobberAdapter: ProviderAdapter = {
  id: "jobber", label: "Jobber", capabilities: ["lead", "invoice", "payment", "customer"], authKinds: ["oauth"], delivery: "webhook", gives: "requests + paid invoices",
  normalize: {
    request: (raw, ctx) => opp(jobberRequestToOpportunity((raw ?? { id: "" }) as JobberRequest, ctx.now)),
    invoice: (raw, ctx) => pay(raw ? jobberInvoiceToPayment(raw as JobberInvoice, JOBBER_CURRENCY, ctx.now) : null),
  },
  coverage: (s) => (s.status === "linked"
    ? { state: "connected", lastEventAt: iso(s.lastEventAt), note: "Requests and paid invoices arrive by webhook." }
    : s.status === "reconnect"
      ? { state: "error", lastEventAt: iso(s.lastEventAt), note: "Jobber stopped accepting our access. Reconnect it." }
      : { state: "not_connected", lastEventAt: null, note: "Not connected." }),
};

export const stripeAdapter: ProviderAdapter = {
  id: "stripe", label: "Stripe", capabilities: ["invoice", "payment"], authKinds: ["api_key"], delivery: "poll", gives: "paid invoices + checkouts",
  normalize: {
    invoice: (raw) => pay(invoiceToPayment(raw as Parameters<typeof invoiceToPayment>[0])),
    checkout_session: (raw) => pay(sessionToPayment(raw as Parameters<typeof sessionToPayment>[0])),
  },
  coverage: (s, now) => {
    if (!s.status || s.status === "disconnected") return { state: "not_connected", lastEventAt: null, note: "Not connected." };
    if (s.status === "error") return { state: "error", lastEventAt: iso(s.lastEventAt), note: s.lastError ?? "Stripe refused the key. Reconnect it." };
    if (!s.lastOkAt || now - s.lastOkAt > STRIPE_STALE_MS) return { state: "stale", lastEventAt: iso(s.lastEventAt), note: s.lastOkAt ? `Last synced ${Math.round((now - s.lastOkAt) / 3_600_000)}h ago.` : "Not synced yet." };
    return { state: "connected", lastEventAt: iso(s.lastEventAt), note: `${s.mode === "test" ? "Test-mode key: results are labelled test and not counted. " : ""}Synced hourly.` };
  },
};
