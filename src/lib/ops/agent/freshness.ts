// Freshness rules for the ops agent (pure): act on the CURRENT state, not on old evidence.
// - An ad's real blocker comes from its status + newest jobs + qcReport, never from an old dead job.
// - A code_fix is stale when the newest attempt of the same job (ad + type) succeeded, or the error signature has
//   stopped occurring (last seen > ERROR_QUIET_MS ago with >= MIN_LATER_SUCCESSES successes of that job type since).
// - An incident whose signal hasn't been seen for INCIDENT_STALE_MS is cleared: resolve, no email.

export const ERROR_QUIET_MS = 2 * 3_600_000;
export const MIN_LATER_SUCCESSES = 3;
export const INCIDENT_STALE_MS = 30 * 60_000;

export interface JobLite { id: string; type: string; adId: string | null; status: string; lastError: string | null; createdAt: Date }
export interface AdNow { id: string; status: string; files: number; qcReport: unknown }

export type BlockerState = "ok" | "qc" | "render" | "pending";
export interface Blocker { state: BlockerState; detail: string }

/** Failing QC checks ("name: detail"). */
export function qcFailures(qcReport: unknown): string[] {
  const checks = (qcReport as { checks?: unknown } | null)?.checks;
  if (!Array.isArray(checks)) return [];
  return checks.filter((c) => c && typeof c === "object" && (c as { pass?: unknown }).pass === false)
    .map((c) => `${String((c as { name?: unknown }).name ?? "?")}: ${String((c as { detail?: unknown }).detail ?? "").slice(0, 200)}`);
}

/** Newest job per type for one ad. */
export function newestByType(jobs: readonly JobLite[]): Map<string, JobLite> {
  const m = new Map<string, JobLite>();
  for (const j of jobs) { const p = m.get(j.type); if (!p || j.createdAt > p.createdAt) m.set(j.type, j); }
  return m;
}

export function adBlocker(ad: AdNow, jobs: readonly JobLite[]): Blocker {
  const mine = jobs.filter((j) => j.adId === ad.id);
  const open = mine.find((j) => j.status === "queued" || j.status === "running");
  if (ad.status === "ready" && ad.files > 0) return { state: "ok", detail: "ready with files" };
  if (open) return { state: "pending", detail: `${open.type} job ${open.id} is ${open.status}` };
  if (ad.status === "failed_qc") return { state: "qc", detail: `failed QC: ${qcFailures(ad.qcReport).join("; ") || "no failing check recorded"}` };
  const newest = [...newestByType(mine).values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (ad.status === "planned" || ad.status === "rendering" || ad.status === "qc") return { state: "pending", detail: `ad is ${ad.status}${newest ? `, newest job ${newest.type} ${newest.status}` : ", no job"}` };
  return { state: "render", detail: `ad is ${ad.status} with ${ad.files} files${newest ? `; newest ${newest.type} job ${newest.id} ${newest.status}${newest.lastError ? `: ${newest.lastError.slice(0, 200)}` : ""}` : ""}` };
}

/** Error signature: numbers, ids and sizes stripped so the same bug matches across jobs. */
export function errorSignature(err: string | null | undefined): string {
  return (err ?? "").toLowerCase().replace(/\b[a-z0-9]{20,}\b/g, "<id>").replace(/\d+(\.\d+)?/g, "#").replace(/\s+/g, " ").trim().slice(0, 160);
}

export interface CodeFixEvidence {
  /** Jobs the fix is about (dead/failed). */
  cited: readonly JobLite[];
  /** All jobs of the same ads (to find the newest attempt per ad + type). */
  sameAds: readonly JobLite[];
  /** For each cited signature: when it last occurred anywhere and how many same-type successes finished since. */
  signatures: ReadonlyMap<string, { lastAt: Date; laterSuccesses: number }>;
  now: Date;
}

/** Null = the fix is still current; otherwise why filing it would be stale. */
export function codeFixStale(e: CodeFixEvidence): string | null {
  if (!e.cited.length) return null;
  const reasons: string[] = [];
  for (const j of e.cited) {
    if (j.adId) {
      const newest = newestByType(e.sameAds.filter((x) => x.adId === j.adId)).get(j.type);
      if (newest && newest.id !== j.id && newest.status === "succeeded") { reasons.push(`newest ${j.type} for ad ${j.adId} succeeded (${newest.id})`); continue; }
    }
    const sig = e.signatures.get(errorSignature(j.lastError));
    if (sig && e.now.getTime() - sig.lastAt.getTime() > ERROR_QUIET_MS && sig.laterSuccesses >= MIN_LATER_SUCCESSES) { reasons.push(`"${errorSignature(j.lastError)}" stopped occurring (last ${sig.lastAt.toISOString()}, ${sig.laterSuccesses} ${j.type} successes since)`); continue; }
    return null; // at least one cited failure is still current
  }
  return reasons.join("; ");
}

export function incidentStale(i: { status: string; lastSeenAt: string | null }, now: Date): boolean {
  if (i.status === "resolved") return true;
  if (!i.lastSeenAt) return false;
  return now.getTime() - new Date(i.lastSeenAt).getTime() > INCIDENT_STALE_MS;
}

/** Ids mentioned in free text (cuid-like job/ad/run ids and engine job ids such as rerender_xxx / ops_xxx). */
export function idsIn(text: string): string[] {
  return [...new Set([...(text ?? "").matchAll(/\b(c[a-z0-9]{24}|(?:rerender|ops|ops_ffp)_[a-z0-9_]{8,})\b/g)].map((m) => m[1]!))];
}

// ---------- customer messages already handled ----------

/** A customer message older than this with no follow-up from them is treated as handled. */
export const HANDLED_AFTER_MS = 10 * 86_400_000;

/**
 * Null = still open. A message is handled when we emailed that person after it (any email_sent / outreach send /
 * auto-reply), when they wrote again later (the newer message is the open one), or when it is older than 10 days.
 */
export function handledEarlier(i: { receivedAt: Date; outboundAt: readonly Date[]; laterInboundAt: readonly Date[]; now: Date }): string | null {
  const t = i.receivedAt.getTime();
  const out = i.outboundAt.filter((d) => d.getTime() > t).sort((a, b) => a.getTime() - b.getTime())[0];
  if (out) return `we emailed them after it (${out.toISOString().slice(0, 10)})`;
  if (i.laterInboundAt.some((d) => d.getTime() > t)) return "they wrote again later (the newer message is the open one)";
  if (i.now.getTime() - t > HANDLED_AFTER_MS) return "older than 10 days with no follow-up from them";
  return null;
}

/** Incident types only a person can fix (domain delistings, billing on our accounts, provider logins). */
const HUMAN_INCIDENT_TYPES = new Set(["deliverability", "billing", "provider", "security", "legal"]);
export const incidentHumanOnly = (type: string): boolean => HUMAN_INCIDENT_TYPES.has(type.toLowerCase());

/** A running job locked longer than this, or a queued job due longer than this, is stuck. */
export const STUCK_JOB_MS = 30 * 60_000;

/** JSON with sorted keys (Postgres jsonb reorders keys: plain JSON.stringify comparisons always differ). */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
