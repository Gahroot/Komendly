// Owner growth service: ONE report per period (weekly, or the period a subscription renewal closed). Pure TS (engine COPYs it).
// It merges the results summary (summary.ts buildSummary), the Meta platform numbers and the work heartbeat, compares with the
// prior period of equal length, and labels every number with its evidence class and sample size. Honesty rules, all enforced here:
//  - tests / practice / synthetic rows and merged duplicates never reach this file (callers pass live, unmerged rows only);
//  - a number is never called a win: "verified" means a payment tied to an inquiry by an invoice/job reference;
//  - collected money is REVENUE (cash in), never profit;
//  - a change vs the prior period is shown only when both periods have at least MIN_SAMPLE items behind them;
//  - not enough data / zero results is stated plainly, with what was done and what blocks, never dressed up.
import type { Heartbeat } from "./heartbeat";
import { money, type ResultsSummary } from "./summary";

export const MIN_SAMPLE = 5;

export type EvidenceClass = "platform_attributed" | "reference_verified" | "association" | "owner_reported" | "pipeline";
export const EVIDENCE_LABEL: Record<EvidenceClass, string> = {
  platform_attributed: "Reported by the ad platform (not independently verified)",
  reference_verified: "Verified: payment linked to the inquiry by an invoice or job reference",
  association: "Association only: same customer paid, not counted as Ozzy's result",
  owner_reported: "Entered by you (not verified)",
  pipeline: "Activity count (not a result)",
};

export interface ReportNumber { key: string; label: string; value: string; evidence: EvidenceClass; n: number; prior: string | null; change: string | null; note: string | null }
export type ReportVerdict = "results" | "zero_results" | "not_enough_data";

export interface PlatformNumbers { spendMinor: number; leads: number; days: number; currency: string }
export interface WorkSplit { replied: number; followUps: number; handedOff: number; publishes: number; merged: number; medianFirstResponseMin: number | null }

export interface ReportInput {
  kind: "weekly" | "renewal";
  businessName: string;
  now: number;
  days: number;
  current: ResultsSummary;
  prior: ResultsSummary | null;
  platform: { current: PlatformNumbers | null; prior: PlatformNumbers | null };
  work: { current: WorkSplit; prior: WorkSplit | null };
  heartbeat: Heartbeat | null;
  /** Live inquiry count per source in the period (web_form, meta_lead, ...). */
  bySource: Record<string, number>;
}

export interface UnifiedReport {
  kind: "weekly" | "renewal";
  headline: string;
  verdict: ReportVerdict;
  period: { from: string; to: string; days: number };
  priorPeriod: { from: string; to: string } | null;
  numbers: ReportNumber[];
  did: string[];
  why: string[];
  learned: string[];
  next: string[];
  blockers: string[];
  heartbeat: { status: string; detail: string } | null;
  notes: string[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sourceLabel = (s: string) => s.replace(/_/g, " ");

/** "up 20%" / "down 3" only with enough evidence in BOTH periods; else say why not. */
export function compare(cur: number, prior: number | null, nCur: number, nPrior: number): { text: string | null; note: string | null } {
  if (prior === null) return { text: null, note: "no earlier period to compare with" };
  if (Math.min(nCur, nPrior) < MIN_SAMPLE) return { text: null, note: `too few to compare (${nCur} now, ${nPrior} before; need ${MIN_SAMPLE}+ in both)` };
  if (cur === prior) return { text: "no change", note: null };
  const pct = prior ? Math.round(((cur - prior) / prior) * 100) : null;
  return { text: `${cur > prior ? "up" : "down"}${pct === null ? "" : ` ${Math.abs(pct)}%`} from ${prior}`, note: null };
}

export function buildUnifiedReport(i: ReportInput): UnifiedReport {
  const c = i.current, p = i.prior;
  const cur = c.currency;
  const numbers: ReportNumber[] = [];
  const cmp = (cv: number, pv: number | null, nc: number, np: number) => compare(cv, pv, nc, np);

  const inq = cmp(c.newInquiries, p ? p.newInquiries : null, c.newInquiries, p?.newInquiries ?? 0);
  numbers.push({ key: "inquiries", label: "New inquiries", value: String(c.newInquiries), evidence: "pipeline", n: c.newInquiries, prior: p ? String(p.newInquiries) : null, change: inq.text, note: inq.note });

  const v = c.verified;
  numbers.push({ key: "verified_jobs", label: "Paid jobs linked to an inquiry by reference", value: String(v.byReference), evidence: "reference_verified", n: v.byReference, prior: p ? String(p.verified.byReference) : null, change: null, note: v.byReference ? `${v.ozzyLinked} where Ozzy replied first` : "None yet" });
  numbers.push({ key: "verified_revenue", label: "Revenue collected on those jobs (cash in, not profit)", value: money(v.byReferenceCashMinor, cur), evidence: "reference_verified", n: v.byReference, prior: p ? money(p.verified.byReferenceCashMinor, p.currency) : null, change: null, note: v.refundedMinor ? `${money(v.refundedMinor, cur)} refunded` : null });
  if (v.associationOnly) numbers.push({ key: "association", label: "Same-customer payments (no reference)", value: String(v.associationOnly), evidence: "association", n: v.associationOnly, prior: p ? String(p.verified.associationOnly) : null, change: null, note: "Timing only; not counted as Ozzy's" });
  const o = c.ownerEntered;
  if (o.won || o.lost) numbers.push({ key: "owner_reported", label: "Jobs you marked won", value: `${o.won} won${o.valueMinor ? ` (${money(o.valueMinor, cur)} revenue)` : ""}, ${o.lost} lost`, evidence: "owner_reported", n: o.won + o.lost, prior: p ? `${p.ownerEntered.won} won, ${p.ownerEntered.lost} lost` : null, change: null, note: c.ownerBankRecord.won ? `${c.ownerBankRecord.won} backed by a bank record, still not verified` : null });

  const pc = i.platform.current, pp = i.platform.prior;
  if (pc && (pc.spendMinor || pc.leads)) {
    const cpl = pc.leads >= MIN_SAMPLE && pc.spendMinor ? money(Math.round(pc.spendMinor / pc.leads), pc.currency) : null;
    const lc = cmp(pc.leads, pp ? pp.leads : null, pc.leads, pp?.leads ?? 0);
    numbers.push({ key: "ad_spend", label: "Ad spend", value: money(pc.spendMinor, pc.currency), evidence: "platform_attributed", n: pc.days, prior: pp ? money(pp.spendMinor, pp.currency) : null, change: null, note: null });
    numbers.push({ key: "ad_leads", label: "Leads Meta reports", value: String(pc.leads), evidence: "platform_attributed", n: pc.leads, prior: pp ? String(pp.leads) : null, change: lc.text, note: [lc.note, cpl ? `about ${cpl} per lead` : pc.leads ? `cost per lead needs ${MIN_SAMPLE}+ leads` : null].filter(Boolean).join("; ") || null });
  }
  if (c.pipeline.length) numbers.push({ key: "pipeline", label: "Open inquiries", value: c.pipeline.map((s) => `${s.count} ${s.stage.replace(/_/g, " ")}`).join(", "), evidence: "pipeline", n: c.pipeline.reduce((s, x) => s + x.count, 0), prior: null, change: null, note: null });

  const platformLeads = pc?.leads ?? 0;
  const anyResult = v.outcomes > 0 || o.won > 0;
  const verdict: ReportVerdict = anyResult ? "results" : c.newInquiries + platformLeads < MIN_SAMPLE ? "not_enough_data" : "zero_results";
  const period = { from: c.from, to: c.to, days: i.days };
  const priorPeriod = p ? { from: p.from, to: p.to } : null;
  const span = i.kind === "renewal" ? "this subscription period" : "this week";

  const headline = verdict === "results"
    ? `${i.businessName}: ${v.byReference ? `${plural(v.byReference, "paid job")} verified, ${money(v.byReferenceCashMinor, cur)} revenue collected` : `${plural(o.won, "job")} you marked won`} ${span}`
    : verdict === "zero_results" ? `${i.businessName}: no verified results ${span}, here's what Ozzy did and what's in the way`
    : `${i.businessName}: not enough data yet to say what's working ${span}`;

  const w = i.work.current;
  const did: string[] = [];
  if (w.replied) did.push(`Replied to ${plural(w.replied, "inquiry", "inquiries")}${w.medianFirstResponseMin !== null ? `, median first reply ${w.medianFirstResponseMin < 60 ? `${Math.round(w.medianFirstResponseMin)} minutes` : `${Math.round(w.medianFirstResponseMin / 60)} hours`}` : ""}.`);
  if (w.followUps) did.push(`Sent ${plural(w.followUps, "follow-up")} to people who hadn't answered (one each, never more).`);
  if (w.handedOff) did.push(`Handed ${plural(w.handedOff, "inquiry", "inquiries")} to you (price, urgent or unclear).`);
  if (w.publishes) did.push(`Published ${plural(w.publishes, "ad")}.`);
  if (w.merged) did.push(`Recognised ${plural(w.merged, "repeat contact")} as the same person so nobody got two replies.`);
  if (c.handled.practice) did.push(`${plural(c.handled.practice, "practice reply", "practice replies")} drafted but not sent (practice mode).`);
  if (!did.length) did.push(i.heartbeat?.status === "idle_by_design" ? "Nothing needed doing: no inquiries to reply to." : "Ozzy took no customer-facing action this period.");

  const why: string[] = [];
  if (w.replied) why.push("Replying within minutes is the biggest lever on whether an inquiry becomes a job, so every new inquiry gets a reply asking the one or two questions that move it forward.");
  if (w.followUps) why.push("People forget; one short follow-up after two days recovers some of them. Ozzy stops at one, and stops entirely if they reply, book, pay or opt out.");
  if (pc && (pc.spendMinor || pc.leads)) why.push("Ad numbers come from Meta and are shown as Meta reports them.");

  const learned: string[] = [];
  const total = Object.values(i.bySource).reduce((s, x) => s + x, 0);
  const top = Object.entries(i.bySource).sort((a, b) => b[1] - a[1])[0];
  if (total >= MIN_SAMPLE && top) learned.push(`${top[1]} of ${total} inquiries came through ${sourceLabel(top[0])}.`);
  if (verdict === "not_enough_data") learned.push(`Not enough data yet: ${c.newInquiries + platformLeads} inquiries or leads, and it takes about ${MIN_SAMPLE} per period before a comparison means anything. Ozzy won't guess.`);
  else if (verdict === "zero_results") learned.push(`${c.newInquiries} inquiries came in but no paid job has been verified. That can mean jobs closed outside a connected payment source, or they haven't closed yet. Ozzy can't tell which.`);
  if (c.verified.otherPayments) learned.push(`${plural(c.verified.otherPayments, "payment")} arrived that couldn't be tied to an inquiry (${money(c.verified.otherCashMinor, cur)}), so they aren't counted.`);

  const next: string[] = [c.next];
  if (i.heartbeat?.fix) next.push(`${i.heartbeat.fix.label}.`);
  const blockers = [...c.blocked];
  if (i.heartbeat?.status === "blocked" && i.heartbeat.reason !== "stalled") blockers.unshift(i.heartbeat.detail);

  const notes = [
    "Revenue means money collected, not profit; costs of doing the work aren't known to Ozzy.",
    "Practice and test inquiries, and repeat contacts merged into one person, are not counted.",
  ];
  return { kind: i.kind, headline, verdict, period, priorPeriod, numbers, did, why, learned, next: [...new Set(next)], blockers: [...new Set(blockers)], heartbeat: i.heartbeat ? { status: i.heartbeat.status, detail: i.heartbeat.detail } : null, notes };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function renderUnifiedReport(r: UnifiedReport, o: { url: string; footer: string }): { subject: string; text: string; html: string } {
  const numLine = (n: ReportNumber) => `${n.label}: ${n.value}${n.change ? ` (${n.change})` : n.prior !== null ? ` (before: ${n.prior})` : ""} [${EVIDENCE_LABEL[n.evidence]}; n=${n.n}]${n.note ? ` ${n.note}.` : ""}`;
  const section = (title: string, lines: string[]) => (lines.length ? [title, ...lines.map((l) => `- ${l}`), ""] : []);
  const text = [r.headline, "", ...(r.numbers.length ? ["Numbers", ...r.numbers.map(numLine), ""] : []), ...section("What Ozzy did", r.did), ...section("Why", r.why), ...section("What we learned", r.learned), ...section("Next", r.next), ...section("Needs fixing", r.blockers), ...r.notes, "", `Details: ${o.url}`, o.footer].join("\n");
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1530;max-width:600px"><h2 style="font-size:18px;margin:0 0 12px">${esc(r.headline)}</h2>${r.numbers.length ? `<table style="border-collapse:collapse;width:100%;font-size:14px">${r.numbers.map((n) => `<tr><td style="padding:6px 8px 6px 0;border-bottom:1px solid #eee;vertical-align:top">${esc(n.label)}<div style="font-size:12px;color:#777">${esc(EVIDENCE_LABEL[n.evidence])} · n=${n.n}${n.note ? ` · ${esc(n.note)}` : ""}</div></td><td style="padding:6px 0;border-bottom:1px solid #eee;text-align:right;vertical-align:top"><b>${esc(n.value)}</b><div style="font-size:12px;color:#777">${esc(n.change ?? (n.prior !== null ? `before: ${n.prior}` : ""))}</div></td></tr>`).join("")}</table>` : ""}${([["What Ozzy did", r.did], ["Why", r.why], ["What we learned", r.learned], ["Next", r.next], ["Needs fixing", r.blockers]] as Array<[string, string[]]>).filter(([, l]) => l.length).map(([t, l]) => `<h3 style="font-size:15px;margin:16px 0 4px">${t}</h3><ul style="margin:0;padding-left:20px">${l.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`).join("")}<p style="font-size:12px;color:#777;margin-top:16px">${r.notes.map(esc).join(" ")}</p><p><a href="${esc(o.url)}">Open Ozzy's desk</a></p><p style="font-size:12px;color:#777">${esc(o.footer)}</p></div>`;
  const subject = (r.verdict === "results" ? r.headline : r.kind === "renewal" ? `${r.headline.split(":")[0]}: your subscription period with Ozzy` : `${r.headline.split(":")[0]}: your week with Ozzy`).slice(0, 160);
  return { subject, text, html };
}
