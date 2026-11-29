// Partial packs: how many promised ads were left out once a run ended, and the line that says so. Pure.

/** Promised ads that are neither ready nor still being made. */
export function packShortfall(p: { total: number; ready: number; inProgress: number }): number {
  return Math.max(0, p.total - p.ready - p.inProgress);
}

export function leftOutLine(n: number): string {
  return n === 1 ? "1 ad didn't pass our quality check, so we left it out." : `${n} ads didn't pass our quality check, so we left them out.`;
}
