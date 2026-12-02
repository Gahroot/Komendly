// Partial packs: how many promised ads were left out once a run ended, and the line that says so. Pure.

/** Promised ads that are neither ready nor still being made. */
export function packShortfall(p: { total: number; ready: number; inProgress: number }): number {
  return Math.max(0, p.total - p.ready - p.inProgress);
}

export function leftOutLine(n: number): string {
  return n === 1 ? "1 ad didn't pass our quality check, so we left it out." : `${n} ads didn't pass our quality check, so we left them out.`;
}

/** "3 ads didn't come out." No reason is given: some never got planned, some failed the quality check. */
export function shortPackLine(n: number): string {
  return n === 1 ? "1 ad didn't come out." : `${n} ads didn't come out.`;
}

export function makeMoreLabel(n: number): string {
  return n === 1 ? "Make 1 more" : `Make ${n} more`;
}

/** The "what the ads say" levels the pack was made with (from its own ads), so the extra ads match it. Falls back to the usual two. */
export function packLevels<L extends string>(ads: ReadonlyArray<{ awareness: L }>, fallback: readonly L[]): L[] {
  const seen = [...new Set(ads.map((a) => a.awareness))];
  return seen.length > 0 ? seen.slice(0, 5) : [...fallback];
}
