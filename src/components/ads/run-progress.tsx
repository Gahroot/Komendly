"use client";

import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { OzzyLazy } from "@/components/ozzy/OzzyLazy";
import { LEAVE_LINE, PROGRESS_STEPS, SLOW_AFTER_SECONDS, SLOW_LINE, type ProgressStepKey } from "@/lib/ads/run-progress-copy";
import { cn } from "@/lib/utils";

const STATUS: Record<"reading" | "writing", { title: string; sub: (domain: string) => string }> = {
  reading: { title: "Reading your website", sub: (d) => `Ozzy is reading ${d}. Next, you check what he found.` },
  writing: { title: "Writing your ads", sub: () => "Ozzy is choosing what each ad says." },
};

/** Seconds since `since` (ISO), re-counted every 5 s on the client; null on the server so nothing flashes. */
function useSecondsSince(since: string | null): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const t = window.setInterval(tick, 5000);
    return () => window.clearInterval(t);
  }, []);
  if (!since || now === null) return null;
  return Math.max(0, Math.round((now - new Date(since).getTime()) / 1000));
}

/** The three real steps, with one running. Shared by the full-page progress block and the strip above a filling gallery. */
export function ProgressSteps({ current, className }: { current: ProgressStepKey; className?: string }) {
  const at = PROGRESS_STEPS.findIndex((s) => s.key === current);
  return (
    <ol className={cn("space-y-2.5", className)} aria-label="Progress">
      {PROGRESS_STEPS.map((s, i) => {
        const done = i < at;
        const active = i === at;
        return (
          <li key={s.key} aria-current={active ? "step" : undefined} className={cn("flex items-center gap-3 text-sm", done || active ? "text-foreground" : "text-muted-foreground")}>
            <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full border", done && "border-[var(--studio-gold)] bg-[var(--studio-gold)] text-black", active && "border-[var(--studio-gold)]")}>
              {done ? <Check className="size-3" /> : active ? <Loader2 className="size-3 animate-spin text-[var(--studio-gold)]" /> : null}
            </span>
            {s.label}
          </li>
        );
      })}
    </ol>
  );
}

/** Ozzy reading the site, or writing the ads: ONE calm block (status, the three steps, one line about leaving). */
export function RunProgress({ phase, domain, since = null }: { phase: "extracting" | "planning"; domain: string; since?: string | null }) {
  const step = phase === "extracting" ? "reading" : "writing";
  const copy = STATUS[step];
  const seconds = useSecondsSince(since);
  const slow = seconds !== null && seconds >= SLOW_AFTER_SECONDS;
  return (
    <section data-testid="run-progress" aria-live="polite" className="mx-auto flex w-full max-w-md flex-col items-center gap-6 py-6 text-center">
      <OzzyLazy size={112} perch="ledge" speech={false} />
      <div className="space-y-1">
        <h2 className="font-[family-name:var(--font-fraunces)] text-2xl font-medium">{copy.title}</h2>
        <p className="text-sm text-muted-foreground">{copy.sub(domain)}</p>
      </div>
      <ProgressSteps current={step} className="w-full max-w-xs text-left" />
      {slow && <p role="status" className="text-sm text-muted-foreground">{SLOW_LINE}</p>}
      <p className="text-sm text-muted-foreground">{LEAVE_LINE}</p>
    </section>
  );
}
