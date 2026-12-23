"use client";

import { useSyncExternalStore } from "react";
import { inAppBrowser } from "@/lib/ads/in-app-browser";
import { SaveActions } from "./in-app-save";

const noop = () => () => undefined;

/** The save page opened inside Facebook or Instagram after all: say how to get out. Nothing in a normal browser. */
export function SavePageInApp() {
  const ua = useSyncExternalStore(noop, () => navigator.userAgent, () => "");
  const os = inAppBrowser(ua);
  if (!os) return null;
  return (
    <div className="mt-6 rounded-2xl border bg-card/60 p-4">
      <p className="mb-3 text-base">You&apos;re still inside another app. Open this page in your own browser to save your ads.</p>
      <SaveActions link={window.location.href} os={os} />
    </div>
  );
}
