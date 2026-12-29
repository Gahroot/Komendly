// Owner growth service: read-only Stripe access for verified results. The owner pastes a RESTRICTED key (rk_live_/rk_test_)
// with read access to Invoices, Checkout Sessions and Charges/Refunds; we never accept a full secret key. Plain REST over an
// injected fetch (no SDK, no Next/Prisma), API version pinned so the fields below stay stable.
// The repo has no Stripe Connect OAuth (ads billing uses Komendly's own account), so a restricted key + polling is the
// least-privilege path; the key is sealed with the Meta/Shopify/Jobber token helper (ADS_TOKEN_KEY).
import type { PaymentInput } from "./results";

export const STRIPE_API = "https://api.stripe.com/v1";
/** Pinned: invoice.payment_intent and checkout session fields as used below. */
export const STRIPE_VERSION = "2024-06-20";
const PAGE = 100;
const MAX_PAGES = 5;

type Fetch = typeof fetch;
export class StripeKeyError extends Error {}

export type KeyCheck = { ok: true; mode: "live" | "test"; label: string } | { ok: false; error: string };

/** Shape check only (no network): restricted keys only, so the owner never hands us write access. */
export function checkKeyShape(raw: unknown): KeyCheck {
  const key = typeof raw === "string" ? raw.trim() : "";
  if (/^sk_(live|test)_/.test(key)) return { ok: false, error: "That's a full secret key. Create a restricted key with read-only access instead (steps below)." };
  const m = /^rk_(live|test)_[A-Za-z0-9]{10,200}$/.exec(key);
  if (!m) return { ok: false, error: "Paste a Stripe restricted key. It starts with rk_live_." };
  return { ok: true, mode: m[1] === "live" ? "live" : "test", label: `rk_${m[1]}_…${key.slice(-4)}` };
}

async function get<T>(f: Fetch, key: string, path: string, params: Record<string, string>): Promise<T> {
  const u = new URL(`${STRIPE_API}${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const res = await f(u.toString(), { headers: { authorization: `Bearer ${key}`, "stripe-version": STRIPE_VERSION }, signal: AbortSignal.timeout(15_000) });
  const j = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; type?: string } };
  if (res.status === 401 || res.status === 403) throw new StripeKeyError(`${path}: ${j.error?.message ?? res.status}`);
  if (!res.ok) throw new Error(`stripe ${path} ${res.status}: ${j.error?.message ?? "error"}`);
  return j;
}

async function list<T extends { id: string }>(f: Fetch, key: string, path: string, params: Record<string, string>): Promise<T[]> {
  const out: T[] = [];
  let after: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page: { data?: T[]; has_more?: boolean } = await get(f, key, path, { limit: String(PAGE), ...params, ...(after ? { starting_after: after } : {}) });
    const data = page.data ?? [];
    out.push(...data);
    if (!page.has_more || !data.length) break;
    after = data[data.length - 1]!.id;
  }
  return out;
}

/** Can this key read what we need? Names the missing permission so the owner can fix it in Stripe. */
export async function probeKey(f: Fetch, key: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const checks: Array<[string, string]> = [["/invoices", "Invoices"], ["/checkout/sessions", "Checkout Sessions"], ["/refunds", "Charges and Refunds"]];
  for (const [path, perm] of checks) {
    try {
      await get(f, key, path, { limit: "1" });
    } catch (e) {
      if (e instanceof StripeKeyError) return { ok: false, error: `This key can't read ${perm}. In Stripe, give the restricted key "Read" on ${perm}.` };
      return { ok: false, error: "Stripe didn't answer. Try again in a minute." };
    }
  }
  return { ok: true };
}

interface StripeInvoice {
  id: string; livemode: boolean; status: string | null; amount_paid: number; currency: string; customer_email: string | null;
  payment_intent: string | null; metadata?: Record<string, string> | null; created: number; status_transitions?: { paid_at?: number | null } | null;
}
interface StripeSession {
  id: string; livemode: boolean; mode: string; status: string | null; payment_status: string; amount_total: number | null; currency: string | null;
  customer_details?: { email?: string | null } | null; customer_email?: string | null; payment_intent: string | null; invoice: string | null;
  client_reference_id: string | null; metadata?: Record<string, string> | null; created: number;
}
export interface StripeRefund { id: string; amount: number; currency: string; payment_intent: string | null; status: string | null; created: number }

/** Explicit reference an owner can put on an invoice/checkout: metadata komendly_ref (or kmd_ref), else client_reference_id. */
export function stripeReference(metadata: Record<string, string> | null | undefined, clientReferenceId?: string | null): string | null {
  const v = metadata?.komendly_ref ?? metadata?.kmd_ref ?? clientReferenceId ?? null;
  return v?.trim().replace(/^kmd_/, "") || null;
}

export function invoiceToPayment(i: StripeInvoice): PaymentInput | null {
  if (i.status !== "paid" || !(i.amount_paid > 0)) return null;
  return {
    provider: "stripe", providerPaymentId: i.id, kind: "invoice", mode: i.livemode ? "live" : "test", amountMinor: i.amount_paid, currency: i.currency.toUpperCase(),
    customerEmail: i.customer_email?.toLowerCase() ?? null, paymentIntentId: i.payment_intent, reference: stripeReference(i.metadata),
    occurredAt: (i.status_transitions?.paid_at ?? i.created) * 1000,
  };
}

/** One-off checkout payments. Subscription checkouts and checkouts that made an invoice are counted through the invoice. */
export function sessionToPayment(s: StripeSession): PaymentInput | null {
  if (s.mode !== "payment" || s.payment_status !== "paid" || s.invoice || !(s.amount_total && s.amount_total > 0)) return null;
  return {
    provider: "stripe", providerPaymentId: s.id, kind: "checkout", mode: s.livemode ? "live" : "test", amountMinor: s.amount_total, currency: (s.currency ?? "usd").toUpperCase(),
    customerEmail: (s.customer_details?.email ?? s.customer_email)?.toLowerCase() ?? null, paymentIntentId: s.payment_intent,
    reference: stripeReference(s.metadata, s.client_reference_id), occurredAt: s.created * 1000,
  };
}

export interface StripeBatch { payments: PaymentInput[]; refunds: StripeRefund[] }

/**
 * Paid invoices (created in the last `invoiceLookbackDays`, they can be paid long after creation), paid one-off checkouts and
 * refunds since `sinceMs`. Replays are fine: payments dedupe on their id, refunds on theirs.
 */
export async function fetchStripeBatch(f: Fetch, key: string, o: { sinceMs: number; invoiceLookbackDays?: number }): Promise<StripeBatch> {
  const since = String(Math.floor(o.sinceMs / 1000));
  const invSince = String(Math.floor((o.sinceMs - (o.invoiceLookbackDays ?? 45) * 86_400_000) / 1000));
  const [invoices, sessions, refunds] = await Promise.all([
    list<StripeInvoice>(f, key, "/invoices", { status: "paid", "created[gte]": invSince }),
    list<StripeSession>(f, key, "/checkout/sessions", { status: "complete", "created[gte]": since }),
    list<StripeRefund>(f, key, "/refunds", { "created[gte]": since }),
  ]);
  const payments = [...invoices.map(invoiceToPayment), ...sessions.map(sessionToPayment)].filter((p): p is PaymentInput => p !== null);
  return { payments, refunds: refunds.filter((r) => r.status === "succeeded") };
}
