"use client";

import { OzzyLazy } from "@/components/ozzy/OzzyLazy";
import { LEAVE_LINE, PROGRESS_STEPS } from "@/lib/ads/run-progress-copy";
import { cn } from "@/lib/utils";

/**
 * Ozzy beside the three steps while the ads are being drawn. The "n of 10 ready" count sits in the pack card right below
 * (one place for the number), so this only says which step is running. Shown only while ads are filling in.
 */
export function RunCompanion() {
  const last = PROGRESS_STEPS.length - 1;
  return (
    <div data-testid="run-companion" className="relative flex items-end gap-4">
      <div className="shrink-0 sm:hidden"><OzzyLazy size={72} perch="ledge" speech={false} /></div>
      <div className="hidden shrink-0 sm:block"><OzzyLazy size={112} perch="ledge" interactive speech={false} label="Ozzy. Click to say hi." /></div>
      <div className="min-w-0 flex-1 space-y-3 pb-1">
        <p className="font-[family-name:var(--font-fraunces)] text-lg leading-tight" aria-live="polite">{PROGRESS_STEPS[last].label}</p>
        <ol className="flex items-start gap-1.5" aria-label="Progress">
          {PROGRESS_STEPS.map((s, i) => {
            const done = i < last;
            const active = i === last;
            return (
              <li key={s.key} className="flex min-w-0 flex-1 flex-col gap-1.5" aria-current={active ? "step" : undefined}>
                <span className={cn("relative h-1.5 overflow-hidden bg-white/10", done && "bg-[var(--studio-gold)]")}>
                  {active && <span className="studio-shimmer absolute inset-0" />}
                </span>
                <span className={cn("text-[11px] leading-tight", done || active ? "text-foreground" : "text-muted-foreground")}>{s.label}</span>
              </li>
            );
          })}
        </ol>
        <p className="text-xs text-muted-foreground">{LEAVE_LINE}</p>
      </div>
    </div>
  );
}
