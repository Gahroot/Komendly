"use client";
// Live countdown to the entry close. Renders nothing until mounted (no server/browser clock mismatch).
import { useEffect, useState } from "react";

export function GiveawayCountdown({ until, label }: { until: string; label: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, []);
  if (now === null) return <div className="h-[76px]" aria-hidden />;
  const left = Math.max(0, new Date(until).getTime() - now);
  const parts = [
    { n: Math.floor(left / 86_400_000), u: "days" },
    { n: Math.floor(left / 3_600_000) % 24, u: "hours" },
    { n: Math.floor(left / 60_000) % 60, u: "min" },
    { n: Math.floor(left / 1000) % 60, u: "sec" },
  ];
  return (
    <div role="timer" aria-label={`${label}: ${parts[0]!.n} days ${parts[1]!.n} hours`}>
      <p className="text-sm font-semibold uppercase tracking-[0.1em] text-foreground/80">{label}</p>
      <ol className="mt-2 flex justify-center gap-2">
        {parts.map((p) => (
          <li key={p.u} className="w-16 rounded-xl border border-border bg-white/5 py-1.5">
            <span className="block font-display text-2xl font-semibold tabular-nums">{String(p.n).padStart(2, "0")}</span>
            <span className="block text-xs text-foreground/70">{p.u}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
