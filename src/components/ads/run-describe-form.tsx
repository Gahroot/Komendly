"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DESCRIBE_MAX, describedProblem } from "@/lib/ads/described-site";
import { AdsApiError, postJson } from "@/lib/ads/run-client";

/**
 * The second way forward when a website couldn't be read: one sentence about what the business sells starts a new pack
 * (the same /api/ads/runs), which goes to the usual "check what Ozzy found" screen. Nothing is used up before she confirms there.
 */
export function RunDescribeForm({ url, runId }: { url: string; runId?: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = describedProblem(text);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      const { runId: next } = await postJson<{ runId: string }>("/api/ads/runs", { url, goal: "auto", described: text.trim() });
      router.push(`/ads/runs/${next}`);
    } catch (err) {
      setBusy(false);
      if (err instanceof AdsApiError && err.status === 401) {
        router.push(runId ? `/ads/login?next=${encodeURIComponent(`/ads/runs/${runId}`)}` : "/ads/login");
        return;
      }
      setError(err instanceof AdsApiError ? err.message : "Something went wrong. Please try again.");
    }
  }

  return (
    <form onSubmit={submit} noValidate className="w-full space-y-2 border-t pt-4" data-testid="describe-form">
      <label htmlFor="describe-text" className="text-sm font-medium">Or tell Ozzy what you sell, in one sentence</label>
      <Textarea
        id="describe-text"
        rows={3}
        maxLength={DESCRIBE_MAX}
        value={text}
        placeholder="For example: Custom birthday cakes for families in Leeds"
        onChange={(e) => { setText(e.target.value); setError(null); }}
        aria-invalid={Boolean(error)}
      />
      <Button type="submit" disabled={busy} className="w-full sm:w-auto">
        {busy ? <Loader2 className="animate-spin" /> : null} Make my ads from this <ArrowRight />
      </Button>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : <p className="text-xs text-muted-foreground">You check it before anything starts, and you can change it.</p>}
    </form>
  );
}
