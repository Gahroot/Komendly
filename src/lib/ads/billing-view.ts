// What the billing page and the account menu SAY about a customer's plan and payments, in plain words. Pure (no Prisma/Stripe),
// so it is unit-tested and shared by the page, the menu and /api/ads/me. Real data only: nothing here invents a date or an amount.
import { PREPAY_KIND } from "./three-months";
import { getOffer, getPlan, getTopup, planDisplayName, UNLOCK_PACK_NOTE } from "./billing-config";

/** "Jan 5" (adds the year when it is not this year). UTC, like every billing date on the page. */
export function shortDate(d: Date, now: Date = new Date()): string {
  const sameYear = d.getUTCFullYear() === now.getUTCFullYear();
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}

/** What Stripe says about the live subscription right now (null: not read, or Stripe unreachable: show the stored text). */
export interface LiveSubscription {
  cancelAtPeriodEnd: boolean;
  /** When access ends if it is cancelled (period end, or the scheduled cancel date). */
  endsAt: Date | null;
  /** Live Stripe price billing cadence ("month" | "year"), when known from subscription items. */
  interval?: "month" | "year" | null;
}

/** What a workspace has bought outside a plan, from its credit ledger. */
export interface PurchaseState {
  /** The $9 unlock was paid. */
  unlockedPack: boolean;
  /** A $19 editor pass is running until this date. */
  editPassEnds: Date | null;
  /** A credit pack was bought (credits never expire). */
  boughtCredits: boolean;
}

/** Sort positive top-up ledger rows into what was bought: the $9 unlock (its note), or a plain credit pack ("top-up (N)"). */
export function classifyTopups(rows: readonly { note: string | null; delta: number }[]): Pick<PurchaseState, "unlockedPack" | "boughtCredits"> {
  const paid = rows.filter((r) => r.delta > 0);
  return { unlockedPack: paid.some((r) => r.note === UNLOCK_PACK_NOTE), boughtCredits: paid.some((r) => r.note?.startsWith("top-up")) };
}

export interface PlanCardInput extends PurchaseState {
  paid: boolean;
  /** Display name of the stored plan (null: none). */
  planName: string | null;
  subscriptionStatus: string;
  currentPeriodEnd: Date | null;
  canceledAt: Date | null;
  /** The free pack was used up. */
  trialUsedAt: Date | null;
  live: LiveSubscription | null;
  now?: Date;
}

export interface PlanCardView {
  title: string;
  badge: string;
  line: string;
  /** Cancelled but still running: the page points at Manage subscription to resume. */
  endingSoon: boolean;
}

export function planCardView(i: PlanCardInput): PlanCardView {
  const now = i.now ?? new Date();
  if (i.paid) {
    const title = i.planName ?? "Your plan";
    if (i.live?.cancelAtPeriodEnd && i.live.endsAt) {
      return { title, badge: "ending", line: `Ends ${shortDate(i.live.endsAt, now)}. You keep your plan until then.`, endingSoon: true };
    }
    if (i.subscriptionStatus === "trialing" && i.currentPeriodEnd) return { title, badge: "free trial", line: `Free until ${shortDate(i.currentPeriodEnd, now)}. Your card is charged that day unless you cancel first.`, endingSoon: false };
    const badge = i.subscriptionStatus === "past_due" ? "payment due" : i.subscriptionStatus;
    return { title, badge, line: i.currentPeriodEnd ? `Renews ${shortDate(i.currentPeriodEnd, now)}` : "Your plan is active.", endingSoon: false };
  }
  if (i.subscriptionStatus === "canceled" && i.planName) {
    const when = i.canceledAt ?? i.currentPeriodEnd;
    return { title: i.planName, badge: "canceled", line: `${when ? `Canceled on ${shortDate(when, now)}.` : "Canceled."} Pick a plan below to start again.`, endingSoon: false };
  }
  const passLine = i.editPassEnds ? `Editor pass until ${shortDate(i.editPassEnds, now)}.` : null;
  if (i.unlockedPack) {
    return { title: "Pack unlocked", badge: "paid", line: `${passLine ? `${passLine} ` : ""}You paid once and nothing renews. Pick a plan below if you want more.`, endingSoon: false };
  }
  if (i.editPassEnds) return { title: "Editor pass", badge: "paid", line: `Editor pass until ${shortDate(i.editPassEnds, now)}. Nothing renews.`, endingSoon: false };
  if (i.boughtCredits) return { title: "Credit pack", badge: "paid", line: "You bought credits once and nothing renews. Pick a plan below if you want more.", endingSoon: false };
  return { title: "Free plan", badge: i.trialUsedAt ? "free ads used" : "free ads", line: "Pick a plan below to make more ads and videos.", endingSoon: false };
}

/** The account menu's plan line ("Free plan", "Starter plan", "Pack unlocked", "Editor pass until Jan 5"). */
export function accountPlanLine(i: { planLabel: string; isPaid: boolean; packUnlocked?: boolean; editPassUntil?: string | null; now?: Date }): string {
  if (i.isPaid) return `${i.planLabel} plan`;
  const pass = i.editPassUntil ? `Editor pass until ${shortDate(new Date(i.editPassUntil), i.now)}` : null;
  if (i.packUnlocked) return pass ? `Pack unlocked. ${pass}` : "Pack unlocked";
  return pass ?? "Free plan";
}

/** The small plan chip on the home credits row ("Free", "Starter", "Pack unlocked", "Editor pass"). */
export function accountPlanChip(i: { planLabel: string; isPaid: boolean; packUnlocked?: boolean; editPassUntil?: string | null }): string {
  if (i.isPaid) return i.planLabel;
  return i.packUnlocked ? "Pack unlocked" : i.editPassUntil ? "Editor pass" : i.planLabel;
}

// ---- Payments ----

/** An AdsEvent row of name "purchased" (a paid Checkout) or "renewed" (a paid renewal invoice). */
export interface PaymentEvent {
  name: string;
  createdAt: Date;
  props: unknown;
}

export interface PaymentRow {
  at: Date;
  label: string;
  amountCents: number;
  /** The CreditLedger.stripeRef this payment's credits carry (`checkout:<session>` or the invoice id), to match it to a history row. */
  ledgerRef: string | null;
  /** Where "Receipt" goes (our own route, which looks the receipt up in Stripe), or null. */
  receiptHref: string | null;
}

const asRec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

function paymentLabel(name: string, p: Record<string, unknown>): string {
  const key = typeof p.key === "string" ? p.key : "";
  const kind = typeof p.kind === "string" ? p.kind : "";
  if (name === "renewed") {
    const plan = typeof p.plan === "string" ? getPlan(p.plan) : undefined;
    return plan ? `${planDisplayName(plan)} renewal` : "Plan renewal";
  }
  if (kind === PREPAY_KIND) return "Ozzy Ad Department, 3 months";
  if (kind === "topup") return getTopup(key)?.name ?? "Credit pack";
  if (kind === "offer") { const o = getOffer(key); const plan = o ? getPlan(o.plan) : undefined; return plan ? `${planDisplayName(plan)} first month` : "Plan first month"; }
  if (kind === "plan" || kind === "free_month") { const plan = getPlan(key); return plan ? planDisplayName(plan) : "Plan"; }
  return "Payment";
}

/** Real money in, newest first: only events that carry a stored amount above $0 (a $0 free-month start is not a payment). */
export function paymentRows(events: readonly PaymentEvent[]): PaymentRow[] {
  const rows: PaymentRow[] = [];
  for (const e of events) {
    const p = asRec(e.props);
    const cents = typeof p.amountCents === "number" ? p.amountCents : 0;
    if (!(cents > 0) || (typeof p.currency === "string" && p.currency.toLowerCase() !== "usd")) continue;
    const sessionId = e.name === "purchased" && typeof p.checkoutSessionId === "string" ? p.checkoutSessionId : null;
    const invoiceId = e.name === "renewed" && typeof p.invoiceId === "string" ? p.invoiceId : null;
    rows.push({
      at: e.createdAt,
      label: paymentLabel(e.name, p),
      amountCents: cents,
      ledgerRef: sessionId ? `checkout:${sessionId}` : invoiceId,
      receiptHref: sessionId ? `/api/ads-billing/receipt?session=${encodeURIComponent(sessionId)}` : invoiceId ? `/api/ads-billing/receipt?invoice=${encodeURIComponent(invoiceId)}` : null,
    });
  }
  return rows.sort((a, b) => b.at.getTime() - a.at.getTime());
}
