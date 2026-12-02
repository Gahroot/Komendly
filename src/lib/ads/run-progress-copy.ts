// Plain words for the "Ozzy is working" screens. Pure. Every value comes from the run itself: no timers, no invented percentages.
import { runStage } from "./run-stage";
import type { RunView } from "./run-types";

export const PROGRESS_STEPS = [
  { key: "reading", label: "Reading your website" },
  { key: "writing", label: "Writing your ads" },
  { key: "drawing", label: "Drawing your ads" },
] as const;
export type ProgressStepKey = (typeof PROGRESS_STEPS)[number]["key"];

/**
 * The only "you can leave" promise we can keep for every pack: it saves itself under My ads. Do not add "we'll email you":
 * the ads-ready email goes only to the free first pack, on a schedule (lifecycle/select.ts), not for every pack.
 */
export const LEAVE_LINE = "You can leave this page and come back; your ads will be here.";

/** After this long on one step, say so instead of showing the same spinner. */
export const SLOW_AFTER_SECONDS = 90;
export const SLOW_LINE = "This is taking a little longer than usual. Ozzy is still working.";

/** Which of the three steps is running now; null once the run is waiting for the owner (review) or has ended. */
export function currentProgressStep(run: Pick<RunView, "status" | "ads" | "extraction"> & Partial<Pick<RunView, "staticCount" | "motionCount">>): ProgressStepKey | null {
  const s = runStage(run);
  if (s.stage === "reading") return "reading";
  if (s.stage === "building") return run.ads.length === 0 ? "writing" : "drawing";
  return null;
}

/** "3 of 10 ready" */
export const readyLine = (ready: number, total: number): string => `${ready} of ${total} ready`;
