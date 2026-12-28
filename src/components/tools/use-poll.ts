"use client";

import { useCallback, useEffect, useRef } from "react";

/** Shared abortable polling helper for free tools: aborts in-flight fetches and clears timers on cancel/unmount. */
export function useAbortablePoll() {
  const acRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    acRef.current?.abort();
    acRef.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  const start = useCallback(() => {
    cancel();
    const ac = new AbortController();
    acRef.current = ac;
    return ac.signal;
  }, [cancel]);

  const sleep = useCallback((ms: number, signal: AbortSignal) => {
    return new Promise<boolean>((resolve) => {
      if (signal.aborted) {
        resolve(false);
        return;
      }
      const onAbort = () => {
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        resolve(false);
      };
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        signal.removeEventListener("abort", onAbort);
        resolve(!signal.aborted);
      }, ms);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }, []);

  return { start, cancel, sleep };
}
