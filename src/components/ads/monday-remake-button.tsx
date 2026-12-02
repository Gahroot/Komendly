"use client";
// "Make it now" for a Monday video that didn't come out: free, and the server builds a fresh request from today's data.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export function MondayRemakeButton({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const go = () =>
    start(async () => {
      setError(null);
      const res = await fetch(`/api/studio/sessions/${sessionId}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ retry: true }) }).catch(() => null);
      const data = (await res?.json().catch(() => null)) as { error?: string } | null;
      if (!res?.ok) return setError(data?.error ?? "Couldn't reach Komendly. Try again.");
      router.push(`/studio/${sessionId}`);
    });
  return (
    <div className="space-y-1">
      <Button size="sm" disabled={pending} onClick={go}>{pending ? "Starting…" : "Make it now (free)"}</Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
