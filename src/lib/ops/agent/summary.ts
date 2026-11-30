// Daily summary to Nolan (~8am ET, once a day): what came in, what the agent did, what ops-coder shipped, and what is
// waiting on him. Pure: the engine gathers rows and sends. Short and plain.

export const SUMMARY_HOUR_ET = 8;
export const SUMMARY_TZ = "America/New_York";

/** ET calendar date + hour for a moment. */
export function etParts(d: Date): { date: string; hour: number } {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: SUMMARY_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
/**
 * DONE section input: only actions recorded today (ET) by the current build, from each task's newest run (a later run
 * supersedes an earlier decision), never blocked ones; refill re-renders counted once per ad.
 */
export interface ActionRow { key: string; at: Date; build: string | null; tool: string; ok: boolean; dry: boolean; blocked: unknown; args: Record<string, unknown>; result: string; runAt: Date | null }
export function doneActions(rows: readonly ActionRow[], o: { build: string | null; now: Date; latestRunAt: ReadonlyMap<string, Date> }): ActionRow[] {
  const today = etParts(o.now).date;
  const seenAd = new Set<string>();
  return rows.filter((r) => {
    if (!r.ok || r.blocked || r.tool === "escalate") return false;
    if (etParts(r.at).date !== today || r.build !== o.build) return false;
    if (r.runAt) { const latest = o.latestRunAt.get(r.key); if (latest && latest.getTime() !== r.runAt.getTime()) return false; }
    if (r.tool === "requeue_ad") { const ad = String(r.args.adId ?? ""); if (seenAd.has(ad)) return false; seenAd.add(ad); }
    return true;
  });
}

/** The summary key due now (null before 8am ET). */
export function summaryDue(now: Date): string | null {
  const { date, hour } = etParts(now);
  return hour >= SUMMARY_HOUR_ET ? `summary:${date}` : null;
}

export interface SummaryInput {
  dry: boolean;
  dateLabel: string;
  cameIn: { kind: string; title: string }[];
  actions: { tool: string; dry: boolean; args: Record<string, unknown>; result: string }[];
  coder: { key: string; status: string; note: string; commit?: string }[];
  waiting: { title: string; reason: string; since: string }[];
  adminUrl: string;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const coderIsDry = (note: string) => /\[DRY RUN/i.test(note);

export function buildSummary(i: SummaryInput): { subject: string; text: string } {
  const lines: string[] = [];
  const kinds = new Map<string, number>();
  for (const c of i.cameIn) kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + 1);
  lines.push(`Ozzy Ops, ${i.dateLabel}${i.dry ? " (DRY RUN: nothing was sent or changed; this is what I would have done)" : ""}`, "");
  lines.push(`CAME IN: ${i.cameIn.length ? [...kinds].map(([k, n]) => `${n} ${k}`).join(", ") : "nothing new"}`);
  for (const c of i.cameIn.slice(0, 6)) lines.push(`- ${c.kind}: ${c.title}`);
  lines.push("");
  const by = (tool: string) => i.actions.filter((a) => a.tool === tool);
  const w = (a: { dry: boolean }) => (a.dry ? "would " : "");
  const done: string[] = [];
  for (const a of by("reply_customer")) done.push(`- ${w(a)}reply to ${String(a.args.to ?? "?")}: "${String(a.args.subject ?? "")}"`);
  for (const a of by("request_refund")) done.push(`- ${w(a)}refund ${String((a.args.request as Record<string, unknown> | undefined)?.amountCents ?? "?")} cents (${String(a.args.basis ?? "")})`);
  for (const a of by("grant_goodwill")) done.push(`- ${w(a)}give ${String(a.args.amount ?? "?")} goodwill credits: ${String(a.args.reason ?? "")}`.slice(0, 200));
  const rq = by("requeue_ad");
  if (rq.length) done.push(`- ${rq.some((a) => a.dry) ? "would re-render" : "re-rendered"} ${plural(rq.length, "ad")} for paying customers (failed QC or render)`);
  for (const a of by("file_code_fix")) done.push(`- ${w(a)}file a code fix: ${String(a.args.title ?? a.args.key ?? "")}`);
  lines.push(`DONE: ${done.length ? "" : "nothing needed doing"}`, ...done.slice(0, 12), "");
  const shipped = i.coder.filter((c) => c.status === "shipped");
  if (i.coder.length) {
    lines.push("CODE FIXES (ops-coder):");
    for (const c of i.coder.slice(0, 8)) lines.push(`- ${c.key}: ${coderIsDry(c.note) ? `dry run, would be ${c.status}` : c.status}${c.commit && !coderIsDry(c.note) ? ` (${c.commit.slice(0, 7)})` : ""}${c.note ? `: ${c.note.replace(/\s+/g, " ").slice(0, 140)}` : ""}`);
    lines.push(`  ${shipped.filter((c) => !coderIsDry(c.note)).length} shipped for real`, "");
  }
  lines.push(`WAITING ON YOU: ${i.waiting.length ? "" : "nothing"}`);
  for (const x of i.waiting.slice(0, 10)) lines.push(`- ${x.title} (since ${x.since}): ${x.reason.replace(/\s+/g, " ").slice(0, 220)}`);
  lines.push("", `Details: ${i.adminUrl}/admin/ads/support`);
  const subject = `Ozzy Ops daily: ${i.waiting.length ? `${plural(i.waiting.length, "thing")} waiting on you` : "nothing waiting on you"}${i.dry ? " (dry run)" : ""}`;
  return { subject, text: lines.join("\n") };
}
