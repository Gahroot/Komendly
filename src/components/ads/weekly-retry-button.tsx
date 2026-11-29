"use client";
// "Try again" for a failed Weekly Drop (POST /api/ads/weekly-drop/retry, once per week).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export function WeeklyRetryButton() {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const retry = () =>
    start(async () => {
      const res = await fetch("/api/ads/weekly-drop/retry", { method: "POST" }).catch(() => null);
      const data = (await res?.json().catch(() => null)) as { error?: string } | null;
      if (!res?.ok) { setMsg({ ok: false, text: data?.error ?? "Couldn't reach Komendly. Try again." }); return; }
      setMsg({ ok: true, text: "Ozzy is making this week's ads again. We'll email you when they're ready." });
      router.refresh();
    });
  return (
    <div className="space-y-1">
      <Button size="sm" variant="outline" disabled={pending || msg?.ok} onClick={retry}>{pending ? "Asking Ozzy..." : "Try again"}</Button>
      {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{msg.text}</p>}
    </div>
  );
}
