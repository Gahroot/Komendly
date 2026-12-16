"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Facebook, Loader2, ShieldAlert } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";

type Phase = "idle" | "waiting" | "failed";

const POPUP = "width=600,height=760";

/**
 * Reconnect Facebook, in one small panel. Idle: one button and what it lets Ozzy do, in plain words. Waiting: the two logos and one line
 * while the Facebook window is open. Failed: what went wrong and Try again. On success the opener hears "komendly:meta" and calls onConnected.
 */
export function ConnectFacebook({ onConnected, label = "Reconnect Facebook", compact = false }: { onConnected: () => void; label?: string; compact?: boolean }) {
  const pathname = usePathname();
  const [phase, setPhase] = useState<Phase>("idle");
  const [why, setWhy] = useState<string | null>(null);
  const win = useRef<Window | null>(null);
  const done = useRef(false);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { type?: string; ok?: boolean } | null;
      if (e.origin !== window.location.origin || d?.type !== "komendly:meta") return;
      done.current = true;
      if (d.ok) { setPhase("idle"); setWhy(null); onConnected(); }
      else { setPhase("failed"); setWhy("Facebook didn't finish signing you in."); }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [onConnected]);

  // If the window is closed without a message, say so instead of waiting forever.
  useEffect(() => {
    if (phase !== "waiting") return;
    const t = setInterval(() => {
      if (win.current?.closed && !done.current) { clearInterval(t); setPhase("failed"); setWhy("The Facebook window closed before it finished."); }
    }, 800);
    return () => clearInterval(t);
  }, [phase]);

  const start = () => {
    done.current = false; setWhy(null);
    const target = pathname?.startsWith("/ads/running") ? pathname : "/ads/running";
    const next = encodeURIComponent(target);
    const w = window.open(`/api/ads/meta/connect?next=${next}`, "komendly-meta", POPUP);
    if (!w || w.closed) { window.location.assign(`/api/ads/meta/connect?next=${next}&flow=redirect`); return; }
    win.current = w;
    setPhase("waiting");
  };

  if (phase === "waiting") {
    return (
      <div role="status" className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-card/60 p-5 text-center">
        <div aria-hidden className="flex items-center gap-3">
          <span className="flex size-12 items-center justify-center rounded-2xl border border-border bg-background"><BrandMark className="size-7" /></span>
          <Loader2 className="size-5 animate-spin text-muted-foreground motion-reduce:animate-none" />
          <span className="flex size-12 items-center justify-center rounded-2xl bg-[#1877f2] text-white"><Facebook className="size-6" /></span>
        </div>
        <p className="text-[15px] font-medium">Connecting Facebook…</p>
        <p className="max-w-xs text-sm text-muted-foreground">Finish in the window that just opened. When it closes, you&apos;re back here.</p>
        <Button variant="ghost" onClick={() => { win.current?.close(); setPhase("idle"); }} className="min-h-11">Cancel</Button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {phase === "failed" && (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm"><ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" /> {why} Your ads are not affected.</p>
      )}
      <Button onClick={start} className="min-h-11">{phase === "failed" ? "Try again" : label}</Button>
      {!compact && <p className="text-xs text-muted-foreground">Reconnecting lets Ozzy show your ads, pause them when you say so, and read how they do. You sign in on Facebook&apos;s own page: we never see your password.</p>}
    </div>
  );
}
