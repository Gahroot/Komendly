// The one constraint-ranking core shared by Komendly's own revenue loop (constraints.ts) and every subscriber's store
// (follow-up/live.ts merchantConstraint): shrink small samples toward a benchmark, score "how many times better the
// funnel would be at benchmark", weight weak evidence down, rank. Pure TS, no imports (engine COPYs it; the browser loads it).
export type RankConfidence = "insufficient" | "estimated" | "measured";
export const PRIOR_N = 10;

/** Shrunk rate and severity (>= 1): how many times better this step would be if it hit its benchmark. */
export function severityOf(successes: number, n: number, benchmark: number): { shrunk: number; severity: number } {
  const shrunk = (successes + PRIOR_N * benchmark) / (n + PRIOR_N);
  return { shrunk, severity: Math.round(Math.max(1, benchmark / Math.max(shrunk, 0.001)) * 100) / 100 };
}
export const confidenceOf = (n: number): RankConfidence => (n < 5 ? "insufficient" : n < 30 ? "estimated" : "measured");

/** Weak evidence must not outrank solid evidence: insufficient data sorts after anything with data at equal severity. */
export function rankByEvidence<T extends { severity: number; confidence: string }>(items: readonly T[]): Array<T & { rank: number }> {
  const weight = (c: T) => c.severity * (c.confidence === "insufficient" ? 0.5 : c.confidence === "estimated" ? 0.9 : 1);
  return [...items].sort((a, b) => weight(b) - weight(a)).map((c, i) => ({ ...c, rank: i + 1 }));
}
