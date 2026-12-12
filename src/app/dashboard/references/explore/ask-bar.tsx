"use client";
// The question box: plain English in, a shareable URL out (the server reads the question and renders the results).
import { Loader2, Search, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { SUGGESTIONS } from "@/lib/reference-library/explore";

export function AskBar({ question, params }: { question: string; params: Record<string, string> }) {
  const router = useRouter();
  const [value, setValue] = useState(question);
  const [pending, start] = useTransition();
  const go = (q: string) => {
    const next = new URLSearchParams(params);
    if (q.trim()) next.set("q", q.trim()); else next.delete("q");
    next.delete("after");
    start(() => router.push(`/dashboard/references/explore${next.size ? `?${next}` : ""}`));
  };
  return (
    <div className="space-y-3">
      <form
        role="search"
        onSubmit={(e) => { e.preventDefault(); go(value); }}
        className="group relative rounded-[1.4rem] bg-gradient-to-r from-amber-300/70 via-fuchsia-400/50 to-sky-400/60 p-[1.5px] shadow-sm focus-within:shadow-md"
      >
        <div className="flex items-center gap-2 rounded-[1.3rem] bg-background px-4">
          {pending ? <Loader2 className="size-5 shrink-0 animate-spin text-muted-foreground" aria-hidden /> : <Sparkles className="size-5 shrink-0 text-amber-500" aria-hidden />}
          <label htmlFor="ask" className="sr-only">Ask the reference library</label>
          <input
            id="ask"
            name="q"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            maxLength={300}
            autoComplete="off"
            placeholder="Describe what you want to see: “snappy whip transitions with a heavy bass hit”"
            className="min-h-14 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground/70"
          />
          {value && (
            <button type="button" aria-label="Clear" className="rounded-full p-2 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => { setValue(""); go(""); }}>
              <X className="size-4" />
            </button>
          )}
          <button type="submit" className="inline-flex min-h-10 items-center gap-2 rounded-full bg-foreground px-4 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:opacity-60" disabled={pending}>
            <Search className="size-4" aria-hidden /> Ask
          </button>
        </div>
      </form>
      {pending && <p role="status" className="text-sm text-muted-foreground">Reading your question…</p>}
      {!question && (
        <div className="flex flex-wrap gap-2" aria-label="Try asking">
          {SUGGESTIONS.map((s) => (
            <Link key={s} href={`/dashboard/references/explore?${new URLSearchParams({ ...params, q: s })}`} className="rounded-full border border-border bg-card px-3.5 py-1.5 text-sm text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
              {s}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
