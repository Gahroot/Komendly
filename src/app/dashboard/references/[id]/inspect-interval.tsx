"use client";

import Image from "next/image";
import { useEffect, useState, type FormEvent } from "react";
import { secondaryActionClass } from "@/components/ui/action-styles";
import { requestEvidence } from "@/lib/reference-library/contracts";

type Result = { status?: string; error?: string; reason?: string; frames?: { path: string; timestampMs: number }[]; audioPath?: string | null; requested?: { startMs: number; endMs: number } };
const field = "min-h-11 w-full rounded-lg border border-input bg-background px-3 text-foreground focus-visible:ring-2 focus-visible:ring-ring";

export function InspectInterval({ id, listen, width, height }: { id: string; listen: boolean; width: number; height: number }) {
  const [ticket, setTicket] = useState("");
  const [result, setResult] = useState<Result>({});
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    if (!ticket) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    const check = async () => {
      try {
        const res = await fetch(`/api/reference-library/inspection/${ticket}`, { signal: abort.signal, cache: "no-store" });
        const data = await res.json() as Result;
        if (abort.signal.aborted) return;
        setResult(data);
        if (res.ok && ["queued", "running"].includes(data.status ?? "")) {
          if (++attempts < 40) timer = setTimeout(check, 1600);
          else setResult({ error: "This interval is taking longer than expected. Request the same range again to check it." });
        }
      } catch { if (!abort.signal.aborted) setResult({ error: "Couldn’t check this interval. Try again." }); }
    };
    void check();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [ticket]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const number = (key: string) => Math.round(Number(data.get(key)) * 1000);
    const input = requestEvidence.safeParse({ id, startMs: number("start"), endMs: data.get("end") === "" ? undefined : number("end"), kind: data.get("kind") });
    if (!input.success) { setResult({ error: "Enter an ordered range for up to eight quarter-second samples, or up to 12 seconds of audio." }); return; }
    setTicket("");
    setSubmitting(true);
    setResult({ status: "queued" });
    try {
      const res = await fetch("/api/reference-library/inspection", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input.data) });
      const data = await res.json() as Result & { ticket?: string };
      setResult(data);
      if (res.ok && data.ticket) setTicket(data.ticket);
    } catch { setResult({ error: "Couldn’t request this interval. Try again." }); }
    finally { setSubmitting(false); }
  }

  const pending = submitting || result.status === "queued" || result.status === "running";
  return (
    <section className="space-y-3" aria-labelledby="ref-range">
      <h2 className="text-lg font-semibold" id="ref-range">Inspect another interval</h2>
      <p className="text-sm text-muted-foreground">Enter source times in seconds. Leave the end blank for one frame.</p>
      <form className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" onSubmit={submit}>
        <label className="grid gap-1 text-sm font-medium">Start (seconds)<input className={field} name="start" type="number" min="0" step="0.001" defaultValue="0" required /></label>
        <label className="grid gap-1 text-sm font-medium">End (seconds)<input className={field} name="end" type="number" min="0" step="0.001" /></label>
        <label className="grid gap-1 text-sm font-medium">Evidence<select className={field} name="kind"><option value="frames">Picture frames</option>{listen && <option value="audio">Listen</option>}</select></label>
        <button className={secondaryActionClass} disabled={pending} type="submit">{pending ? "Processing…" : "Inspect"}</button>
      </form>
      <div aria-live="polite" className="text-sm">
        {result.error ?? (result.status === "unavailable" ? "The source interval isn’t available." : pending ? "Retrieving the source interval." : null)}
      </div>
      {result.audioPath && <><p>Source excerpt: {result.requested && `${result.requested.startMs / 1000}s–${result.requested.endMs / 1000}s`}</p><audio aria-label="Reference audio excerpt" className="max-w-full" controls src={result.audioPath} preload="metadata" /></>}
      {!!result.frames?.length && <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">{result.frames.map((f) => <li className="min-w-0" key={f.timestampMs}>
        <Image src={f.path} width={width} height={height} alt={`Reference frame at ${f.timestampMs / 1000} seconds`} unoptimized className="h-auto w-full rounded-lg border border-border" />
        <p className="text-sm tabular-nums text-muted-foreground">{(f.timestampMs / 1000).toFixed(3)}s</p>
      </li>)}</ol>}
    </section>
  );
}
