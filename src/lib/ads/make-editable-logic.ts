// Pure parts of the "Make this ad editable" card (client-safe: no React, no fetch). The card only wires these to the network.
import { CONVERT_ERROR_TEXT, type ConvertJobStatusView } from "./convert-contract";

/** The card asks the server how the job is doing this often, up to POLL_MAX_MS, then says it is still working. */
export const POLL_INTERVAL_MS = 2000;
export const POLL_MAX_MS = 3 * 60 * 1000;

/** After POLL_MAX_MS the card has said "still working"; it keeps checking, more gently, so a customer who stays still gets the result. */
export const SLOW_POLL_MS = 10_000;
/** Past this the card stops checking (the work carries on; reopening the ad shows the result). */
export const POLL_GIVE_UP_MS = 15 * 60 * 1000;

/** Wait before the next check, or null to stop checking. */
export function pollDelay(elapsedMs: number): number | null {
  if (elapsedMs >= POLL_GIVE_UP_MS) return null;
  return elapsedMs >= POLL_MAX_MS ? SLOW_POLL_MS : POLL_INTERVAL_MS;
}

export const CARD_COPY = {
  title: "Make this ad editable",
  blurb: "Ozzy will clean the words off this picture and put them back as text you can change. Takes about a minute. You can undo it.",
  button: "Make it editable",
  working: "Ozzy is working on it...",
  slow: "Still working. You can close this and come back.",
  done: "Done. This ad is editable now.",
  generic: "Something went wrong. Please try again.",
  notAvailable: "This isn't available yet.",
  retry: "Try again",
} as const;

export type CardPhase = "checking" | "hidden" | "idle" | "starting" | "working" | "done" | "failed";

/** What the card says while it works: after POLL_MAX_MS it stops promising a finish and says it is still going. */
export function progressText(elapsedMs: number): string {
  return elapsedMs >= POLL_MAX_MS ? CARD_COPY.slow : CARD_COPY.working;
}

export type PollStep = { next: "done" } | { next: "failed"; message: string } | { next: "wait"; text: string };

/** One poll answer -> what the card does next (never gives up on its own: a slow job keeps being polled). */
export function pollStep(view: ConvertJobStatusView | null, elapsedMs: number): PollStep {
  if (view?.state === "done") return { next: "done" };
  if (view?.state === "failed") return { next: "failed", message: view.error ?? (view.result && !view.result.ok ? view.result.message : CONVERT_ERROR_TEXT.erase_failed) };
  return { next: "wait", text: progressText(elapsedMs) };
}

/** A refused tap -> plain words (the server's own sentence when it sent one; 404 means the feature is not switched on). */
export function startError(status: number, body: { error?: unknown; code?: unknown } | null): { message: string; hide: boolean } {
  if (status === 404 && body?.code === "not_available") return { message: CARD_COPY.notAvailable, hide: true };
  const sentence = typeof body?.error === "string" && body.error.trim() ? body.error.trim() : null;
  if (status === 402 || status === 409 || status === 429) return { message: sentence ?? CARD_COPY.generic, hide: false };
  return { message: CARD_COPY.generic, hide: false };
}

/** A running conversion found at tap time (409 busy carries its jobId): follow it instead of failing. */
export function runningJobId(status: number, body: { code?: unknown; jobId?: unknown } | null): string | null {
  return status === 409 && body?.code === "busy" && typeof body.jobId === "string" && body.jobId ? body.jobId : null;
}

/** The big button: off while a tap is in flight, while working, and when the parent says so (e.g. another edit is running). */
export function buttonDisabled(phase: CardPhase, disabled: boolean | undefined): boolean {
  return Boolean(disabled) || phase === "starting" || phase === "working" || phase === "done";
}
