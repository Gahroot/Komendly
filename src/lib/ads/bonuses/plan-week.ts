// Which week of the 4-week Ad Plan it is today. Week 1 starts the day Ozzy made the plan; every 7 days is the next week.
// Pure. After week 4 (or with no date) nothing is marked, so we never point at a week that has not been shown.

export function currentPlanWeek(madeAt: Date | string | null | undefined, now: Date, weeks = 4): number | null {
  if (!madeAt) return null;
  const made = new Date(madeAt).getTime();
  if (!Number.isFinite(made)) return null;
  const week = Math.floor(Math.max(0, now.getTime() - made) / (7 * 86_400_000)) + 1;
  return week <= weeks ? week : null;
}

/** Link to one ad inside its pack: the pack page scrolls to it and highlights it (no editor). */
export function planAdHref(runId: string, adId: string): string {
  return `/ads/runs/${encodeURIComponent(runId)}?ad=${encodeURIComponent(adId)}`;
}
