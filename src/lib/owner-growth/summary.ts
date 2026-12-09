// Owner growth service: per-channel coverage, the rolling results summary (/ads/growth) and the weekly digest email.
// Pure TS. Evidence labels follow the PRD "Evidence and economics" table: verified (provider payment) vs owner-entered vs
// pipeline; an email-only association is shown but never counted as Ozzy's doing. Live data only (tests are excluded).

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** A polled payment source is stale when its last good sync is older than this (the sync runs hourly). */
export const STRIPE_STALE_MS = 6 * HOUR;

// ---------- coverage ----------
export type ChannelKey = "web_form" | "meta_lead" | "jobber" | "stripe";
export type CoverageState = "connected" | "not_connected" | "stale" | "error";
export interface ChannelCoverage { key: ChannelKey; label: string; gives: string; state: CoverageState; lastEventAt: string | null; note: string }

export interface CoverageInput {
  now: number;
  webForm: { hasLink: boolean; lastEventAt: number | null };
  meta: { connected: boolean; lastEventAt: number | null };
  jobber: { status: string | null; lastEventAt: number | null };
  stripe: { status: string | null; mode: string | null; lastOkAt: number | null; lastEventAt: number | null; lastError: string | null };
}

const iso = (t: number | null) => (t ? new Date(t).toISOString() : null);

export function coverage(i: CoverageInput): ChannelCoverage[] {
  const web: ChannelCoverage = i.webForm.lastEventAt
    ? { key: "web_form", label: "Website form", gives: "inquiries", state: "connected", lastEventAt: iso(i.webForm.lastEventAt), note: "Inquiries arrive in real time." }
    : { key: "web_form", label: "Website form", gives: "inquiries", state: "not_connected", lastEventAt: null, note: i.webForm.hasLink ? "Waiting for the first inquiry from your form." : "Inquiry link unavailable." };
  const meta: ChannelCoverage = i.meta.connected
    ? { key: "meta_lead", label: "Facebook & Instagram lead ads", gives: "inquiries", state: "connected", lastEventAt: iso(i.meta.lastEventAt), note: i.meta.lastEventAt ? "Leads arrive in real time." : "Connected. No lead yet." }
    : { key: "meta_lead", label: "Facebook & Instagram lead ads", gives: "inquiries", state: "not_connected", lastEventAt: null, note: "Not connected." };
  const js = i.jobber.status;
  const jobber: ChannelCoverage = js === "linked"
    ? { key: "jobber", label: "Jobber", gives: "requests + paid invoices", state: "connected", lastEventAt: iso(i.jobber.lastEventAt), note: "Requests and paid invoices arrive by webhook." }
    : js === "reconnect"
      ? { key: "jobber", label: "Jobber", gives: "requests + paid invoices", state: "error", lastEventAt: iso(i.jobber.lastEventAt), note: "Jobber stopped accepting our access. Reconnect it." }
      : { key: "jobber", label: "Jobber", gives: "requests + paid invoices", state: "not_connected", lastEventAt: null, note: "Not connected." };
  const s = i.stripe;
  let stripe: ChannelCoverage;
  if (!s.status || s.status === "disconnected") stripe = { key: "stripe", label: "Stripe", gives: "paid invoices + checkouts", state: "not_connected", lastEventAt: null, note: "Not connected." };
  else if (s.status === "error") stripe = { key: "stripe", label: "Stripe", gives: "paid invoices + checkouts", state: "error", lastEventAt: iso(s.lastEventAt), note: s.lastError ?? "Stripe refused the key. Reconnect it." };
  else if (!s.lastOkAt || i.now - s.lastOkAt > STRIPE_STALE_MS) stripe = { key: "stripe", label: "Stripe", gives: "paid invoices + checkouts", state: "stale", lastEventAt: iso(s.lastEventAt), note: s.lastOkAt ? `Last synced ${Math.round((i.now - s.lastOkAt) / HOUR)}h ago.` : "Not synced yet." };
  else stripe = { key: "stripe", label: "Stripe", gives: "paid invoices + checkouts", state: "connected", lastEventAt: iso(s.lastEventAt), note: `${s.mode === "test" ? "Test-mode key: results are labelled test and not counted. " : ""}Synced hourly.` };
  return [web, meta, jobber, stripe];
}

// ---------- summary ----------
export interface SummaryOpp {
  id: string; mode: string; stage: string; receivedAt: number; outcome: string | null; outcomeEvidence: string | null; outcomeLink: string | null;
  outcomeValueMinor: number | null; outcomeAt: number | null; ozzyReplied: boolean;
}
export interface SummaryPayment { mode: string; amountMinor: number; refundedMinor: number; currency: string; occurredAt: number; opportunityId: string | null; link: string | null }
export interface SummaryAttempt { state: string; mode: string; createdAt: number; sentAt: number | null; updatedAt: number; handoff: boolean; test: boolean }
export interface SummaryInput {
  now: number;
  days: number;
  paused: boolean;
  hasStandingPolicy: boolean;
  /** Live opportunities: received in the window, plus every still-open one (for pipeline aging). */
  opps: SummaryOpp[];
  /** Live provider payments that occurred in the window. */
  payments: SummaryPayment[];
  /** Attempts touched in the window. */
  attempts: SummaryAttempt[];
  /** Created times of attempts waiting for the owner. */
  pendingCreatedAt: number[];
  coverage: ChannelCoverage[];
  costs: { feeMinor: number | null; feeLabel: string | null; trackedSpendMinor: number; spendNote: string | null };
}

export interface StageAging { stage: string; count: number; oldestDays: number; medianDays: number }
export interface ResultsSummary {
  days: number; from: string; to: string; nothingHappened: boolean; currency: string;
  newInquiries: number;
  verified: { outcomes: number; cashMinor: number; refundedMinor: number; byReference: number; ozzyLinked: number; associationOnly: number; otherPayments: number; otherCashMinor: number };
  ownerEntered: { won: number; lost: number; valueMinor: number };
  pipeline: StageAging[];
  handled: { replied: number; practice: number; handedOff: number; blocked: number; problems: number };
  approvals: { pending: number; oldestHours: number | null };
  costs: { feeMinor: number | null; feeLabel: string | null; trackedSpendMinor: number; notes: string[] };
  blocked: string[];
  next: string;
}

const OPEN = new Set(["new", "responded", "handed_off", "qualified", "booked"]);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)]! : 0; };

export function buildSummary(i: SummaryInput): ResultsSummary {
  const from = i.now - i.days * DAY;
  const inWin = (t: number | null) => t !== null && t >= from && t <= i.now;
  const live = i.opps.filter((o) => o.mode === "live");
  const byId = new Map(live.map((o) => [o.id, o]));
  const pays = i.payments.filter((p) => p.mode === "live" && inWin(p.occurredAt));
  const currency = pays[0]?.currency ?? "USD";
  const net = (p: SummaryPayment) => (p.currency === currency ? Math.max(0, p.amountMinor - p.refundedMinor) : 0);
  const linked = pays.filter((p) => p.opportunityId && p.link);
  const linkedOpps = new Set(linked.filter((p) => net(p) > 0).map((p) => p.opportunityId!));
  const refOpps = new Set(linked.filter((p) => p.link === "reference" && net(p) > 0).map((p) => p.opportunityId!));
  const other = pays.filter((p) => !(p.opportunityId && p.link));
  const ownerWon = live.filter((o) => o.outcomeEvidence === "owner" && o.outcome === "won" && inWin(o.outcomeAt));
  const open = live.filter((o) => !o.outcome && OPEN.has(o.stage));
  const stages = new Map<string, number[]>();
  for (const o of open) stages.set(o.stage, [...(stages.get(o.stage) ?? []), (i.now - o.receivedAt) / DAY]);
  const pipeline = [...stages.entries()].map(([stage, ages]) => ({ stage, count: ages.length, oldestDays: Math.floor(Math.max(...ages)), medianDays: Math.floor(median(ages)) }));
  const atts = i.attempts.filter((a) => !a.test && inWin(a.updatedAt));
  const handled = {
    replied: atts.filter((a) => (a.state === "sent" || a.state === "confirmed") && inWin(a.sentAt)).length,
    practice: atts.filter((a) => a.state === "approved" && a.mode === "dry_run").length,
    handedOff: atts.filter((a) => a.handoff && inWin(a.createdAt)).length,
    blocked: atts.filter((a) => a.state === "denied").length,
    problems: atts.filter((a) => a.state === "failed" || a.state === "unconfirmed").length,
  };
  const oldestPending = i.pendingCreatedAt.length ? Math.min(...i.pendingCreatedAt) : null;
  const notes: string[] = [];
  if (i.costs.feeMinor === null) notes.push("No Komendly plan fee (not on a paid plan).");
  if (i.costs.spendNote) notes.push(i.costs.spendNote);
  const blocked: string[] = [];
  for (const c of i.coverage) if (c.state === "error" || c.state === "stale") blocked.push(`${c.label}: ${c.note}`);
  const payConnected = i.coverage.some((c) => (c.key === "stripe" || c.key === "jobber") && c.state !== "not_connected");
  const inqConnected = i.coverage.some((c) => c.key !== "stripe" && c.state !== "not_connected");
  if (!payConnected) blocked.push("No payment source connected: paid jobs can't be verified (connect Stripe or Jobber).");
  const newInquiries = live.filter((o) => inWin(o.receivedAt)).length;
  const verified = {
    outcomes: linkedOpps.size, cashMinor: linked.reduce((s, p) => s + net(p), 0), refundedMinor: pays.reduce((s, p) => s + (p.currency === currency ? p.refundedMinor : 0), 0),
    byReference: refOpps.size, ozzyLinked: [...refOpps].filter((id) => byId.get(id)?.ozzyReplied).length, associationOnly: [...linkedOpps].filter((id) => !refOpps.has(id)).length,
    otherPayments: other.length, otherCashMinor: other.reduce((s, p) => s + net(p), 0),
  };
  const ownerLost = live.filter((o) => o.outcomeEvidence === "owner" && o.outcome === "lost" && inWin(o.outcomeAt)).length;
  const nothingHappened = !newInquiries && !pays.length && !ownerWon.length && !ownerLost && !i.pendingCreatedAt.length && !Object.values(handled).some(Boolean);
  const oldestOpen = open.filter((o) => i.now - o.receivedAt > 7 * DAY).length;
  const errored = i.coverage.find((c) => c.state === "error" || c.state === "stale");
  const next = i.paused ? "Ozzy is paused. Resume it so new inquiries get a reply."
    : i.pendingCreatedAt.length ? `Review ${i.pendingCreatedAt.length} repl${i.pendingCreatedAt.length === 1 ? "y" : "ies"} waiting for you${oldestPending ? ` (oldest ${Math.max(1, Math.round((i.now - oldestPending) / HOUR))}h)` : ""}.`
    : errored ? `Reconnect ${errored.label}.`
    : !inqConnected ? "Connect your website form (or lead ads, or Jobber) so Ozzy sees new inquiries."
    : !payConnected ? "Connect Stripe or Jobber so paid jobs count as verified results."
    : !i.hasStandingPolicy ? "Let Ozzy send first replies on its own inside your rules (today every reply waits for you)."
    : oldestOpen ? `Follow up on ${oldestOpen} inquir${oldestOpen === 1 ? "y" : "ies"} open for more than a week.`
    : "Keep replying to every new inquiry within minutes.";
  return {
    days: i.days, from: new Date(from).toISOString(), to: new Date(i.now).toISOString(), nothingHappened, currency, newInquiries, verified,
    ownerEntered: { won: ownerWon.length, lost: ownerLost, valueMinor: ownerWon.reduce((s, o) => s + (o.outcomeValueMinor ?? 0), 0) },
    pipeline, handled, approvals: { pending: i.pendingCreatedAt.length, oldestHours: oldestPending === null ? null : Math.round((i.now - oldestPending) / HOUR) },
    costs: { feeMinor: i.costs.feeMinor, feeLabel: i.costs.feeLabel, trackedSpendMinor: i.costs.trackedSpendMinor, notes }, blocked, next,
  };
}

// ---------- weekly digest ----------
export function money(minor: number, currency = "USD"): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Plain lines shared by the digest and anything else that wants text. "No activity" collapses to one line. */
export function summaryLines(s: ResultsSummary): string[] {
  if (s.nothingHappened) return [`No activity in the last ${s.days} days: no new inquiries, replies or payments.`];
  const v = s.verified;
  const out = [
    `Verified results: ${v.outcomes ? `${plural(v.outcomes, "paid job")} from your inquiries, ${money(v.cashMinor, s.currency)} collected` : "none yet"}${v.refundedMinor ? ` (${money(v.refundedMinor, s.currency)} refunded)` : ""}.`,
  ];
  if (v.outcomes) out.push(`  Linked by an invoice or job reference: ${v.byReference}${v.ozzyLinked ? ` (Ozzy replied first on ${v.ozzyLinked})` : ""}. Same customer only: ${v.associationOnly} (not counted as Ozzy's).`);
  if (v.otherPayments) out.push(`  Other payments not tied to an inquiry: ${v.otherPayments}, ${money(v.otherCashMinor, s.currency)}.`);
  const o = s.ownerEntered;
  out.push(`You entered: ${o.won + o.lost ? `${o.won} won${o.valueMinor ? ` (${money(o.valueMinor, s.currency)})` : ""}, ${o.lost} lost` : "nothing"}.`);
  out.push(`New inquiries: ${s.newInquiries}.`);
  out.push(`Open pipeline: ${s.pipeline.length ? s.pipeline.map((p) => `${p.count} ${p.stage.replace("_", " ")} (oldest ${p.oldestDays}d)`).join(", ") : "nothing open"}.`);
  const h = s.handled;
  out.push(`Ozzy handled: ${h.replied} replied, ${h.handedOff} handed to you${h.practice ? `, ${h.practice} practice (not sent)` : ""}${h.blocked ? `, ${h.blocked} blocked by your rules` : ""}${h.problems ? `, ${h.problems} failed or unconfirmed` : ""}.`);
  out.push(`Waiting for you: ${s.approvals.pending ? `${s.approvals.pending} (oldest ${s.approvals.oldestHours}h)` : "nothing"}.`);
  out.push(`Costs: ${s.costs.feeMinor !== null ? `Komendly ${money(s.costs.feeMinor)}${s.costs.feeLabel ? ` (${s.costs.feeLabel})` : ""}` : "no Komendly fee"}${s.costs.trackedSpendMinor ? `, tracked spend ${money(s.costs.trackedSpendMinor)}` : ""}.`);
  for (const b of s.blocked) out.push(`Needs fixing: ${b}`);
  out.push(`Next: ${s.next}`);
  return out;
}

export function renderDigest(s: ResultsSummary, o: { businessName: string; url: string }): { subject: string; text: string; html: string } {
  const lines = summaryLines(s);
  const subject = s.nothingHappened ? `${o.businessName}: no activity this week` : `${o.businessName}: your week with Ozzy${s.verified.outcomes ? ` · ${money(s.verified.cashMinor, s.currency)} verified` : ""}`;
  const text = [...lines, "", `Details, approvals and pause: ${o.url}`, "You get this because you turned on the weekly results email. Turn it off on that page."].join("\n");
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1530">${lines.map((l) => `<p style="margin:0 0 8px${l.startsWith("  ") ? ";padding-left:16px;color:#555" : ""}">${esc(l.trim())}</p>`).join("")}<p style="margin:16px 0 0"><a href="${esc(o.url)}">Open Ozzy's desk</a></p><p style="font-size:12px;color:#777">You get this because you turned on the weekly results email. Turn it off on that page.</p></div>`;
  return { subject: subject.slice(0, 160), text, html };
}
