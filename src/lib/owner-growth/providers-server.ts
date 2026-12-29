// Owner growth: Prisma glue for the providers added through the adapter contract (providers/*.ts).
// - Stage updates (Cal.com bookings, QuickBooks estimates) -> the opportunity with that email (or a new one).
// - Cal.com: API key (sealed, we register the webhook for the owner) or a plain webhook with a generated secret.
// - QuickBooks Online: OAuth tokens (sealed, refresh token rotates), webhook + hourly CDC polling fallback.
// Secrets are sealed with ADS_TOKEN_KEY (the same helper as Meta/Jobber/Stripe). Env is read inside functions.
import type { GrowthConnection, GrowthOpportunity, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AdsHttpError } from "@/lib/ads/workspace";
import type { TeamAccess } from "@/lib/ads/team/server";
import { decryptToken, encryptToken, tokenKey } from "@/lib/ads/meta/core/crypto";
import { GROWTH_ACTION_KINDS as K } from "./contracts";
import { feed, isUniqueViolation, who } from "./pipeline";
import { applyRefunds } from "./results";
import { recomputeOutcome, recordPayment } from "./results-server";
import { nextStage, type StageUpdate } from "./providers/contract";
import { CALCOM_API, CALCOM_TRIGGERS, calBookingToStage, checkCalKeyShape, newWebhookSecret, parseCalWebhook, verifyCalSignature } from "./providers/calcom";
import {
  emailOf, isVoidedPayment, paymentInvoiceIds, qboEnv, qboEstimateToStage, qboInvoiceLink, qboPaymentToPayment, QBO_ENTITIES, QBO_MINOR_VERSION, QBO_REVOKE_URL, QBO_TOKEN_URL,
  type QboChange, type QboCustomer, type QboEnv, type QboEstimate, type QboInvoice, type QboPayment, type QboRefundReceipt,
} from "./providers/quickbooks";

const db = prisma;
const DAY = 86_400_000;
type Fetch = typeof fetch;

function sealKey(what: string): Buffer {
  try {
    return tokenKey(process.env.ADS_TOKEN_KEY);
  } catch {
    throw new AdsHttpError(503, "unavailable", `Connecting ${what} isn't available right now. Try again later.`);
  }
}
const openKey = () => tokenKey(process.env.ADS_TOKEN_KEY);
function requireDecider(a: TeamAccess) {
  if (a.role !== "owner" && a.role !== "admin") throw new AdsHttpError(403, "owner_only", "Only the account owner or an admin can change connections.");
}
const conn = (workspaceId: string, provider: string) => db.growthConnection.findUnique({ where: { workspaceId_provider: { workspaceId, provider } } });

// ---------- stage updates (any provider) ----------
export type StageResult = "updated" | "created" | "duplicate" | "no_change" | "no_contact";
const fmtMoney = (minor: number, cur: string) => { try { return (minor / 100).toLocaleString("en-US", { style: "currency", currency: cur }); } catch { return `${(minor / 100).toFixed(2)} ${cur}`; } };
const STAGE_WORDS: Record<string, string> = { booked: "booked a call", cancelled: "cancelled their booking", no_show: "didn't show up", held: "had their call", quoted: "got a quote", lost: "declined the quote" };

/**
 * Link a booking/quote to the newest opportunity with that email (same live/test mode), or create one (source = provider,
 * never auto-replied: someone who booked or was quoted doesn't need a first reply). Replays are ignored by eventKey.
 */
export async function applyStageUpdate(workspaceId: string, u: StageUpdate, now = new Date()): Promise<{ result: StageResult; opportunityId: string | null }> {
  if (!u.contactEmail) return { result: "no_contact", opportunityId: null };
  let opp: GrowthOpportunity | null = await db.growthOpportunity.findFirst({ where: { workspaceId, mode: u.mode, contactEmail: u.contactEmail }, orderBy: { receivedAt: "desc" } });
  const detail = u.kind === "booking"
    ? { Booking: `${u.title ?? "Call"}${u.startsAt ? `, ${new Date(u.startsAt).toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}` }
    : { Quote: `${u.title ?? "Estimate"}${u.valueMinor ? `: ${fmtMoney(u.valueMinor, u.currency ?? "USD")}` : ""}` };
  let created = false;
  if (!opp) {
    try {
      opp = await db.growthOpportunity.create({
        data: {
          workspaceId, source: u.provider, sourceObjectId: u.objectId, kind: u.kind === "quote" ? "estimate" : "inquiry", mode: u.mode, consent: "inquiry",
          consentEvidence: u.kind === "booking" ? "booked a call with the business" : "received a quote from the business",
          contactName: u.contactName, contactEmail: u.contactEmail, contactPhone: u.contactPhone, service: u.title, message: u.note ?? u.title,
          details: detail, occurredAt: new Date(u.occurredAt), receivedAt: now, stage: u.stage, stageAt: new Date(u.occurredAt),
        },
      });
      created = true;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      opp = await db.growthOpportunity.findFirst({ where: { workspaceId, source: u.provider, sourceObjectId: u.objectId } });
      if (!opp) throw e;
    }
  }
  const to = created ? u.stage : nextStage({ stage: opp.stage, stageAt: opp.stageAt.getTime(), outcome: opp.outcome }, u);
  if (!to) return { result: "no_change", opportunityId: opp.id };
  // The feed line doubles as the replay guard (unique dedupeKey).
  const label = u.provider === "calcom" ? "Cal.com" : u.provider === "quickbooks" ? "QuickBooks" : u.provider;
  const fresh = await feed(db, workspaceId, K.stageUpdated, `${who(opp)} ${STAGE_WORDS[to] ?? to} (${label}${u.valueMinor ? `, ${fmtMoney(u.valueMinor, u.currency ?? "USD")}` : ""}).`, {
    dedupeKey: `stage:${u.provider}:${u.eventKey}:${opp.id}`.slice(0, 190), evidence: { opportunityId: opp.id, provider: u.provider, objectId: u.objectId, stage: to, mode: u.mode },
  });
  if (!fresh) return { result: "duplicate", opportunityId: opp.id };
  if (!created) {
    const details = { ...((opp.details ?? {}) as Record<string, string>), ...detail };
    await db.growthOpportunity.update({ where: { id: opp.id }, data: { stage: to, stageAt: new Date(u.occurredAt), details } });
  }
  return { result: created ? "created" : "updated", opportunityId: opp.id };
}

// ---------- Cal.com ----------
export const calcomWebhookUrl = (origin: string, workspaceId: string) => `${origin.replace(/\/$/, "")}/api/integrations/calcom/webhook/${workspaceId}`;

async function calFetch(f: Fetch, key: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await f(`${CALCOM_API}${path}`, { method: init.method ?? "GET", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: init.body ? JSON.stringify(init.body) : undefined, signal: AbortSignal.timeout(15_000) });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

/**
 * Connect Cal.com. With an API key: we check it, then register the webhook (booking created/rescheduled/cancelled, meeting
 * ended, no-shows) with a secret we generate. Without one: we generate the secret and the owner pastes URL + secret into
 * Cal.com → Settings → Developer → Webhooks. Either way deliveries are verified with X-Cal-Signature-256.
 */
export async function connectCalcom(a: TeamAccess, body: { key?: unknown }, origin: string, deps: { fetch?: Fetch } = {}) {
  requireDecider(a);
  const ws = a.workspace.id;
  const k = sealKey("Cal.com");
  const existing = await conn(ws, "calcom");
  const secret = existing?.webhookSecretEnc && existing.status !== "disconnected" ? decryptToken(existing.webhookSecretEnc, k) : newWebhookSecret();
  const rawKey = typeof body.key === "string" ? body.key.trim() : "";
  let data: Prisma.GrowthConnectionUncheckedCreateInput = { workspaceId: ws, provider: "calcom", status: "connected", authKind: "webhook_secret", mode: "live", webhookSecretEnc: encryptToken(secret, k), secretEnc: null, accountLabel: "Webhook", lastError: null, meta: {} };
  if (rawKey) {
    const shape = checkCalKeyShape(rawKey);
    if (!shape.ok) throw new AdsHttpError(400, "invalid", shape.error);
    const f = deps.fetch ?? fetch;
    const me = await calFetch(f, rawKey, "/me").catch(() => null);
    if (!me) throw new AdsHttpError(502, "calcom_down", "Cal.com didn't answer. Try again in a minute.");
    if (me.status === 401 || me.status === 403) throw new AdsHttpError(400, "calcom_key", "Cal.com refused that key. Check it's active (Settings → Security → API keys).");
    const user = ((me.json.data ?? {}) as { id?: number; email?: string; username?: string });
    const hook = await calFetch(f, rawKey, "/webhooks", { method: "POST", body: { active: true, subscriberUrl: calcomWebhookUrl(origin, ws), triggers: [...CALCOM_TRIGGERS], secret } }).catch(() => null);
    const webhookId = (hook?.json.data as { id?: string | number } | undefined)?.id;
    if (!hook || hook.status >= 300 || webhookId === undefined) throw new AdsHttpError(400, "calcom_webhook", "Cal.com didn't let us add the webhook. Add it yourself with the URL and secret below, or check the key's permissions.");
    data = { ...data, authKind: "api_key", mode: shape.mode, secretEnc: encryptToken(rawKey, k), accountLabel: user.email ?? user.username ?? shape.label, externalAccountId: user.id ? String(user.id) : null, meta: { webhookId: String(webhookId), keyLabel: shape.label } };
  }
  const { workspaceId: _w, provider: _p, ...update } = data;
  void _w; void _p;
  await db.growthConnection.upsert({ where: { workspaceId_provider: { workspaceId: ws, provider: "calcom" } }, create: data, update: { ...update, lastOkAt: null } });
  await feed(db, ws, K.sourceConnected, rawKey ? "You connected Cal.com. Bookings, cancellations and finished calls now update your inquiries." : "You set up the Cal.com webhook. Add the URL and secret in Cal.com to start receiving bookings.");
}

export async function disconnectCalcom(a: TeamAccess, deps: { fetch?: Fetch } = {}) {
  requireDecider(a);
  const c = await conn(a.workspace.id, "calcom");
  if (!c) return;
  const webhookId = (c.meta as { webhookId?: string } | null)?.webhookId;
  if (c.secretEnc && webhookId) {
    try {
      await calFetch(deps.fetch ?? fetch, decryptToken(c.secretEnc, openKey()), `/webhooks/${encodeURIComponent(webhookId)}`, { method: "DELETE" });
    } catch (e) {
      console.error("[owner-growth] cal.com webhook delete failed", e);
    }
  }
  await db.growthConnection.update({ where: { id: c.id }, data: { status: "disconnected", secretEnc: null, webhookSecretEnc: null, meta: {} } });
  await feed(db, a.workspace.id, K.sourceConnected, "You disconnected Cal.com. Komendly deleted the key and the webhook secret.");
}

export type CalcomIngest = { status: 200 | 401 | 404; result: string };
/** POST /api/integrations/calcom/webhook/<workspaceId>: verify the signature with that workspace's secret, then apply. */
export async function ingestCalcomWebhook(workspaceId: string, raw: string, signature: string | null, now = new Date()): Promise<CalcomIngest> {
  const c = await conn(workspaceId, "calcom");
  if (!c || c.status === "disconnected" || !c.webhookSecretEnc) return { status: 404, result: "no_connection" };
  let secret: string;
  try {
    secret = decryptToken(c.webhookSecretEnc, openKey());
  } catch {
    return { status: 401, result: "secret_unreadable" };
  }
  if (!verifyCalSignature(raw, signature, secret)) return { status: 401, result: "bad_signature" };
  const b = parseCalWebhook(raw);
  const touch = (lastEventAt?: Date) => db.growthConnection.update({ where: { id: c.id }, data: { lastOkAt: now, lastSyncAt: now, lastError: null, status: c.status === "error" ? "connected" : c.status, ...(lastEventAt ? { lastEventAt } : {}) } });
  if (!b) return { status: 200, result: "unparsed" };
  if (b.trigger === "PING") { await touch(); return { status: 200, result: "ping" }; }
  const u = calBookingToStage(b, c.mode === "test" ? "test" : "live", now.getTime());
  if (!u) { await touch(); return { status: 200, result: "ignored" }; }
  const r = await applyStageUpdate(workspaceId, u, now);
  await touch(now);
  return { status: 200, result: r.result };
}

// ---------- QuickBooks Online ----------
export class QboAuthError extends Error {}
interface QboTokens { access_token: string; refresh_token: string; expires_in?: number }

async function tokenCall(env: QboEnv, f: Fetch, form: Record<string, string>): Promise<QboTokens> {
  const res = await f(QBO_TOKEN_URL, {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(`${env.clientId}:${env.clientSecret}`).toString("base64")}`, accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await res.json().catch(() => ({}))) as Partial<QboTokens> & { error?: string };
  if (res.status === 400 || res.status === 401) throw new QboAuthError(j.error ?? `token ${res.status}`);
  if (!res.ok || !j.access_token || !j.refresh_token) throw new Error(`intuit token ${res.status}`);
  return j as QboTokens;
}
const sealTokens = (t: QboTokens, now: Date) => {
  const k = openKey();
  return { secretEnc: encryptToken(t.access_token, k), refreshTokenEnc: encryptToken(t.refresh_token, k), tokenExpiresAt: new Date(now.getTime() + (t.expires_in && t.expires_in > 0 ? t.expires_in : 3600) * 1000), refreshingUntil: null };
};

/** A valid access token: the stored one while it has >2 min left, else one refresh (single writer via refreshingUntil). */
async function qboAccessToken(env: QboEnv, id: string, deps: { fetch?: Fetch; now?: Date } = {}): Promise<string> {
  const now = () => deps.now ?? new Date();
  for (let i = 0; i < 6; i++) {
    const c = await db.growthConnection.findUnique({ where: { id } });
    if (!c || c.status === "disconnected" || !c.refreshTokenEnc) throw new QboAuthError("quickbooks not connected");
    if (c.secretEnc && c.tokenExpiresAt && c.tokenExpiresAt.getTime() - now().getTime() > 120_000) return decryptToken(c.secretEnc, openKey());
    const claim = await db.growthConnection.updateMany({ where: { id, OR: [{ refreshingUntil: null }, { refreshingUntil: { lt: now() } }] }, data: { refreshingUntil: new Date(now().getTime() + 30_000) } });
    if (claim.count !== 1) { await new Promise((r) => setTimeout(r, 1000)); continue; }
    try {
      const t = await tokenCall(env, deps.fetch ?? fetch, { grant_type: "refresh_token", refresh_token: decryptToken(c.refreshTokenEnc, openKey()) });
      // Rotation: store the new refresh token before using the new access token for anything.
      await db.growthConnection.update({ where: { id }, data: sealTokens(t, now()) });
      return t.access_token;
    } catch (e) {
      await db.growthConnection.update({ where: { id }, data: { refreshingUntil: null, ...(e instanceof QboAuthError ? { status: "error", lastError: "QuickBooks ended our access. Reconnect QuickBooks." } : {}) } });
      throw e;
    }
  }
  throw new Error("quickbooks token refresh busy");
}

async function qboGet<T>(env: QboEnv, c: GrowthConnection, path: string, deps: QboDeps = {}): Promise<T> {
  const f = deps.fetch ?? fetch;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await qboAccessToken(env, c.id, deps);
    const sep = path.includes("?") ? "&" : "?";
    const res = await f(`${env.apiBase}/v3/company/${encodeURIComponent(c.externalAccountId ?? "")}${path}${sep}minorversion=${QBO_MINOR_VERSION}`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 401 && attempt === 0) {
      await db.growthConnection.update({ where: { id: c.id }, data: { tokenExpiresAt: new Date(0) } }); // force one refresh
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new QboAuthError(`quickbooks ${path} ${res.status}`);
    if (res.status === 404) return {} as T;
    if (!res.ok) throw new Error(`quickbooks ${path} ${res.status}`);
    return (await res.json()) as T;
  }
  throw new QboAuthError("quickbooks unauthorized");
}
const getEntity = async <T>(env: QboEnv, c: GrowthConnection, name: string, id: string, deps: QboDeps) =>
  ((await qboGet<Record<string, T>>(env, c, `/${name.toLowerCase()}/${encodeURIComponent(id)}`, deps))[name] ?? null) as T | null;

/** OAuth callback: store sealed tokens for the realm (company). Sandbox companies are flagged test. */
export async function connectQuickBooks(a: TeamAccess, o: { code: string; realmId: string }, deps: { fetch?: Fetch; now?: Date } = {}): Promise<string> {
  requireDecider(a);
  const env = qboEnv();
  if (!env) throw new AdsHttpError(503, "unavailable", "Connecting QuickBooks isn't available yet.");
  sealKey("QuickBooks");
  if (!/^\d{1,32}$/.test(o.realmId)) throw new AdsHttpError(400, "invalid", "QuickBooks didn't say which company to connect.");
  const now = deps.now ?? new Date();
  const f = deps.fetch ?? fetch;
  const t = await tokenCall(env, f, { grant_type: "authorization_code", code: o.code, redirect_uri: env.redirectUri }).catch((e) => {
    throw new AdsHttpError(400, "quickbooks_auth", e instanceof QboAuthError ? "QuickBooks didn't accept the sign-in. Try connecting again." : "QuickBooks didn't answer. Try again in a minute.");
  });
  const ws = a.workspace.id;
  const sealed = sealTokens(t, now);
  const fields = { status: "connected", authKind: "oauth", mode: env.sandbox ? "test" : "live", externalAccountId: o.realmId, ...sealed, lastError: null, cursor: null, lastOkAt: null };
  const c = await db.growthConnection.upsert({ where: { workspaceId_provider: { workspaceId: ws, provider: "quickbooks" } }, create: { workspaceId: ws, provider: "quickbooks", ...fields }, update: fields });
  let name: string | null = null;
  try {
    const info = await qboGet<{ CompanyInfo?: { CompanyName?: string } }>(env, c, `/companyinfo/${o.realmId}`, { fetch: f });
    name = info.CompanyInfo?.CompanyName?.slice(0, 120) ?? null;
  } catch (e) {
    console.error("[owner-growth] quickbooks company info failed", e);
  }
  await db.growthConnection.update({ where: { id: c.id }, data: { accountLabel: name ?? `Company ${o.realmId}`, meta: { companyName: name, sandbox: env.sandbox } } });
  await feed(db, ws, K.sourceConnected, `You connected QuickBooks${name ? ` (${name})` : ""}${env.sandbox ? " in sandbox (test) mode" : ""}. Payments you record there, wires and checks included, now count as verified results.`);
  return c.id;
}

export async function disconnectQuickBooks(a: TeamAccess, deps: { fetch?: Fetch } = {}) {
  requireDecider(a);
  const c = await conn(a.workspace.id, "quickbooks");
  if (!c) return;
  const env = qboEnv();
  if (env && c.refreshTokenEnc) {
    try {
      await (deps.fetch ?? fetch)(QBO_REVOKE_URL, { method: "POST", headers: { authorization: `Basic ${Buffer.from(`${env.clientId}:${env.clientSecret}`).toString("base64")}`, accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ token: decryptToken(c.refreshTokenEnc, openKey()) }), signal: AbortSignal.timeout(15_000) });
    } catch (e) {
      console.error("[owner-growth] quickbooks revoke failed", e);
    }
  }
  await db.growthConnection.update({ where: { id: c.id }, data: { status: "disconnected", secretEnc: null, refreshTokenEnc: null, tokenExpiresAt: null, refreshingUntil: null } });
  await feed(db, a.workspace.id, K.sourceConnected, "You disconnected QuickBooks. Komendly deleted its access.");
}

type QboDeps = { fetch?: Fetch; now?: Date };
const modeOf = (c: GrowthConnection): "live" | "test" => (c.mode === "test" ? "test" : "live");

/** Void / delete: the whole payment is taken back (counted once, by a synthetic refund id). */
async function reverseQboPayment(c: GrowthConnection, paymentId: string, now: Date): Promise<boolean> {
  const pay = await db.growthPayment.findUnique({ where: { workspaceId_provider_providerPaymentId: { workspaceId: c.workspaceId, provider: "quickbooks", providerPaymentId: paymentId } } });
  if (!pay) return false;
  const r = applyRefunds(pay, [{ id: `void:${paymentId}`, amount: pay.amountMinor, currency: pay.currency }]);
  if (!r.changed) return false;
  await db.growthPayment.update({ where: { id: pay.id }, data: { refundedMinor: r.refundedMinor, refundIds: r.refundIds, status: r.status } });
  if (pay.opportunityId) await recomputeOutcome(pay.opportunityId, now);
  return true;
}

async function processQboPayment(env: QboEnv, c: GrowthConnection, p: QboPayment, deps: QboDeps): Promise<string> {
  const now = deps.now ?? new Date();
  if (isVoidedPayment(p)) return (await reverseQboPayment(c, p.Id, now)) ? "voided" : "ignored";
  const invoiceId = paymentInvoiceIds(p)[0];
  const invoice = invoiceId ? await getEntity<QboInvoice>(env, c, "Invoice", invoiceId, deps) : null;
  let email = emailOf(invoice);
  if (!email && p.CustomerRef?.value) email = emailOf(null, await getEntity<QboCustomer>(env, c, "Customer", p.CustomerRef.value, deps));
  const mode = modeOf(c);
  const opps = email ? await db.growthOpportunity.findMany({ where: { workspaceId: c.workspaceId, mode, contactEmail: email }, orderBy: { receivedAt: "desc" }, select: { id: true, mode: true, contactEmail: true, receivedAt: true }, take: 50 }) : [];
  const invCreated = invoice?.MetaData?.CreateTime ? Date.parse(invoice.MetaData.CreateTime) : NaN;
  const reference = qboInvoiceLink(invoice ? { email: emailOf(invoice) ?? email, createdAt: Number.isFinite(invCreated) ? invCreated : null } : null, mode, opps.map((o) => ({ ...o, receivedAt: o.receivedAt.getTime() })));
  const input = qboPaymentToPayment(p, { mode, email, reference, now: now.getTime() });
  if (!input) return "no_payment";
  const r = await recordPayment(c.workspaceId, input, now);
  return r.status === "same" ? "duplicate" : "payment";
}

async function processQboRefund(c: GrowthConnection, rr: QboRefundReceipt, now: Date): Promise<string> {
  const amount = Math.round(Number(rr.TotalAmt ?? 0) * 100);
  const email = emailOf(rr);
  if (!rr.Id || !(amount > 0) || !email || rr.status === "Deleted") return "ignored";
  const pay = await db.growthPayment.findFirst({ where: { workspaceId: c.workspaceId, provider: "quickbooks", customerEmail: email, status: { in: ["paid", "partially_refunded"] } }, orderBy: { occurredAt: "desc" } });
  if (!pay) return "no_payment";
  const r = applyRefunds(pay, [{ id: `rr:${rr.Id}`, amount, currency: pay.currency }]);
  if (!r.changed) return "duplicate";
  await db.growthPayment.update({ where: { id: pay.id }, data: { refundedMinor: r.refundedMinor, refundIds: r.refundIds, status: r.status } });
  if (pay.opportunityId) await recomputeOutcome(pay.opportunityId, now);
  return "refund";
}

async function processQboEstimate(env: QboEnv, c: GrowthConnection, e: QboEstimate, deps: QboDeps): Promise<string> {
  const now = deps.now ?? new Date();
  const customer = !e.BillEmail?.Address && e.CustomerRef?.value ? await getEntity<QboCustomer>(env, c, "Customer", e.CustomerRef.value, deps) : null;
  const u = qboEstimateToStage(e, { mode: modeOf(c), customer, now: now.getTime() });
  return u ? (await applyStageUpdate(c.workspaceId, u, now)).result : "ignored";
}

/** One changed entity (from a webhook): fetch its current state, then apply. */
async function processQboChange(env: QboEnv, c: GrowthConnection, ch: QboChange, deps: QboDeps): Promise<string> {
  const now = deps.now ?? new Date();
  if (ch.entity === "Payment") {
    if (ch.operation === "Delete" || ch.operation === "Void") return (await reverseQboPayment(c, ch.id, now)) ? "voided" : "ignored";
    const p = await getEntity<QboPayment>(env, c, "Payment", ch.id, deps);
    return p ? processQboPayment(env, c, p, deps) : "not_found";
  }
  if (ch.entity === "Estimate") {
    if (ch.operation === "Delete") return "ignored";
    const e = await getEntity<QboEstimate>(env, c, "Estimate", ch.id, deps);
    return e ? processQboEstimate(env, c, e, deps) : "not_found";
  }
  if (ch.entity === "RefundReceipt") {
    if (ch.operation === "Delete" || ch.operation === "Void") return "ignored";
    const rr = await getEntity<QboRefundReceipt>(env, c, "RefundReceipt", ch.id, deps);
    return rr ? processQboRefund(c, rr, now) : "not_found";
  }
  if (ch.entity === "Invoice" && ch.operation !== "Delete") {
    // An invoice update often means a payment was applied: (re)read the payments linked to it.
    const inv = await getEntity<QboInvoice>(env, c, "Invoice", ch.id, deps);
    const payIds = (inv?.LinkedTxn ?? []).filter((t) => t?.TxnType === "Payment" && t.TxnId).map((t) => t.TxnId!);
    let n = 0;
    for (const id of payIds.slice(0, 10)) {
      const p = await getEntity<QboPayment>(env, c, "Payment", id, deps);
      if (p && (await processQboPayment(env, c, p, deps)) === "payment") n++;
    }
    return n ? "payment" : "no_payment";
  }
  return "ignored";
}

/** Webhook deliveries (already signature-checked), grouped by realm. Errors are kept on the connection. */
export async function ingestQboChanges(changes: QboChange[], deps: QboDeps = {}): Promise<Record<string, number>> {
  const env = qboEnv();
  const out: Record<string, number> = {};
  if (!env) return { no_env: changes.length };
  const now = deps.now ?? new Date();
  for (const realm of [...new Set(changes.map((c) => c.realmId))]) {
    const conns = await db.growthConnection.findMany({ where: { provider: "quickbooks", externalAccountId: realm, status: { in: ["connected", "error"] } } });
    for (const c of conns) {
      for (const ch of changes.filter((x) => x.realmId === realm)) {
        try {
          const r = await processQboChange(env, c, ch, { ...deps, now });
          out[r] = (out[r] ?? 0) + 1;
        } catch (e) {
          out.error = (out.error ?? 0) + 1;
          console.error("[owner-growth] quickbooks change failed", ch.entity, ch.id, e);
          if (e instanceof QboAuthError) break;
        }
      }
      await db.growthConnection.update({ where: { id: c.id }, data: { lastEventAt: now } }).catch(() => undefined);
    }
    if (!conns.length) out.no_connection = (out.no_connection ?? 0) + 1;
  }
  return out;
}

const CDC_MAX_MS = 30 * DAY - 3_600_000;
/** Polling fallback: ChangeDataCapture since the cursor (first run: 30 days, QuickBooks' limit). Replays dedupe by id. */
export async function syncQuickBooks(workspaceId: string, deps: QboDeps = {}): Promise<Record<string, number> | null> {
  const env = qboEnv();
  const c = await conn(workspaceId, "quickbooks");
  if (!env || !c || c.status === "disconnected" || !c.refreshTokenEnc) return null;
  const now = deps.now ?? new Date();
  const since = new Date(Math.max(now.getTime() - CDC_MAX_MS, c.cursor ? Date.parse(c.cursor) || 0 : 0));
  type Cdc = { CDCResponse?: Array<{ QueryResponse?: Array<Record<string, unknown>> }> };
  let res: Cdc;
  try {
    res = await qboGet<Cdc>(env, c, `/cdc?entities=${QBO_ENTITIES.join(",")}&changedSince=${encodeURIComponent(since.toISOString())}`, deps);
  } catch (e) {
    const auth = e instanceof QboAuthError;
    await db.growthConnection.update({ where: { id: c.id }, data: { lastSyncAt: now, ...(auth ? { status: "error", lastError: "QuickBooks ended our access. Reconnect QuickBooks." } : { lastError: `QuickBooks sync failed: ${e instanceof Error ? e.message.slice(0, 200) : "error"}` }) } });
    return null;
  }
  const lists: Record<string, unknown[]> = {};
  for (const q of res.CDCResponse?.[0]?.QueryResponse ?? []) for (const [k, v] of Object.entries(q)) if (Array.isArray(v)) lists[k] = [...(lists[k] ?? []), ...v];
  const out: Record<string, number> = {};
  const bump = (k: string) => { out[k] = (out[k] ?? 0) + 1; };
  const d = { ...deps, now };
  let newest = 0;
  const seen = (x: { MetaData?: { LastUpdatedTime?: string | null } | null }) => { const t = Date.parse(x.MetaData?.LastUpdatedTime ?? ""); if (Number.isFinite(t)) newest = Math.max(newest, t); };
  try {
    for (const p of (lists.Payment ?? []) as QboPayment[]) { seen(p); bump(await processQboPayment(env, c, p, d)); }
    for (const e of (lists.Estimate ?? []) as QboEstimate[]) { seen(e); bump(await processQboEstimate(env, c, e, d)); }
    for (const r of (lists.RefundReceipt ?? []) as QboRefundReceipt[]) { seen(r); bump(await processQboRefund(c, r, now)); }
  } catch (e) {
    await db.growthConnection.update({ where: { id: c.id }, data: { lastSyncAt: now, lastError: `QuickBooks sync failed: ${e instanceof Error ? e.message.slice(0, 200) : "error"}` } });
    return null;
  }
  const lastEventAt = newest && (!c.lastEventAt || newest > c.lastEventAt.getTime()) ? { lastEventAt: new Date(Math.min(newest, now.getTime())) } : {};
  await db.growthConnection.update({ where: { id: c.id }, data: { status: "connected", lastSyncAt: now, lastOkAt: now, lastError: null, cursor: new Date(now.getTime() - 5 * 60_000).toISOString(), ...lastEventAt } });
  return out;
}

/** Cron: QuickBooks connections not synced in the last ~hour. */
export async function syncDueQuickBooks(now = new Date(), limit = 25): Promise<number> {
  if (!qboEnv()) return 0;
  const due = await db.growthConnection.findMany({ where: { provider: "quickbooks", status: { in: ["connected", "error"] }, refreshTokenEnc: { not: null }, OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: new Date(now.getTime() - 55 * 60_000) } }] }, select: { workspaceId: true }, take: limit, orderBy: { lastSyncAt: "asc" } });
  let n = 0;
  for (let i = 0; i < due.length; i += 4) {
    const settled = await Promise.allSettled(due.slice(i, i + 4).map((c) => syncQuickBooks(c.workspaceId, { now })));
    for (let j = 0; j < settled.length; j++) {
      const r = settled[j]!;
      if (r.status === "fulfilled" && r.value) n++;
      else if (r.status === "rejected") console.error("[owner-growth] quickbooks sync failed", due[i + j]!.workspaceId, r.reason);
    }
  }
  return n;
}

// ---------- owner view ----------
export interface ProviderConnectionsView {
  calcom: { status: string; authKind: string; mode: string; label: string | null; webhookUrl: string; webhookSecret: string | null; lastEventAt: string | null; lastError: string | null } | null;
  calcomWebhookUrl: string;
  quickbooks: { status: string; mode: string; label: string | null; lastOkAt: string | null; lastError: string | null } | null;
  quickbooksAvailable: boolean;
}

/** Connection details for the owner's card. The Cal.com secret is only returned to owners/admins (they paste it into Cal.com). */
export function providerConnectionsView(rows: { calcom: GrowthConnection | null; quickbooks: GrowthConnection | null }, o: { origin: string; workspaceId: string; canDecide: boolean }): ProviderConnectionsView {
  const cal = rows.calcom && rows.calcom.status !== "disconnected" ? rows.calcom : null;
  const qb = rows.quickbooks && rows.quickbooks.status !== "disconnected" ? rows.quickbooks : null;
  let secret: string | null = null;
  if (cal?.webhookSecretEnc && o.canDecide) {
    try { secret = decryptToken(cal.webhookSecretEnc, openKey()); } catch { secret = null; }
  }
  const url = calcomWebhookUrl(o.origin, o.workspaceId);
  return {
    calcom: cal && { status: cal.status, authKind: cal.authKind, mode: cal.mode, label: cal.accountLabel, webhookUrl: url, webhookSecret: secret, lastEventAt: cal.lastEventAt?.toISOString() ?? null, lastError: cal.lastError },
    calcomWebhookUrl: url,
    quickbooks: qb && { status: qb.status, mode: qb.mode, label: qb.accountLabel, lastOkAt: qb.lastOkAt?.toISOString() ?? null, lastError: qb.lastError },
    quickbooksAvailable: Boolean(qboEnv()),
  };
}
