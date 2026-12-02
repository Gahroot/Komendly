"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { savePendingRun } from "@/lib/ads/run-client";
import { SITE_RETRY_HINT } from "@/lib/ads/run-error";
import { isValidSiteUrl, startHref } from "@/lib/ads/url-submit";
import { track } from "@/lib/analytics/track";
import { RunDescribeForm } from "./run-describe-form";

/** Failed-run retry: the same website (or a more specific page) goes through the usual /ads/start path. */
export function RunRetryForm({ url: initialUrl, runId, siteHint }: { url: string; runId: string; siteHint: boolean }) {
  const router = useRouter();
  const [url, setUrl] = useState(initialUrl);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = url.trim();
    if (!isValidSiteUrl(trimmed)) {
      setError("Enter your website, e.g. yourbusiness.com");
      return;
    }
    setBusy(true);
    savePendingRun({ url: trimmed, goal: "auto" });
    track("url_submit", { signed_in: true, goal: "auto", placement: "run_failed_retry", failed_run_id: runId });
    router.push(startHref(trimmed, "auto", true));
  }

  return (
    <div className="w-full space-y-4">
    <form onSubmit={submit} noValidate className="w-full space-y-2">
      {/* A website we couldn't read: the owner may point us at a better page. Any other failure: just one Try again. */}
      {siteHint ? (
        <>
          <label htmlFor="retry-url" className="text-sm font-medium">Your website</label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Globe className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="retry-url" value={url} onChange={(e) => { setUrl(e.target.value); setError(null); }} inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} aria-invalid={Boolean(error)} className="pl-9" />
            </div>
            <Button type="submit" disabled={busy}>Try again <ArrowRight /></Button>
          </div>
        </>
      ) : (
        <Button type="submit" disabled={busy} className="w-full sm:w-auto">Try again <ArrowRight /></Button>
      )}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : siteHint ? <p className="text-xs text-muted-foreground">{SITE_RETRY_HINT}</p> : null}
    </form>
    {siteHint && <RunDescribeForm url={initialUrl} runId={runId} />}
    </div>
  );
}
