"use client";

import { createContext, useCallback, useContext, useEffect, useMemo } from "react";
import { downloadNeedsVerifiedEmail } from "@/lib/ads/download-gate";

interface GateState {
  locked: boolean;
  open: () => void;
}

const GateContext = createContext<GateState>({ locked: false, open: () => undefined });

/** Download buttons on a run consult this. Email confirmation does not block downloads, so `locked` is false today. */
export function useDownloadGate(): GateState {
  return useContext(GateContext);
}

const POLL_MS = 10_000;

/**
 * Keeps one call site for a download gate. `downloadNeedsVerifiedEmail` is false for everyone (unconfirmed owners still
 * get their ads), so nothing here asks for an email or shows a dialog. If a gate is ever switched on, it must bring its own copy.
 */
export function DownloadGateProvider({ isTrial, isPaid, emailVerified, recheck, children }: { isTrial: boolean; isPaid: boolean | undefined; emailVerified: boolean | undefined; recheck: () => void; children: React.ReactNode }) {
  const locked = isPaid !== undefined && emailVerified !== undefined && downloadNeedsVerifiedEmail({ isTrial, isPaid, emailVerified });
  useEffect(() => {
    if (!locked) return;
    const onFocus = () => recheck();
    window.addEventListener("focus", onFocus);
    const t = window.setInterval(recheck, POLL_MS);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearInterval(t);
    };
  }, [locked, recheck]);
  const open = useCallback(() => undefined, []);
  const value = useMemo(() => ({ locked, open }), [locked, open]);
  return <GateContext.Provider value={value}>{children}</GateContext.Provider>;
}
