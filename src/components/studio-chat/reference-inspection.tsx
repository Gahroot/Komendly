"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { requestEvidence } from "@/lib/reference-library/contracts";
import { sourceInterval, seconds } from "@/lib/studio/research";
import type { StudioResearchResult } from "@/lib/studio/research-server";
import { api } from "./api";

type Result = Extract<StudioResearchResult, { action: "inspection" }>;
export const researchField = "min-h-9 w-full min-w-0 rounded-lg border border-white/15 bg-black/25 px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-gold)]";
export const researchTile = "rounded-xl border border-white/12 bg-white/[0.035] p-3";

function Frame({ path, timestampMs }: { path: string; timestampMs: number }) {
  const [unavailable, setUnavailable] = useState(false);
  return (
    <figure className="min-w-0 space-y-1">
      {unavailable ? <p className="rounded-lg bg-black/25 p-2 text-xs">Frame unavailable</p> :
        // Use the session-gated URL directly; no Next image optimization or bytes in chat state.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={path} alt={`Source frame at ${seconds(timestampMs)}`} loading="lazy" onError={() => setUnavailable(true)} className="max-h-52 w-full rounded-lg border border-white/10 bg-black/30 object-contain" />}
      <figcaption className="font-mono text-xs text-muted-foreground">{seconds(timestampMs)}</figcaption>
    </figure>
  );
}

export function ReferenceFrames({ frames }: { frames: readonly { path: string; timestampMs: number }[] }) {
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{frames.map((frame) => <Frame key={frame.path} {...frame} />)}</div>;
}

function unavailableMessage(reason: string | null | undefined) {
  if (reason === "no_approved_audio") return "This source has no approved audio excerpt. Use the available sound observations below.";
  if (reason === "range_outside_source") return "That interval is outside the source duration.";
  if (reason === "no_approved_source_media") return "No approved source media is available for exact inspection.";
  return "This source interval is unavailable. Try another range or use the indexed sheet.";
}

type Preview = { pending: true } | { error: string } | { result: Result };
type Kind = "frames" | "audio";

export function ReferenceInspection({ endpoint, id, interval, durationMs, listen }: { endpoint: string; id: string; interval?: { startMs: number; endMs: number }; durationMs: number; listen: boolean }) {
  const [previews, setPreviews] = useState<Partial<Record<Kind, Preview>>>({});
  const [audioFailed, setAudioFailed] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const locked = useRef(false);
  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    return () => abort.abort();
  }, []);

  async function inspect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const signal = controller.current?.signal;
    if (!signal || signal.aborted || locked.current) return;
    const data = new FormData(event.currentTarget);
    const kind: Kind = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "audio" ? "audio" : "frames";
    const start = String(data.get("start") ?? "");
    const end = String(data.get("end") ?? "");
    const parsed = requestEvidence.safeParse({ id, kind, startMs: Math.round(Number(start) * 1000), endMs: end === "" ? undefined : Math.round(Number(end) * 1000), stepMs: Number(data.get("step")) });
    const update = (preview: Preview) => { if (!signal.aborted) setPreviews((p) => ({ ...p, [kind]: preview })); };
    if (!start || !parsed.success) {
      update({ error: kind === "audio" ? "Enter a start and end 0.1 to 12 seconds apart." : "Enter a start and an optional end. Choose a spacing that returns at most eight frames." });
      return;
    }
    locked.current = true;
    if (kind === "audio") setAudioFailed(false);
    update({ pending: true });
    try {
      const queued = await api<Extract<StudioResearchResult, { action: "inspect" }>>(endpoint, { body: { action: "inspect", input: parsed.data }, signal });
      if (!queued.ok) return update({ error: queued.error });
      if (!("ticket" in queued.data)) return update({ error: unavailableMessage(queued.data.reason) });
      for (let attempt = 0; attempt < 35 && !signal.aborted; attempt++) {
        const read = await api<Result>(endpoint, { body: { action: "inspection", input: { id: queued.data.ticket } }, signal });
        if (!read.ok) return update({ error: read.error });
        if (read.data.status !== "queued" && read.data.status !== "running") return update({ result: read.data });
        await new Promise<void>((resolve) => setTimeout(resolve, 1800));
      }
      update({ error: "This interval is still processing. Request the same range again to check it." });
    } finally { locked.current = false; }
  }

  const busy = Object.values(previews).some((preview) => "pending" in preview);
  return (
    <section aria-label="Inspect source interval" className="space-y-2">
      <h4 className="text-sm font-semibold">Inspect source interval</h4>
      <p className="text-xs text-muted-foreground">Leave end blank for one frame. Use the same start and end to compare picture and sound. Source length: {seconds(durationMs)}.</p>
      <form onSubmit={inspect}>
        <fieldset disabled={busy} className="space-y-2">
          <div className="grid grid-cols-3 gap-2 text-xs">
            <label>Start (sec)<input name="start" className={researchField} type="number" step="0.001" min="0" max={durationMs / 1000} defaultValue={(interval?.startMs ?? 0) / 1000} required /></label>
            <label>End (sec)<input name="end" className={researchField} type="number" step="0.001" min="0" max={durationMs / 1000} defaultValue={interval ? Math.min(interval.endMs, durationMs, interval.startMs + 1750) / 1000 : undefined} /></label>
            <label>Frame step (ms)<input name="step" className={researchField} type="number" min="33" max="4000" defaultValue="250" required /></label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="studio-chip" type="submit" value="frames">Inspect frames</button>
            {listen && <button className="studio-chip" type="submit" value="audio">Listen to interval</button>}
          </div>
        </fieldset>
      </form>
      {!listen && <p className="text-xs text-muted-foreground">Audio playback unavailable. Any permitted sound observations are shown separately.</p>}
      <div aria-live="polite" className="space-y-2">
        {Object.entries(previews).map(([kind, preview]) => <div className={researchTile} key={kind}>
          <p className="text-xs font-semibold">{kind === "audio" ? "Source audio" : "Source frames"}</p>
          {"pending" in preview ? <p>Retrieving source evidence…</p> : "error" in preview ? <p>{preview.error}</p> : preview.result.status !== "ready" ? <p>{unavailableMessage(preview.result.reason)}</p> : <>
            <p className="my-1 text-xs text-muted-foreground">Requested: {sourceInterval(preview.result.requested.startMs, preview.result.requested.endMs)}</p>
            {preview.result.audioPath && (audioFailed ? <p>Audio excerpt is no longer available.</p> : <audio aria-label="Source audio excerpt" controls preload="none" src={preview.result.audioPath} onError={() => setAudioFailed(true)} className="w-full max-w-sm" />)}
            <ReferenceFrames frames={preview.result.frames} />
          </>}
        </div>)}
      </div>
    </section>
  );
}
