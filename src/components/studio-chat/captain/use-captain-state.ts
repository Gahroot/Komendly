"use client";
// GET /api/studio/captain/state for the bar, the "What Ozzy knows" drawer and the away strip.
// 404 or enabled:false = Captain is off for this workspace: render nothing, keep the video Studio exactly as it was.
import { useCallback, useEffect, useState } from "react";
import type { CaptainStateView } from "@/lib/captain/contracts";
import { api } from "../api";
import { forgetErrorMessage, readErrorMessage } from "./format";

const CHANGED = "captain:changed";
/** A decision or a Forget elsewhere on the page: every state reader re-reads. */
export function notifyCaptainChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED));
}

export type CaptainStateResult =
  | { status: "loading" }
  | { status: "off" }
  | { status: "error"; message: string }
  | { status: "ready"; state: CaptainStateView; stale?: string };

export function useCaptainState(enabled: boolean, refreshKey?: unknown) {
  const [result, setResult] = useState<CaptainStateResult>(enabled ? { status: "loading" } : { status: "off" });
  const load = useCallback(async () => {
    const r = await api<CaptainStateView>("/api/studio/captain/state");
    if (r.ok) return setResult(r.data.enabled ? { status: "ready", state: r.data } : { status: "off" });
    if (r.status === 404) return setResult({ status: "off" });
    const message = readErrorMessage(r, "Ozzy's notes");
    // A failed refresh keeps what we already show, with a quiet note.
    setResult((prev) => (prev.status === "ready" ? { ...prev, stale: message } : { status: "error", message }));
  }, []);
  useEffect(() => {
    if (!enabled) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read on mount and whenever a turn ends
    void load();
  }, [enabled, load, refreshKey]);
  useEffect(() => {
    if (!enabled) return;
    const h = () => void load();
    window.addEventListener(CHANGED, h);
    return () => window.removeEventListener(CHANGED, h);
  }, [enabled, load]);

  /** null = forgotten (server confirmed); else the message to show by that fact. */
  const forget = useCallback(async (key: string): Promise<string | null> => {
    const r = await api<unknown>("/api/studio/captain/memory", { body: { forget: key } });
    if (!r.ok && r.status !== 404) return forgetErrorMessage(r);
    setResult((prev) => (prev.status === "ready" ? { ...prev, state: { ...prev.state, memory: prev.state.memory.filter((f) => f.key !== key) } } : prev));
    void load();
    return null;
  }, [load]);

  return { result, reload: load, forget };
}
