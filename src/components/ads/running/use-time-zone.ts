"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const clientZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** The reader's time zone. The server and the first client render agree on "UTC"; the real zone arrives right after hydration. */
export function useTimeZone(): string {
  return useSyncExternalStore(subscribe, clientZone, () => "UTC");
}
