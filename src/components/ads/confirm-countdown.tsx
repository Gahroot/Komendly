"use client";

/**
 * One calm line under the confirm button: "Starting in 24s. Pause". Pausing is one way on purpose: once the owner
 * has taken control, only the button starts the ads. The server still waits only while the page keeps asking it to.
 */
export function ConfirmCountdown({ seconds, paused, onPause }: { seconds: number | null; paused: boolean; onPause: () => void }) {
  if (seconds === null && !paused) return null;
  return (
    <p className="text-center text-xs text-muted-foreground" aria-live="polite" data-testid="confirm-countdown">
      {paused ? (
        "Paused. Tap the button when you're ready."
      ) : (
        <>
          Starting in {seconds}s.{" "}
          <button type="button" onClick={onPause} className="rounded-sm font-medium text-foreground underline underline-offset-2 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2">
            Pause
          </button>
        </>
      )}
    </p>
  );
}
