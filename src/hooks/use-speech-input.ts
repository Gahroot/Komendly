"use client";
// React wrapper over src/lib/speech-input.ts: free, in-browser voice typing (Web Speech API). Hidden when unsupported.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getSpeechCtor, speechLang, SpeechController, type SpeechState } from "@/lib/speech-input";

export interface UseSpeechInput {
  /** false on the server, before mount, and in browsers without the API (e.g. Firefox): hide the mic button. */
  supported: boolean;
  listening: boolean;
  /** Plain-words message when the last try failed; null otherwise. */
  error: string | null;
  /** Tap to start (words are added after `base`), tap again to stop. */
  toggle: (base: string) => void;
  stop: () => void;
  clearError: () => void;
}

const subscribeNever = () => () => undefined;

/** `onText` gets the whole text the box should show: interim words as they come, then the final words in their place. */
export function useSpeechInput(onText: (text: string, info: { final: boolean }) => void): UseSpeechInput {
  // false while server rendering and hydrating, then true where the browser has the API (no flash of a mic that can't work).
  const supported = useSyncExternalStore(subscribeNever, () => getSpeechCtor() !== null, () => false);
  const [state, setState] = useState<SpeechState>({ status: "idle", error: null });
  const ctrl = useRef<SpeechController | null>(null);
  const onTextRef = useRef(onText);
  useEffect(() => { onTextRef.current = onText; });

  useEffect(() => {
    const ctor = getSpeechCtor();
    if (!ctor) return;
    const c = new SpeechController({ ctor, lang: speechLang(), onText: (t, info) => onTextRef.current(t, info), onState: setState });
    ctrl.current = c;
    return () => {
      ctrl.current = null;
      c.dispose();
    };
  }, []);

  const toggle = useCallback((base: string) => {
    const c = ctrl.current;
    if (!c) return;
    if (c.listening) c.stop();
    else c.start(base);
  }, []);
  const stop = useCallback(() => ctrl.current?.stop(), []);
  const clearError = useCallback(() => setState((s) => (s.error ? { ...s, error: null } : s)), []);

  return { supported, listening: state.status === "listening", error: state.error, toggle, stop, clearError };
}
