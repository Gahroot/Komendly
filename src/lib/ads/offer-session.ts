"use client";
import { useEffect, useRef } from "react";
// Browser-side offer bookkeeping: download signal + per-session/per-run show caps (storage failures = treat as fresh).

export const AD_DOWNLOADED_EVENT = "kmd:ad-downloaded";

export function notifyAdDownloaded(runId: string | undefined): void {
  try {
    window.dispatchEvent(new CustomEvent(AD_DOWNLOADED_EVENT, { detail: { runId } }));
  } catch {
    // never block a download
  }
}

function read(store: "session" | "local", key: string): string | null {
  try {
    return (store === "session" ? window.sessionStorage : window.localStorage).getItem(key);
  } catch {
    return null;
  }
}

function write(store: "session" | "local", key: string, value: string): void {
  try {
    (store === "session" ? window.sessionStorage : window.localStorage).setItem(key, value);
  } catch {
    // storage blocked
  }
}

/** True the first time `key` is seen in this tab session (used to send each placement's "shown" event once). */
export function firstInSession(key: string): boolean {
  const k = `kmd_offer:${key}`;
  if (read("session", k)) return false;
  write("session", k, "1");
  return true;
}

// The download modal shows once per run per offer state (offer-value modalOfferState). A purchase changes the state
// (e.g. the $9 unlock: "unlock" -> "launch"), so downloading the newly unlocked ads may show the next offer once.
export function modalShownForRun(runId: string, state = "default"): boolean {
  return Boolean(read("local", `kmd_offer_modal:${runId}:${state}`));
}

export function modalShowsThisSession(state = "default"): number {
  return Number(read("session", `kmd_offer_modal_count:${state}`) ?? 0) || 0;
}

export function recordModalShown(runId: string, state = "default"): void {
  write("local", `kmd_offer_modal:${runId}:${state}`, "1");
  write("session", `kmd_offer_modal_count:${state}`, String(modalShowsThisSession(state) + 1));
}

/** The "Saved. Next: post them" card on the pack page: "open" after the first download, "closed" once dismissed. Remembered per run in this browser. */
export type PostNextState = "open" | "closed" | null;
export function postNextState(runId: string): PostNextState {
  const v = read("local", `kmd_post_next:${runId}`);
  return v === "open" || v === "closed" ? v : null;
}
export function setPostNextState(runId: string, state: "open" | "closed"): void {
  write("local", `kmd_post_next:${runId}`, state);
}

export function dismissedInSession(key: string): boolean {
  return Boolean(read("session", `kmd_offer_dismissed:${key}`));
}

export function dismissInSession(key: string): void {
  write("session", `kmd_offer_dismissed:${key}`, "1");
}

const noopSubscribe = () => () => undefined;
export { noopSubscribe };

/**
 * Calls `onVisible` once, the first time `el` is at least `threshold` on screen. No IntersectionObserver (old browsers,
 * tests) = call it now. Returns a cleanup.
 */
export function observeFirstVisible(el: Element | null, onVisible: () => void, threshold = 0.4): () => void {
  if (!el) return () => undefined;
  if (typeof IntersectionObserver === "undefined") {
    onVisible();
    return () => undefined;
  }
  let fired = false;
  const io = new IntersectionObserver((entries) => {
    if (fired || !entries.some((e) => e.isIntersecting)) return;
    fired = true;
    io.disconnect();
    onVisible();
  }, { threshold });
  io.observe(el);
  return () => io.disconnect();
}

/** Ref for an offer card: `onShown` runs when the card is really on screen (not on mount). */
export function useShownWhenVisible<T extends Element>(enabled: boolean, onShown: () => void) {
  const ref = useRef<T>(null);
  const cb = useRef(onShown);
  useEffect(() => {
    cb.current = onShown;
  });
  useEffect(() => {
    if (!enabled) return;
    return observeFirstVisible(ref.current, () => cb.current());
  }, [enabled]);
  return ref;
}
