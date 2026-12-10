// Live Ozzy follow-up contract shared by web and engine (pure TS + zod + node:crypto; engine COPYs this file).
// History rows live in AdsEvent with deterministic ids (idempotent inserts); due actions are AdJob rows whose id is
// derived from the action key, so a duplicate event, retry or restart yields at most one intended action.
import crypto from "node:crypto";
import { z } from "zod";
import { confidenceOf, rankByEvidence, severityOf, type RankConfidence } from "../revenue/rank";
import { claimsOf, outcomeProps, tallyOutcomes } from "./outcomes";
import { inQuietHours } from "../owner-growth/enforce";
import type { QuietHours } from "../owner-growth/contracts";
import { planAction, type ApprovedRule, type DispatchSnapshot, type FollowUpAction, type Opportunity, type WorkflowKind } from "./policy";

export const LIVE = {
  STATE: "follow_up_workflow",
  SOURCE: "follow_up_source_event",
  ACTION: "follow_up_action",
  ATTEMPT: "follow_up_attempt",
  OUTCOME: "follow_up_outcome",
  OPT_OUT: "follow_up_opt_out",
  ACTIVATED: "follow_up_activated",
  FIRST_HANDLED: "follow_up_first_handled",
  SYNC_JOB: "follow_up_sync",
  ACTION_JOB: "follow_up_action",
  FLAG: "sys_follow_up",
  SOURCE_NAME: "shopify",
} as const;
export const SYNC_EVERY_MS = 5 * 60_000;

// Never spam (Hormozi: speed and persistence, but one good nudge, at a decent hour). Buyer emails don't go out at night in the
// store's timezone, and one buyer gets at most one Ozzy follow-up per cooldown, whichever rule (conversion/repeat) fired.
export const FU_QUIET_START = "21:00";
export const FU_QUIET_END = "08:00";
/** Timezone used when Shopify doesn't tell us the store's (documented fallback; the owner's market is mostly US). */
export const FU_DEFAULT_TIMEZONE = "America/New_York";
export const FU_CONTACT_COOLDOWN_MS = 7 * 24 * 3_600_000;
const QUIET_STEP_MS = 15 * 60_000;

export const quietWindow = (timezone: string | null | undefined): QuietHours => ({ start: FU_QUIET_START, end: FU_QUIET_END, timezone: timezone?.trim() || FU_DEFAULT_TIMEZONE });

/** null = fine to send now; else the first quarter-hour after the quiet window ends (at most ~13h away). An unreadable timezone counts as quiet (fail closed) until the cap. */
export function quietUntil(now: number, timezone: string | null | undefined): number | null {
  const q = quietWindow(timezone);
  if (!inQuietHours(now, q)) return null;
  const start = Math.ceil(now / QUIET_STEP_MS) * QUIET_STEP_MS;
  for (let t = start; t <= now + 16 * 3_600_000; t += QUIET_STEP_MS) if (!inQuietHours(t, q)) return t;
  return now + 16 * 3_600_000;
}

/** True when a follow-up to this same buyer was SENT inside the cooldown (the action asking is excluded by the caller). */
export function contactCapped(sentAts: number[], now: number, cooldownMs = FU_CONTACT_COOLDOWN_MS): boolean {
  return sentAts.some((t) => Number.isFinite(t) && t <= now && now - t < cooldownMs);
}
export const LOOKBACK_MS = 30 * 24 * 3_600_000;

const h = (...parts: string[]) => crypto.createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);
export const workflowId = (ws: string) => `follow-up-workflow:${ws}`;
export const sourceEventId = (ws: string, type: string, recordId: string) => `fu-src:${h(ws, type, recordId)}`;
export const actionId = (key: string) => `fu-act:${h(key)}`;
export const attemptId = (id: string) => `fu-try:${h(id)}`;
export const outcomeId = (ws: string, orderId: string) => `fu-out:${h(ws, orderId)}`;
export const optOutId = (ws: string, customerRef: string) => `fu-opt:${h(ws, customerRef)}`;
export const firstHandledId = (ws: string) => `fu-first:${ws}`;
export const activatedId = (ws: string, version: string) => `fu-on:${h(ws, version)}`;
export const syncJobId = (ws: string, now: number) => `fu-sync:${ws}:${Math.floor(now / SYNC_EVERY_MS)}`;
/** Buyer reference stored in history: the provider customer id, scoped to the workspace. Never contact details. */
export const customerRef = (ws: string, customerGid: string) => `c_${h(ws, customerGid)}`;

export const liveRule = z.object({
  kind: z.enum(["conversion", "repeat_sale"]),
  url: z.string().url(), offer: z.string().min(1).max(160), message: z.string().min(1).max(600),
  delayHours: z.number().int().min(1).max(24 * 90),
  version: z.string().min(1), approvedAt: z.number().int().nonnegative(),
  productHandle: z.string().min(1).nullable(),
});
export type LiveRule = z.infer<typeof liveRule>;
export const syncStatus = z.object({
  lastAttemptAt: z.number().nullable(), lastOkAt: z.number().nullable(),
  failingStep: z.enum(["token", "checkouts", "orders", "store"]).nullable(), error: z.string().max(300).nullable(),
});
export const workflowState = z.object({
  revision: z.number().int().nonnegative(),
  status: z.enum(["active", "paused"]),
  shopDomain: z.string().regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/),
  activatedAt: z.number().int().nonnegative(),
  /** Test mode: Shopify test orders qualify (labelled test end to end, never counted as sales); sends are allowlisted. */
  testMode: z.boolean().default(false),
  rules: z.object({ conversion: liveRule.optional(), repeat_sale: liveRule.optional() }),
  sync: syncStatus,
});
export type WorkflowState = z.infer<typeof workflowState>;
export const emptySync: z.infer<typeof syncStatus> = { lastAttemptAt: null, lastOkAt: null, failingStep: null, error: null };

/** `/products/<handle>` from the owner's existing product page URL (null = any product). */
export function productHandleFrom(url: string): string | null {
  try {
    const m = new URL(url).pathname.match(/\/products\/([a-z0-9][a-z0-9-_.]*)/i);
    return m?.[1] ? decodeURIComponent(m[1]).toLowerCase() : null;
  } catch { return null; }
}

// ---------- Provider records (normalized; contact details never leave the send path) ----------
export const money = z.object({ amountMinor: z.number().int().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/) });
export interface CheckoutRecord { id: string; createdAt: number; completedAt: number | null; customerGid: string | null; handles: string[]; total: z.infer<typeof money> | null; recoverUrl: string | null }
export interface OrderRecord { id: string; name: string; createdAt: number; test: boolean; financial: string; cancelled: boolean; customerGid: string | null; handles: string[]; total: z.infer<typeof money>; refundedMinor: number; komendlyAdId: string | null; followUpActionId?: string | null }

export const sourceProps = z.object({
  source: z.literal("shopify"), type: z.enum(["checkout_abandoned", "order_paid", "order_refunded"]),
  recordId: z.string(), occurredAt: z.number(), test: z.boolean(), customerRef: z.string().nullable(),
  handles: z.array(z.string()).max(20), komendlyAdId: z.string().nullable().default(null), amountMinor: z.number().int().nullable(), currency: z.string().nullable(), label: z.string().max(80).nullable(),
});
export type SourceProps = z.infer<typeof sourceProps>;

export const actionPayload = z.object({
  key: z.string(), kind: z.enum(["conversion", "repeat_sale"]), ruleVersion: z.string(), recordId: z.string(),
  customerGid: z.string(), occurredAt: z.number().int(), dueAt: z.number().int(), offerUrl: z.string(), test: z.boolean().default(false),
}).strict();
export type ActionPayload = z.infer<typeof actionPayload>;

export const actionStatus = z.enum(["queued", "sent", "stopped", "needs_review", "handoff"]);
export const actionProps = z.object({
  status: actionStatus, kind: z.enum(["conversion", "repeat_sale"]), ruleVersion: z.string(), recordId: z.string(),
  customerRef: z.string(), dueAt: z.number(), at: z.number(), reason: z.string().nullable(), receiptId: z.string().nullable(),
  test: z.boolean(),
});
export type ActionProps = z.infer<typeof actionProps>;

// Outcome rows and what they may claim are defined once in ./outcomes (re-exported for existing importers).
export { outcomeProps, type OutcomeProps } from "./outcomes";

const ruleFor = (ws: string, r: LiveRule): ApprovedRule => ({ workspaceId: ws, offerId: r.url, kind: r.kind, version: r.version, approvedAt: r.approvedAt, delayMs: r.delayHours * 3_600_000 });
const offerMatches = (r: LiveRule, handles: string[]) => !r.productHandle || handles.includes(r.productHandle);

export interface Planned { action: FollowUpAction; payload: ActionPayload }
type PlanPayload = Omit<ActionPayload, "test"> & { test?: boolean };

/** Fresh eligible records -> due actions. Checkouts must start after approval (no backfill blasts); a past order
 *  qualifies for a refill reminder only when that reminder comes due after approval. */
export function planFromRecords(ws: string, state: WorkflowState, checkouts: CheckoutRecord[], orders: OrderRecord[], now: number): Planned[] {
  if (state.status !== "active") return [];
  const out: Planned[] = [];
  const push = (r: LiveRule, kind: WorkflowKind, recordId: string, customerGid: string, occurredAt: number, test = false) => {
    const opportunity: Opportunity = { workspaceId: ws, offerId: r.url, kind, source: LIVE.SOURCE_NAME, sourceRecordId: recordId, occurredAt };
    const action = planAction(ruleFor(ws, r), opportunity, now);
    const payload: PlanPayload = { key: action?.key ?? "", kind, ruleVersion: r.version, recordId, customerGid, occurredAt, dueAt: action?.dueAt ?? 0, offerUrl: r.url, test };
    if (action) out.push({ action, payload: { ...payload, test } });
  };
  const conv = state.rules.conversion;
  if (conv) for (const c of checkouts) {
    if (c.completedAt || !c.customerGid || c.createdAt < conv.approvedAt || !offerMatches(conv, c.handles)) continue;
    push(conv, "conversion", c.id, c.customerGid, c.createdAt);
  }
  const rep = state.rules.repeat_sale;
  if (rep) for (const o of orders) {
    if ((o.test && !state.testMode) || o.cancelled || o.financial !== "PAID" || !o.customerGid || o.createdAt + rep.delayHours * 3_600_000 < rep.approvedAt || !offerMatches(rep, o.handles)) continue;
    push(rep, "repeat_sale", o.id, o.customerGid, o.createdAt, o.test);
  }
  return out;
}

/** `internal` = the store itself is test/internal (Komendly's pilot store): every record is labelled test. */
export function sourceEvents(ws: string, checkouts: CheckoutRecord[], orders: OrderRecord[], internal = false): { id: string; props: SourceProps }[] {
  const rows: { id: string; props: SourceProps }[] = [];
  for (const c of checkouts) if (!c.completedAt) rows.push({ id: sourceEventId(ws, "checkout_abandoned", c.id), props: { source: "shopify", type: "checkout_abandoned", recordId: c.id, occurredAt: c.createdAt, test: internal, customerRef: c.customerGid ? customerRef(ws, c.customerGid) : null, handles: c.handles.slice(0, 20), amountMinor: c.total?.amountMinor ?? null, currency: c.total?.currency ?? null, label: null, komendlyAdId: null } });
  for (const o of orders) {
    if (o.financial === "PAID" || o.financial === "PARTIALLY_REFUNDED" || o.financial === "REFUNDED") rows.push({ id: sourceEventId(ws, "order_paid", o.id), props: { source: "shopify", type: "order_paid", recordId: o.id, occurredAt: o.createdAt, test: o.test || internal, customerRef: o.customerGid ? customerRef(ws, o.customerGid) : null, handles: o.handles.slice(0, 20), amountMinor: o.total.amountMinor, currency: o.total.currency, label: o.name, komendlyAdId: o.komendlyAdId } });
    if (o.refundedMinor > 0) rows.push({ id: sourceEventId(ws, `order_refunded:${o.refundedMinor}`, o.id), props: { source: "shopify", type: "order_refunded", recordId: o.id, occurredAt: o.createdAt, test: o.test || internal, customerRef: o.customerGid ? customerRef(ws, o.customerGid) : null, handles: o.handles.slice(0, 20), amountMinor: o.refundedMinor, currency: o.total.currency, label: o.name, komendlyAdId: o.komendlyAdId } });
  }
  return rows;
}

/** Fresh provider view of one action at execution time. Unknown never becomes permission. */
export interface FreshRecord {
  checkoutCompleted?: boolean | null;          // conversion: checkout became an order
  orderedSince?: boolean | null;               // any order by this customer after the source record (Shopify's own flag or orders query)
  marketing: "SUBSCRIBED" | "NOT_SUBSCRIBED" | "UNSUBSCRIBED" | "PENDING" | "INVALID" | null;
  existingEmail: "NOT_SENT" | "SENT" | "SCHEDULED" | "UNSUPPORTED" | null; // Shopify's own abandoned-checkout email
  email: string | null;
}
export function snapshotFor(ws: string, action: FollowUpAction, s: { state: WorkflowState | null; subscription: "active" | "ended" | "unknown"; connected: boolean | null; optedOut: boolean; flagOn: boolean; fresh: FreshRecord | null; quietUntil?: number | null; contactCapped?: boolean }): DispatchSnapshot {
  const rule = s.state?.rules[action.opportunity.kind];
  const record: DispatchSnapshot["record"] = !s.fresh ? "unknown"
    : action.opportunity.kind === "conversion" ? (s.fresh.checkoutCompleted === true || s.fresh.orderedSince === true ? "paid" : s.fresh.checkoutCompleted === false && s.fresh.orderedSince === false ? "eligible" : "unknown")
    : s.fresh.orderedSince === true ? "ineligible" : s.fresh.orderedSince === false ? "eligible" : "unknown";
  const m = s.fresh?.marketing;
  return {
    workspaceId: ws, actionKey: action.key, ruleVersion: rule?.version ?? "",
    workflow: s.state?.status === "active" && s.flagOn ? "active" : "paused",
    connection: s.connected === true ? "connected" : s.connected === false ? "disconnected" : "unknown",
    subscription: s.subscription,
    consent: s.optedOut || m === "UNSUBSCRIBED" || m === "NOT_SUBSCRIBED" || m === "INVALID" ? "opted_out" : m === "SUBSCRIBED" && s.fresh?.email ? "permitted" : "unknown",
    record,
    existingFlow: !s.fresh ? "unknown" : s.fresh.existingEmail === "SENT" || s.fresh.existingEmail === "SCHEDULED" ? "sent"
      : s.fresh.existingEmail === "NOT_SENT" || (action.opportunity.kind === "repeat_sale" && s.fresh.existingEmail === "UNSUPPORTED") ? "not_sent" : "unknown",
    quietUntil: s.quietUntil ?? null, contactCapped: s.contactCapped ?? false,
  };
}

/** Subscription check: the $197 plan (or any paid/trialing plan) active, or Shopify-billed. */
export function subscriptionState(ws: { subscriptionStatus: string; suspendedAt: Date | null }): "active" | "ended" | "unknown" {
  if (ws.suspendedAt) return "ended";
  if (["active", "trialing", "past_due"].includes(ws.subscriptionStatus)) return "active";
  if (["canceled", "unpaid", "incomplete_expired", "ended"].includes(ws.subscriptionStatus)) return "ended";
  return "unknown";
}

// ---------- Buyer opt-out link ----------
const mac = (secret: string, body: string) => crypto.createHmac("sha256", secret).update(`fu-opt:${body}`).digest("base64url");
export function signOptOut(ws: string, ref: string, secret: string) {
  const body = Buffer.from(JSON.stringify([ws, ref])).toString("base64url");
  return `${body}.${mac(secret, body)}`;
}
export function verifyOptOut(token: string, secret: string): { workspaceId: string; customerRef: string } | null {
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined || !secret) return null;
  const a = Buffer.from(mac(secret, body)); const b = Buffer.from(sig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const v = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return Array.isArray(v) && typeof v[0] === "string" && typeof v[1] === "string" ? { workspaceId: v[0], customerRef: v[1] } : null;
  } catch { return null; }
}

// ---------- Message (owner-approved text; no AI) ----------
export function renderFollowUp(r: { message: string; offer: string; storeName: string; link: string; optOutUrl: string }) {
  const subject = r.offer.length > 70 ? `${r.offer.slice(0, 67)}...` : r.offer;
  const text = [r.message, `${r.link}`, "--", `${r.storeName}`, `Don't want these emails? Opt out: ${r.optOutUrl}`].join("\n\n");
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  const html = `<!DOCTYPE html><html><body style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1a1530;padding:24px"><div style="max-width:560px">${r.message.split(/\n+/).map((l) => `<p style="font-size:16px;line-height:1.6">${esc(l)}</p>`).join("")}<p><a href="${esc(r.link)}" style="display:inline-block;background:#1a1530;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">View ${esc(r.offer)}</a></p><p style="color:#666;font-size:13px">${esc(r.storeName)} · <a href="${esc(r.optOutUrl)}" style="color:#666">Unsubscribe</a></p></div></body></html>`;
  return { subject, text, html };
}

/** Send guard: test mode delivers only to allowlisted addresses (FOLLOW_UP_RECIPIENT_ALLOWLIST) unless FOLLOW_UP_SEND_MODE=live. */
export function recipientAllowed(email: string, env: Record<string, string | undefined>): boolean {
  if (env.FOLLOW_UP_SEND_MODE === "live") return true;
  const list = (env.FOLLOW_UP_RECIPIENT_ALLOWLIST ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.includes(email.trim().toLowerCase());
}

// ---------- Owner summary ----------
export interface HistoryRow { id: string; name: string; createdAt: number; props: unknown }
export function weekStart(t: number) { const d = new Date(t); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.getTime(); }
export function summarize(rows: HistoryRow[], now: number) {
  const since = weekStart(now);
  const week = rows.filter((r) => r.createdAt >= since);
  const acts = week.filter((r) => r.name === LIVE.ACTION).map((r) => actionProps.safeParse(r.props)).flatMap((p) => (p.success && !p.data.test ? [p.data] : []));
  const outs = tallyOutcomes(week.filter((r) => r.name === LIVE.OUTCOME).map((r) => outcomeProps.safeParse(r.props)).flatMap((p) => (p.success ? [p.data] : [])));
  const src = week.filter((r) => r.name === LIVE.SOURCE).map((r) => sourceProps.safeParse(r.props)).flatMap((p) => (p.success && !p.data.test ? [p.data] : []));
  return {
    since,
    opportunities: src.filter((s) => s.type !== "order_refunded").length,
    delivered: acts.filter((a) => a.status === "sent").length,
    stopped: acts.filter((a) => a.status === "stopped").length,
    needsReview: acts.filter((a) => a.status === "needs_review" || a.status === "handoff").length,
    queued: acts.filter((a) => a.status === "queued").length,
    // Claims follow ./outcomes: results need source evidence; same-customer timing is an association only.
    verifiedOrders: outs.linkedOrders,
    matchedOrders: outs.linkedOrders,
    linkedRevenueMinor: outs.linkedNetMinor,
    adOrders: outs.acquisitionOrders,
    adRevenueMinor: outs.acquisitionNetMinor,
    assistOrders: outs.assistOrders,
    /** Orders that came back through Ozzy's tagged email link (assist evidence). */
    matchedRevenueMinor: outs.assistNetMinor,
    associatedOrders: outs.associatedOrders,
    associatedRevenueMinor: outs.associatedNetMinor,
    refundedMinor: outs.refundedMinor,
    currency: outs.currency,
    replies: null as number | null, // replies go to the owner's own inbox; Komendly does not see them
  };
}

// ---------- Next creative (the learn -> generate-demand step; cites a specific buyer pattern or result) ----------
export interface NextCreative { kind: "winning_ad" | "checkout_hesitation" | "best_seller"; handle: string | null; adId: string | null; reason: string; prompt: string }
// ---------- The store's one constraint (same ranking core as Komendly's own revenue loop: src/lib/revenue/rank.ts) ----------
export type StoreConstraintKey = "demand" | "checkout" | "repeat";
export interface StoreConstraint { key: StoreConstraintKey; label: string; evidence: string; severity: number; confidence: RankConfidence; rank: number }
/** Benchmarks are labelled assumptions for a small Shopify store (replace with measured ones as stores accumulate history). */
export const STORE_BENCHMARKS = { ordersPer30d: 30, checkoutCompletion: 0.5, repeatShare: 0.2 } as const;

export function storeConstraints(rows: HistoryRow[], now: number): StoreConstraint[] {
  const since = now - 30 * 864e5;
  const all = rows.filter((r) => r.name === LIVE.SOURCE && r.createdAt >= now - 90 * 864e5).map((r) => sourceProps.safeParse(r.props)).flatMap((p) => (p.success && !p.data.test ? [p.data] : []));
  const src = all.filter((s) => s.occurredAt >= since);
  const orders = src.filter((s) => s.type === "order_paid");
  const abandoned = src.filter((s) => s.type === "checkout_abandoned").length;
  // Repeat: only buyers whose first order (90-day window) is 3+ weeks old have had time to come back.
  const first = new Map<string, number>(), count = new Map<string, number>();
  for (const o of all) if (o.type === "order_paid" && o.customerRef) { first.set(o.customerRef, Math.min(first.get(o.customerRef) ?? Infinity, o.occurredAt)); count.set(o.customerRef, (count.get(o.customerRef) ?? 0) + 1); }
  const perBuyer = new Map([...count].filter(([ref]) => (first.get(ref) ?? now) <= now - 21 * 864e5));
  const repeaters = [...perBuyer.values()].filter((n) => n >= 2).length;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const demandSeverity = Math.round(Math.min(5, Math.max(1, STORE_BENCHMARKS.ordersPer30d / Math.max(orders.length, 1))) * 100) / 100;
  const checkoutN = orders.length + abandoned;
  return rankByEvidence<Omit<StoreConstraint, "rank">>([
    { key: "demand", label: "More buyers", severity: demandSeverity, confidence: orders.length >= 5 ? "measured" : "estimated",
      evidence: `${orders.length} paid order${orders.length === 1 ? "" : "s"} in 30 days (aim: ${STORE_BENCHMARKS.ordersPer30d}+).` },
    { key: "checkout", label: "Finish more checkouts", severity: severityOf(orders.length, checkoutN, STORE_BENCHMARKS.checkoutCompletion).severity, confidence: confidenceOf(checkoutN),
      evidence: `${orders.length} of ${checkoutN} started checkouts were paid (${checkoutN ? pct(orders.length / checkoutN) : "n/a"}, typical ${pct(STORE_BENCHMARKS.checkoutCompletion)}).` },
    { key: "repeat", label: "Bring buyers back", severity: severityOf(repeaters, perBuyer.size, STORE_BENCHMARKS.repeatShare).severity, confidence: confidenceOf(perBuyer.size),
      evidence: `${repeaters} of ${perBuyer.size} buyers from 3+ weeks ago ordered again (${perBuyer.size ? pct(repeaters / perBuyer.size) : "n/a"}, typical ${pct(STORE_BENCHMARKS.repeatShare)}).` },
  ]);
}

export function nextCreative(rows: HistoryRow[], now: number, storeUrl: string): NextCreative | null {
  const since = now - 7 * 864e5;
  const focus = storeConstraints(rows, now)[0]?.key ?? "demand";
  const src = rows.filter((r) => r.name === LIVE.SOURCE && r.createdAt >= since).map((r) => sourceProps.safeParse(r.props)).flatMap((p) => (p.success && !p.data.test ? [p.data] : []));
  const outs = rows.filter((r) => r.name === LIVE.OUTCOME && r.createdAt >= since).map((r) => outcomeProps.safeParse(r.props)).flatMap((p) => (p.success && !p.data.test ? [p.data] : []));
  const money = (minor: number, cur: string) => new Intl.NumberFormat("en", { style: "currency", currency: cur }).format(minor / 100);
  const byAd = new Map<string, { n: number; minor: number; cur: string }>();
  for (const o of outs) { const adId = claimsOf(o).adId; if (!adId) continue; const v = byAd.get(adId) ?? { n: 0, minor: 0, cur: o.currency }; v.n++; v.minor += o.amountMinor - o.refundedMinor; byAd.set(adId, v); }
  const best = [...byAd.entries()].sort((a, b) => b[1].minor - a[1].minor)[0];
  if (best) return { kind: "winning_ad", handle: null, adId: best[0], reason: `Your Komendly ad brought ${best[1].n} Shopify-confirmed order${best[1].n === 1 ? "" : "s"} (${money(best[1].minor, best[1].cur)}) this week. Make a fresh version before it wears out.`, prompt: `Make a fresh variation of my best-selling Komendly ad (${best[0]}): same offer, new hook and visuals. Store: ${storeUrl}` };
  const count = (type: SourceProps["type"]) => { const m = new Map<string, number>(); for (const s of src) if (s.type === type) for (const h of s.handles) m.set(h, (m.get(h) ?? 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1])[0]; };
  const hes = count("checkout_abandoned");
  // The store's one constraint decides which ad comes next: checkout drop-off -> answer the hesitation; otherwise demand.
  const hesitation = hes && (hes[1] >= 2 || (focus === "checkout" && hes[1] >= 1));
  if (hesitation && hes) return { kind: "checkout_hesitation", handle: hes[0], adId: null, reason: `${hes[1]} shoppers left checkout with ${hes[0].replace(/-/g, " ")} this week. An ad that answers their hesitation (price, fit, shipping) can win them and new buyers back.`, prompt: `Make an ad for ${hes[0].replace(/-/g, " ")} that answers why shoppers hesitate at checkout. Product: ${storeUrl.replace(/\/$/, "")}/products/${hes[0]}` };
  const top = count("order_paid");
  if (top) return { kind: "best_seller", handle: top[0], adId: null, reason: `${top[0].replace(/-/g, " ")} sold ${top[1]} time${top[1] === 1 ? "" : "s"} this week. Put fresh ad spend behind what's already selling.`, prompt: `Make a new ad for my best seller, ${top[0].replace(/-/g, " ")}. Product: ${storeUrl.replace(/\/$/, "")}/products/${top[0]}` };
  return null;
}
