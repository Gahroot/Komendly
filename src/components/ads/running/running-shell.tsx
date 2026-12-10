"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { ConnectFacebook } from "./connect-facebook";
import { ToastView, useToastState, type ToastOffer } from "./undo-toast";

export type RunningTab = "running" | "approvals" | "activity" | "leads" | "sales";
export interface ShellCounts { approvals: number; newLeads: number }

interface ShellApi {
  counts: ShellCounts;
  adjustCounts: (d: Partial<ShellCounts>) => void;
  setCounts: (c: ShellCounts) => void;
  reconnect: boolean;
  setReconnect: (v: boolean) => void;
  /** Show a toast; with `undo`, it carries an Undo button for about 8 seconds. */
  toast: (o: ToastOffer, kind?: "info" | "error") => void;
  /** Pages call this to hear "Facebook is connected again" and re-read their data. */
  onReconnected: (fn: () => void) => () => void;
}

const Ctx = createContext<ShellApi | null>(null);

export function useRunningShell(): ShellApi {
  const c = useContext(Ctx);
  if (!c) throw new Error("useRunningShell needs <RunningShell>");
  return c;
}

const TABS: Array<{ id: RunningTab; label: string; href: string }> = [
  { id: "running", label: "Running", href: "/ads/running" },
  { id: "approvals", label: "Needs your OK", href: "/ads/running/approvals" },
  { id: "activity", label: "Activity", href: "/ads/running/activity" },
  { id: "leads", label: "Leads", href: "/ads/running/leads" },
  { id: "sales", label: "Sales", href: "/ads/running/sales" },
];

/** Same frame for every Running ads screen: the tab row with its little counts, the Facebook banner, and the undo toast. */
export function RunningShell({ active, counts: initialCounts, reconnect: initialReconnect, tabs = true, children }: { active: RunningTab; counts: ShellCounts; reconnect: boolean; /** false = no tab row or banner (the "paid plan" screen). */ tabs?: boolean; children: ReactNode }) {
  const [counts, setCounts] = useState(initialCounts);
  const [reconnect, setReconnect] = useState(initialReconnect);
  const toastState = useToastState();
  const listeners = useRef(new Set<() => void>());
  const { show } = toastState;

  const onReconnected = useCallback((fn: () => void) => { listeners.current.add(fn); return () => { listeners.current.delete(fn); }; }, []);
  const connected = useCallback(() => {
    setReconnect(false);
    show({ message: "Facebook is connected again. Ads can run." });
    listeners.current.forEach((fn) => fn());
  }, [show]);
  const adjustCounts = useCallback((d: Partial<ShellCounts>) => setCounts((c) => ({ approvals: Math.max(0, c.approvals + (d.approvals ?? 0)), newLeads: Math.max(0, c.newLeads + (d.newLeads ?? 0)) })), []);

  const api = useMemo<ShellApi>(() => ({ counts, adjustCounts, setCounts, reconnect, setReconnect, toast: show, onReconnected }), [counts, adjustCounts, reconnect, show, onReconnected]);
  const badge = (id: RunningTab) => (id === "approvals" ? counts.approvals : id === "leads" ? counts.newLeads : 0);

  return (
    <Ctx.Provider value={api}>
      {tabs && <div className="mx-auto w-full max-w-3xl px-4 pt-5 sm:px-6 sm:pt-8">
        <nav aria-label="Running ads" className="-mx-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
          <ul className="flex w-max gap-2 sm:w-auto sm:flex-wrap">
            {TABS.map((t) => {
              const n = badge(t.id);
              const on = t.id === active;
              return (
                <li key={t.id}>
                  <Link href={t.href} aria-current={on ? "page" : undefined}
                    className={cn("inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      on ? "border-transparent bg-foreground text-background" : "border-border text-muted-foreground hover:bg-accent hover:text-foreground")}>
                    {t.label}
                    {n > 0 && <span aria-label={`${n} waiting`} className={cn("rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums", on ? "bg-background text-foreground" : t.id === "approvals" ? "bg-amber-400 text-amber-950" : "bg-primary text-primary-foreground")}>{n}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {reconnect && (
          <div role="alert" className="mt-4 space-y-3 rounded-2xl border border-amber-400/50 bg-amber-400/10 p-4">
            <p className="flex items-start gap-2.5 text-[15px]"><ShieldAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-amber-500" />
              <span><strong className="font-semibold">Facebook needs to be reconnected.</strong> Your ads keep running. Until you reconnect, we can&apos;t read your results, pause or turn on ads for you, or stop them at your monthly limit.</span></p>
            <ConnectFacebook onConnected={connected} />
          </div>
        )}
      </div>}
      {children}
      <ToastView state={toastState} />
    </Ctx.Provider>
  );
}

/** Re-read a page's data when Facebook is connected again. */
export function useReconnected(fn: () => void) {
  const { onReconnected } = useRunningShell();
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; });
  useEffect(() => onReconnected(() => ref.current()), [onReconnected]);
}
