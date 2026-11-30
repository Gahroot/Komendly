// Always-full delivery (pure): a subscriber's finished pack or weekly drop must reach its promised count. Failed ads
// that are not superseded by a replacement are sent back for a fresh render (fresh QC budget) until the count is met,
// at most MAX_REMAKES_PER_AD times each; past that the ad is reported for a person.
export const MAX_REMAKES_PER_AD = 2;
export const FULLNESS_WINDOW_DAYS = 35;
const FINISHED = new Set(["completed", "partial"]);
const FAILED = new Set(["failed", "failed_qc"]);

export interface FullAd { id: string; kind: "static" | "motion"; status: string; locked: boolean; replaced: boolean; pending: boolean; remakes: number }
export interface FullRun { id: string; kind: string; status: string; staticCount: number; motionCount: number; isTrial: boolean }
export interface FullnessPlan {
  runId: string;
  promised: { static: number; motion: number };
  ready: { static: number; motion: number };
  short: { static: number; motion: number };
  /** Failed ads to re-render now (at most the shortfall per kind). */
  remake: { adId: string; kind: "static" | "motion"; attempt: number }[];
  /** Short, but every failed ad already used its remakes: needs a person. */
  exhausted: string[];
  /** Ads already re-rendering (planned/rendering/qc): wait. */
  inFlight: number;
}

export function fullnessPlan(run: FullRun, ads: readonly FullAd[]): FullnessPlan | null {
  if (!FINISHED.has(run.status)) return null;
  const pack = ads.filter((a) => !a.locked && !a.replaced);
  const promised = { static: run.staticCount, motion: run.motionCount };
  const ready = { static: 0, motion: 0 };
  for (const a of pack) if (a.status === "ready") ready[a.kind]++;
  const inFlight = pack.filter((a) => a.pending || (!FAILED.has(a.status) && a.status !== "ready")).length;
  const short = { static: Math.max(0, promised.static - ready.static), motion: Math.max(0, promised.motion - ready.motion) };
  const remake: FullnessPlan["remake"] = [];
  const exhausted: string[] = [];
  for (const kind of ["static", "motion"] as const) {
    // Ads already re-rendering count toward the gap first.
    let gap = short[kind] - pack.filter((a) => a.kind === kind && (a.pending || (!FAILED.has(a.status) && a.status !== "ready"))).length;
    if (gap <= 0) continue;
    const leaves = pack.filter((a) => a.kind === kind && FAILED.has(a.status)).sort((a, b) => a.remakes - b.remakes || a.id.localeCompare(b.id));
    for (const a of leaves) {
      if (gap <= 0) break;
      if (a.remakes >= MAX_REMAKES_PER_AD) { exhausted.push(a.id); continue; }
      remake.push({ adId: a.id, kind, attempt: a.remakes + 1 });
      gap--;
    }
  }
  return { runId: run.id, promised, ready, short, remake, exhausted, inFlight };
}

/** A partial run whose promised count is now met (a remake passed QC) can be shown as completed. */
export function canSettleComplete(run: FullRun, ads: readonly FullAd[]): boolean {
  if (run.status !== "partial") return false;
  const p = fullnessPlan(run, ads);
  return Boolean(p && p.short.static === 0 && p.short.motion === 0 && p.inFlight === 0);
}
