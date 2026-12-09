// QuickBooks Online adapter (payments recorded in the books: wire, ACH, check, card; estimates = quotes). Pure TS (Node crypto only).
// OAuth 2.0 (Intuit): authorize https://appcenter.intuit.com/connect/oauth2, token https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer,
// scope com.intuit.quickbooks.accounting (we only ever read). Webhooks: header intuit-signature = base64(HMAC-SHA256(verifier
// token, raw body)); body is either the legacy { eventNotifications: [{ realmId, dataChangeEvent: { entities: [{ name, id,
// operation, lastUpdated }] } }] } or a CloudEvents array [{ type: "qbo.payment.created.v1", intuitentityid, intuitaccountid, time }].
// Polling fallback: GET /v3/company/<realm>/cdc?entities=...&changedSince=<ISO> (max 30 days back).
import { createHmac, timingSafeEqual } from "node:crypto";
import { iso, type NormalizedEvent, type ProviderAdapter, type StageUpdate } from "./contract";
import type { PaymentInput } from "../results";

export const QBO_AUTHORIZE_URL = "https://appcenter.intuit.com/connect/oauth2";
export const QBO_TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
export const QBO_REVOKE_URL = "https://developer.api.intuit.com/v2/oauth2/tokens/revoke";
export const QBO_SCOPE = "com.intuit.quickbooks.accounting";
export const QBO_MINOR_VERSION = "75";
export const QBO_DEFAULT_REDIRECT = "https://www.komendly.com/api/integrations/quickbooks/callback";
export const QBO_ENTITIES = ["Payment", "Invoice", "Estimate", "RefundReceipt"] as const;
export type QboEntityName = (typeof QBO_ENTITIES)[number];
/** Polled hourly: stale after this long without a good sync. */
export const QBO_STALE_MS = 6 * 3_600_000;

export interface QboEnv { clientId: string; clientSecret: string; redirectUri: string; sandbox: boolean; apiBase: string; verifierToken: string | null }
/** Read inside functions (never at module level). null = not configured: the connect button says it isn't available yet. */
export function qboEnv(env: Record<string, string | undefined> = process.env): QboEnv | null {
  const clientId = env.INTUIT_CLIENT_ID?.trim();
  const clientSecret = env.INTUIT_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const sandbox = (env.INTUIT_ENV?.trim().toLowerCase() || "production") !== "production";
  return {
    clientId, clientSecret, sandbox, redirectUri: env.INTUIT_REDIRECT_URI?.trim() || QBO_DEFAULT_REDIRECT,
    apiBase: sandbox ? "https://sandbox-quickbooks.api.intuit.com" : "https://quickbooks.api.intuit.com",
    verifierToken: env.INTUIT_WEBHOOK_VERIFIER_TOKEN?.trim() || null,
  };
}

export function verifyIntuitSignature(rawBody: string, header: string | null, verifierToken: string | null): boolean {
  if (!header || !verifierToken) return false;
  const want = Buffer.from(createHmac("sha256", verifierToken).update(rawBody, "utf8").digest("base64"));
  const got = Buffer.from(header.trim());
  return want.length === got.length && timingSafeEqual(want, got);
}

export interface QboChange { realmId: string; entity: string; id: string; operation: string; at: number | null }
const OPS: Record<string, string> = { created: "Create", updated: "Update", deleted: "Delete", void: "Void", voided: "Void", merged: "Merge", emailed: "Emailed" };
const ENTITY: Record<string, string> = { payment: "Payment", invoice: "Invoice", estimate: "Estimate", refundreceipt: "RefundReceipt" };

/** Both webhook formats -> a flat change list. Entities we don't read are dropped. */
export function parseQboWebhook(raw: string): QboChange[] {
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return [];
  }
  const out: QboChange[] = [];
  const t = (v: unknown) => { const x = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(x) ? x : null; };
  if (Array.isArray(j)) {
    for (const e of j as Array<Record<string, unknown>>) {
      const m = /^qbo\.([a-z]+)\.([a-z]+)\.v\d+$/.exec(String(e?.type ?? ""));
      const entity = m ? ENTITY[m[1]!] : undefined;
      if (!m || !entity || typeof e.intuitentityid !== "string" || typeof e.intuitaccountid !== "string") continue;
      out.push({ realmId: e.intuitaccountid, entity, id: e.intuitentityid, operation: OPS[m[2]!] ?? m[2]!, at: t(e.time) });
    }
    return out;
  }
  for (const n of ((j as { eventNotifications?: unknown[] })?.eventNotifications ?? []) as Array<{ realmId?: unknown; dataChangeEvent?: { entities?: Array<Record<string, unknown>> } }>) {
    if (typeof n?.realmId !== "string") continue;
    for (const e of n.dataChangeEvent?.entities ?? []) {
      if (typeof e?.id !== "string" || typeof e.name !== "string" || !(QBO_ENTITIES as readonly string[]).includes(e.name)) continue;
      out.push({ realmId: n.realmId, entity: e.name, id: e.id, operation: typeof e.operation === "string" ? e.operation : "Update", at: t(e.lastUpdated) });
    }
  }
  return out;
}

// ---------- entities (fields we read) ----------
interface Ref { value?: string | null; name?: string | null }
interface Meta { CreateTime?: string | null; LastUpdatedTime?: string | null }
export interface QboLinkedTxn { TxnId?: string | null; TxnType?: string | null }
export interface QboPayment { Id: string; TotalAmt?: number | null; TxnDate?: string | null; CurrencyRef?: Ref | null; CustomerRef?: Ref | null; Line?: Array<{ Amount?: number | null; LinkedTxn?: QboLinkedTxn[] | null } | null> | null; MetaData?: Meta | null; PrivateNote?: string | null; status?: string | null }
export interface QboInvoice { Id: string; TotalAmt?: number | null; Balance?: number | null; TxnDate?: string | null; CustomerRef?: Ref | null; BillEmail?: { Address?: string | null } | null; LinkedTxn?: QboLinkedTxn[] | null; MetaData?: Meta | null; CurrencyRef?: Ref | null; status?: string | null }
export interface QboEstimate { Id: string; TotalAmt?: number | null; TxnDate?: string | null; TxnStatus?: string | null; CustomerRef?: Ref | null; BillEmail?: { Address?: string | null } | null; MetaData?: Meta | null; CurrencyRef?: Ref | null; DocNumber?: string | null; status?: string | null }
export interface QboRefundReceipt { Id: string; TotalAmt?: number | null; TxnDate?: string | null; CustomerRef?: Ref | null; BillEmail?: { Address?: string | null } | null; MetaData?: Meta | null; CurrencyRef?: Ref | null; status?: string | null }
export interface QboCustomer { Id: string; DisplayName?: string | null; PrimaryEmailAddr?: { Address?: string | null } | null; PrimaryPhone?: { FreeFormNumber?: string | null } | null }

const ms = (s: string | null | undefined) => { const t = s ? Date.parse(s) : NaN; return Number.isFinite(t) ? t : null; };
/** TxnDate is a calendar date (company time zone): count it at noon UTC so it lands on the same day everywhere. */
const txnDate = (d: string | null | undefined) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T12:00:00Z`) : null);
const minor = (n: number | null | undefined) => Math.round(Number(n ?? 0) * 100);
export const emailOf = (x: { BillEmail?: { Address?: string | null } | null } | null | undefined, c?: QboCustomer | null) =>
  (x?.BillEmail?.Address ?? c?.PrimaryEmailAddr?.Address ?? "").split(/[,;]/)[0]!.trim().toLowerCase() || null;

/** Invoice ids a payment was applied to. */
export function paymentInvoiceIds(p: QboPayment): string[] {
  return [...new Set((p.Line ?? []).flatMap((l) => l?.LinkedTxn ?? []).filter((t) => t?.TxnType === "Invoice" && t.TxnId).map((t) => t.TxnId!))];
}

/** A voided payment keeps its id with a zero amount (QuickBooks marks it "Voided" in the private note); deleted ones come back as status Deleted. */
export function isVoidedPayment(p: QboPayment): boolean {
  return p.status === "Deleted" || (!(Number(p.TotalAmt ?? 0) > 0) && /void/i.test(p.PrivateNote ?? ""));
}

export interface OppForLink { id: string; mode: string; contactEmail: string | null; receivedAt: number }
/**
 * Explicit link for a QuickBooks payment: the invoice it paid belongs to the inquiry's email AND the invoice was created
 * after the inquiry arrived (the business invoiced someone who wrote in first). Otherwise null (same-email association only).
 */
export function qboInvoiceLink(invoice: { email: string | null; createdAt: number | null } | null, mode: string, opps: OppForLink[]): string | null {
  if (!invoice?.email || !invoice.createdAt) return null;
  const hit = opps.filter((o) => o.mode === mode && o.contactEmail?.toLowerCase() === invoice.email && o.receivedAt <= invoice.createdAt!).sort((a, b) => b.receivedAt - a.receivedAt)[0];
  return hit?.id ?? null;
}

export function qboPaymentToPayment(p: QboPayment, o: { mode: "live" | "test"; email: string | null; reference: string | null; now: number }): PaymentInput | null {
  const amount = minor(p.TotalAmt);
  if (!p?.Id || !(amount > 0) || isVoidedPayment(p)) return null;
  const at = txnDate(p.TxnDate) ?? ms(p.MetaData?.CreateTime) ?? o.now;
  return {
    provider: "quickbooks", providerPaymentId: p.Id, kind: "qbo_payment", mode: o.mode, amountMinor: amount, currency: (p.CurrencyRef?.value || "USD").toUpperCase(),
    customerEmail: o.email, paymentIntentId: null, reference: o.reference, occurredAt: Math.min(at, o.now),
  };
}

/** Estimate -> quote stage (Rejected = lost). Value = estimate total. */
export function qboEstimateToStage(e: QboEstimate, o: { mode: "live" | "test"; customer: QboCustomer | null; now: number }): StageUpdate | null {
  const email = emailOf(e, o.customer);
  if (!e?.Id || !email || e.status === "Deleted") return null;
  const status = e.TxnStatus ?? "Pending";
  const at = ms(e.MetaData?.LastUpdatedTime) ?? txnDate(e.TxnDate) ?? o.now;
  return {
    provider: "quickbooks", kind: "quote", objectId: e.Id, eventKey: `estimate:${e.Id}:${status}`, stage: status === "Rejected" ? "lost" : "quoted", mode: o.mode,
    contactEmail: email, contactName: o.customer?.DisplayName?.slice(0, 200) ?? e.CustomerRef?.name?.slice(0, 200) ?? null, contactPhone: o.customer?.PrimaryPhone?.FreeFormNumber?.slice(0, 50) ?? null,
    title: `Estimate${e.DocNumber ? ` #${e.DocNumber}` : ""} (${status.toLowerCase()})`, startsAt: null, valueMinor: minor(e.TotalAmt), currency: (e.CurrencyRef?.value || "USD").toUpperCase(),
    occurredAt: Math.min(at, o.now), note: null,
  };
}

export const quickbooksAdapter: ProviderAdapter = {
  id: "quickbooks", label: "QuickBooks Online", capabilities: ["payment", "invoice", "quote", "customer"], authKinds: ["oauth"], delivery: "both",
  gives: "payments recorded in your books (wire, ACH, check) + estimates",
  normalize: {
    Payment: (raw, ctx) => {
      const p = qboPaymentToPayment(raw as QboPayment, { mode: ctx.mode ?? "live", email: null, reference: null, now: ctx.now });
      return p ? [{ type: "payment", payment: p } satisfies NormalizedEvent] : [];
    },
    Estimate: (raw, ctx) => {
      const u = qboEstimateToStage(raw as QboEstimate, { mode: ctx.mode ?? "live", customer: null, now: ctx.now });
      return u ? [{ type: "stage", update: u } satisfies NormalizedEvent] : [];
    },
    RefundReceipt: (raw, ctx) => {
      const r = raw as QboRefundReceipt;
      const amount = minor(r?.TotalAmt);
      return r?.Id && amount > 0 ? [{ type: "refund", provider: "quickbooks", providerPaymentId: null, customerEmail: emailOf(r), refundId: `rr:${r.Id}`, amountMinor: amount, occurredAt: txnDate(r.TxnDate) ?? ctx.now }] : [];
    },
  },
  coverage: (s, now) => {
    if (!s.status || s.status === "disconnected") return { state: "not_connected", lastEventAt: null, note: "Not connected." };
    if (s.status === "error") return { state: "error", lastEventAt: iso(s.lastEventAt), note: s.lastError ?? "QuickBooks stopped accepting our access. Reconnect it." };
    if (!s.lastOkAt || now - s.lastOkAt > QBO_STALE_MS) return { state: "stale", lastEventAt: iso(s.lastEventAt), note: s.lastOkAt ? `Last synced ${Math.round((now - s.lastOkAt) / 3_600_000)}h ago.` : "Not synced yet." };
    return { state: "connected", lastEventAt: iso(s.lastEventAt), note: `${s.mode === "test" ? "Sandbox company: results are labelled test and not counted. " : ""}Updates by webhook, checked hourly.` };
  },
};

// ---------- OAuth helpers ----------
export function qboAuthorizeUrl(env: QboEnv, state: string): string {
  const u = new URL(QBO_AUTHORIZE_URL);
  u.searchParams.set("client_id", env.clientId);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", QBO_SCOPE);
  u.searchParams.set("redirect_uri", env.redirectUri);
  u.searchParams.set("state", state);
  return u.toString();
}

const signPart = (secret: string, body: string) => createHmac("sha256", secret).update(`qbo_state:${body}`).digest("base64url");
/** Signed state binding the flow to a workspace + user + browser nonce, valid 10 minutes. */
export function signQboState(o: { workspaceId: string; userId: string; nonce: string }, secret: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ w: o.workspaceId, u: o.userId, n: o.nonce, e: Math.floor(now / 1000) + 600 })).toString("base64url");
  return `${body}.${signPart(secret, body)}`;
}
export function verifyQboState(state: string | null | undefined, secret: string, now = Date.now()): { workspaceId: string; userId: string; nonce: string } | null {
  const [body, sig] = (state ?? "").split(".");
  if (!body || !sig || !secret) return null;
  const a = Buffer.from(signPart(secret, body));
  const b = Buffer.from(sig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { w?: unknown; u?: unknown; n?: unknown; e?: unknown };
    if (typeof p.w !== "string" || typeof p.u !== "string" || typeof p.n !== "string" || typeof p.e !== "number" || p.e < now / 1000) return null;
    return { workspaceId: p.w, userId: p.u, nonce: p.n };
  } catch {
    return null;
  }
}
