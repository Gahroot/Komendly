"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "id" | "className">;

const INPUT =
  "h-12 w-full rounded-xl border bg-[oklch(0.12_0.05_290/0.7)] px-3 text-base text-foreground placeholder:text-muted-foreground/80 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring disabled:opacity-60";

function describedBy(id: string, hint?: string, error?: string | null): string | undefined {
  const ids = [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean);
  return ids.length ? ids.join(" ") : undefined;
}

/** Label + input + hint + error text right under the input (the error replaces nothing: the hint stays). */
export function TextField({ id, label, hint, error, action, ...input }: { id: string; label: string; hint?: string; error?: string | null; /** Sits on the label row, right-aligned (e.g. "Forgot password?"). */ action?: React.ReactNode } & InputProps) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="block text-sm font-medium">{label}</label>
        {action}
      </div>
      <input id={id} {...input} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)} className={`${INPUT} ${error ? "border-[oklch(0.7_0.17_25)]" : "border-input"}`} />
      <FieldMessages id={id} hint={hint} error={error} />
    </div>
  );
}

/** Password input with a 44px Show/Hide button inside it. */
export function PasswordField({ id, label, hint, error, action, ...input }: { id: string; label: string; hint?: string; error?: string | null; action?: React.ReactNode } & Omit<InputProps, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="block text-sm font-medium">{label}</label>
        {action}
      </div>
      <div className="relative">
        <input
          id={id}
          {...input}
          type={shown ? "text" : "password"}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, hint, error)}
          className={`${INPUT} pr-12 ${error ? "border-[oklch(0.7_0.17_25)]" : "border-input"}`}
        />
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? "Hide password" : "Show password"}
          className="absolute right-0 top-1/2 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-xl text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          {shown ? <EyeOff aria-hidden className="size-5" /> : <Eye aria-hidden className="size-5" />}
        </button>
      </div>
      <FieldMessages id={id} hint={hint} error={error} />
    </div>
  );
}

function FieldMessages({ id, hint, error }: { id: string; hint?: string; error?: string | null }) {
  return (
    <>
      {error ? <p id={`${id}-error`} role="alert" className="text-sm text-[oklch(0.86_0.1_25)]">{error}</p> : null}
      {hint ? <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p> : null}
    </>
  );
}
