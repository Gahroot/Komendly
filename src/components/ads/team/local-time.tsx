"use client";

import { useSyncExternalStore } from "react";
import { when } from "./team-bits";

const noop = () => () => {};

/** Server-safe UTC rendering; the browser's own time zone only after hydration (no #418 text mismatch). */
export function whenUtc(iso: string): string {
  return `${new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" })} UTC`;
}

/** A timestamp in the reader's time zone. Hydration renders the server's UTC text first, then switches. */
export function LocalTime({ iso, className }: { iso: string; className?: string }) {
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  return <time dateTime={iso} className={className}>{hydrated ? when(iso) : whenUtc(iso)}</time>;
}
