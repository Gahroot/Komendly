"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Undo2, X } from "lucide-react";
import { cn } from "@/lib/utils";

/** The undo window after Pause / Turn on / OK, in seconds. */
export const UNDO_SECONDS = 8;

export interface ToastOffer {
  message: string;
  /** Present = show an Undo button for UNDO_SECONDS. It runs the reverse action. */
  undo?: () => Promise<{ ok: true; text?: string } | { ok: false; error: string }>;
  seconds?: number;
}

interface Live { id: number; message: string; undo?: ToastOffer["undo"]; seconds: number; kind: "info" | "error"; busy: boolean }

/** A toast that stays for about 8 seconds, with an Undo link when the action can be reversed. Hover or keyboard focus holds it open. */
export function useToastState() {
  const [toast, setToast] = useState<Live | null>(null);
  const idRef = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const left = useRef(0);
  const startedAt = useRef(0);

  const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  const arm = useCallback((id: number, ms: number) => {
    clear();
    left.current = ms;
    startedAt.current = Date.now();
    timer.current = setTimeout(() => setToast((t) => (t && t.id === id ? null : t)), ms);
  }, []);

  const show = useCallback((o: ToastOffer, kind: "info" | "error" = "info") => {
    const id = ++idRef.current;
    const seconds = o.seconds ?? (o.undo ? UNDO_SECONDS : 6);
    setToast({ id, message: o.message, undo: o.undo, seconds, kind, busy: false });
    arm(id, seconds * 1000);
  }, [arm]);

  const hold = useCallback(() => { if (!timer.current) return; clear(); left.current = Math.max(1500, left.current - (Date.now() - startedAt.current)); }, []);
  const release = useCallback(() => { setToast((t) => { if (t && !t.busy) arm(t.id, left.current || 3000); return t; }); }, [arm]);
  const dismiss = useCallback(() => { clear(); setToast(null); }, []);

  const runUndo = useCallback(async () => {
    const t = toast;
    if (!t?.undo) return;
    clear();
    setToast({ ...t, busy: true });
    const r = await t.undo();
    const id = ++idRef.current;
    const text = r.ok ? (r.text ?? "Undone.") : r.error;
    setToast({ id, message: text, seconds: 6, kind: r.ok ? "info" : "error", busy: false });
    arm(id, 6000);
  }, [toast, arm]);

  useEffect(() => clear, []);
  return { toast, show, dismiss, hold, release, runUndo };
}

export function ToastView({ state }: { state: ReturnType<typeof useToastState> }) {
  const { toast, dismiss, hold, release, runUndo } = state;
  if (!toast) return null;
  const isError = toast.kind === "error";
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div
        key={toast.id}
        role={isError ? "alert" : "status"}
        onMouseEnter={hold} onMouseLeave={release} onFocus={hold} onBlur={release}
        className={cn("pointer-events-auto relative w-full max-w-md overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-xl", isError ? "border-destructive/50" : "border-border")}
      >
        <div className="flex items-center gap-3 py-2 pl-4 pr-2">
          <p className="min-w-0 flex-1 text-[15px] leading-snug">{toast.message}</p>
          {toast.undo && (
            <button type="button" onClick={() => void runUndo()} disabled={toast.busy}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[15px] font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60">
              {toast.busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Undo2 aria-hidden className="size-4" />} Undo
            </button>
          )}
          <button type="button" onClick={dismiss} aria-label="Dismiss" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <X aria-hidden className="size-4" />
          </button>
        </div>
        {toast.undo && !toast.busy && (
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-border">
            <span className="block h-full origin-left bg-primary motion-reduce:hidden" style={{ animation: `kmd-toast-shrink ${toast.seconds}s linear forwards` }} />
          </span>
        )}
        <style>{`@keyframes kmd-toast-shrink{from{transform:scaleX(1)}to{transform:scaleX(0)}}`}</style>
      </div>
    </div>
  );
}
