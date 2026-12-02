"use client";
// Client buttons for the Ad Department pages: start or re-run the tool, copy a line, make an ad from a hook, keep the page fresh while Ozzy works.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy } from "lucide-react";
import { startBonusAction } from "@/app/ads/app/department/actions";
import type { AdsBonusKind } from "@/lib/ads/bonuses/contracts";
import { cn } from "@/lib/utils";
import { GOLD_BUTTON, QUIET_BUTTON } from "../ozzy-page-ui";

async function post(body: Record<string, unknown>): Promise<{ ok: true; json: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/ads/bonuses", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return { ok: false, error: typeof json.error === "string" ? json.error : "Something went wrong. Try again in a minute." };
    return { ok: true, json };
  } catch {
    return { ok: false, error: "Couldn't reach Komendly. Check your connection and try again." };
  }
}

/** The ONE button that starts a tool. Check-up: the weekly re-run Ozzy already allows. Plan and hooks: Ozzy's own "make it now" (the same rules as the Ad Department home). */
export function RunButton({ kind, label, variant = "gold", className }: { kind: AdsBonusKind; label: string; variant?: "gold" | "quiet"; className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <div className={cn("space-y-2 print:hidden", className)}>
      <button
        type="button"
        disabled={busy}
        className={cn(variant === "gold" ? GOLD_BUTTON : QUIET_BUTTON, "w-full sm:w-auto")}
        onClick={async () => {
          setBusy(true);
          setMsg(null);
          setFailed(false);
          const r = kind === "website_checkup" ? await post({ action: "rerun_checkup" }) : await startBonusAction(kind).then((a) => (a.ok ? ({ ok: true, json: {} } as const) : ({ ok: false, error: a.error } as const))).catch(() => ({ ok: false, error: "Something went wrong. Try again in a minute." } as const));
          setBusy(false);
          if (r.ok) router.refresh();
          else {
            setFailed(true);
            setMsg(r.error);
          }
        }}
      >
        {busy ? "Asking Ozzy…" : failed ? "Try again" : label}
      </button>
      {msg ? <p role="alert" className="text-sm text-destructive">{msg}</p> : null}
    </div>
  );
}

/** "Check again": reload what Ozzy has made (no new work is started). */
export function CheckAgainButton() {
  const router = useRouter();
  return <button type="button" onClick={() => router.refresh()} className={cn(QUIET_BUTTON, "w-full sm:w-auto print:hidden")}>Check again</button>;
}

/** While Ozzy works the page reloads itself every few seconds, so the result just appears. */
export function AutoRefresh({ everyMs = 5000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(t);
  }, [router, everyMs]);
  return null;
}

/** Copy one piece of text. 44px tall, says "Copied" for two seconds. */
export function CopyButton({ text, what, label = "Copy", iconOnly = false, className }: { text: string; what: string; label?: string; iconOnly?: boolean; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={`${label} ${what}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          window.prompt("Copy this text", text);
        }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      }}
      className={cn(QUIET_BUTTON, iconOnly && "w-11 px-0", "print:hidden", className)}
    >
      {copied ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}
      {iconOnly ? <span className="sr-only">{copied ? "Copied" : label}</span> : copied ? "Copied" : label}
    </button>
  );
}

export function MakeAdButton({ hook }: { hook: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-start gap-1 print:hidden">
      <button
        type="button"
        className={QUIET_BUTTON}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          const r = await post({ action: "hook_run", hook });
          if (r.ok && typeof r.json.runId === "string") router.push(`/ads/runs/${r.json.runId}`);
          else {
            setBusy(false);
            setErr(r.ok ? "Something went wrong. Try again in a minute." : r.error);
          }
        }}
      >
        {busy ? "Starting…" : err ? "Try again" : "Make an ad"}
      </button>
      {err ? <span role="alert" className="text-xs text-destructive">{err}</span> : null}
    </span>
  );
}

export function PrintButton() {
  return <button type="button" className={cn(QUIET_BUTTON, "print:hidden")} onClick={() => window.print()}>Print or save as PDF</button>;
}
