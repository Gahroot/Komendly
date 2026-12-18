"use client";
// Captain's live progress: a compact checklist (Hark-style task card) while the turn runs, then one collapsible line
// ("Checked 4 things") on the finished answer. Steps are what actually happened, never an invented plan.
import { Check, ChevronDown, Loader2, Minus, X } from "lucide-react";
import { useId, useState } from "react";
import type { CaptainStep } from "@/lib/captain/contracts";
import { runningCaptainStep } from "@/lib/studio/captain-thread";

function StepIcon({ status }: { status: CaptainStep["status"] }) {
  if (status === "running") return <Loader2 className="cpt-spin size-4 text-[var(--studio-gold)]" aria-hidden />;
  if (status === "done") return <Check className="size-4 text-[var(--studio-gold)]" aria-hidden />;
  if (status === "failed") return <X className="cpt-tone-bad size-4" aria-hidden />;
  return <Minus className="size-4 text-muted-foreground" aria-hidden />;
}

const STATUS_WORD: Record<CaptainStep["status"], string> = { running: "In progress", done: "Done", failed: "Failed", skipped: "Skipped" };

export function StepList({ steps }: { steps: CaptainStep[] }) {
  return (
    <ol className="space-y-1.5" data-testid="captain-steps">
      {steps.map((s) => (
        <li key={s.id} className="cpt-step-in grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-2 text-sm leading-6" data-status={s.status}>
          <span className="grid h-6 place-items-center"><StepIcon status={s.status} /></span>
          <span className="min-w-0">
            <span className={s.status === "running" ? "studio-shimmer font-medium" : s.status === "skipped" ? "text-muted-foreground" : "text-foreground"}>{s.label}</span>
            <span className="sr-only">: {STATUS_WORD[s.status]}</span>
            {s.status === "failed" && <span className="cpt-tone-bad ml-2 text-[13px] font-medium" aria-hidden>Failed</span>}
            {s.status === "skipped" && <span className="ml-2 text-[13px] text-muted-foreground" aria-hidden>Skipped</span>}
            {s.detail && <span className="block text-[13px] leading-5 text-muted-foreground">{s.detail}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Live: header + full checklist + a polite status line for screen readers. Finished: one toggle. */
export function CaptainSteps({ steps, live }: { steps: CaptainStep[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (steps.length === 0) return null;
  const done = steps.filter((s) => s.status === "done").length;
  const failed = steps.filter((s) => s.status === "failed").length;
  const running = runningCaptainStep(steps);
  if (live) {
    return (
      <div className="space-y-2" data-testid="captain-live">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] text-muted-foreground">
          <span className="font-medium text-foreground">Ozzy is working on it</span>
          <span className="cpt-num">{done} of {steps.length} done</span>
        </div>
        <StepList steps={steps} />
        <p className="sr-only" role="status" aria-live="polite">{running ? running.label : `${done} of ${steps.length} done`}</p>
      </div>
    );
  }
  const summary = `Checked ${steps.length} thing${steps.length === 1 ? "" : "s"}${failed ? `, ${failed} failed` : ""}`;
  return (
    <div className="text-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        className="inline-flex min-h-9 max-w-full items-center gap-2 rounded-lg pr-2 text-left text-muted-foreground hover:text-foreground"
      >
        {failed ? <X className="cpt-tone-bad size-4 shrink-0" aria-hidden /> : <Check className="size-4 shrink-0 text-[var(--studio-gold)]" aria-hidden />}
        <span>{summary}</span>
        <ChevronDown className={`size-4 shrink-0 motion-safe:transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      <div id={id} hidden={!open} className="mt-2 rounded-xl border border-border px-3 py-2.5">
        <StepList steps={steps} />
      </div>
    </div>
  );
}
