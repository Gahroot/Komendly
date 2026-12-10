"use client";

import { useState, type FormEvent } from "react";
import { primaryActionClass, secondaryActionClass } from "@/components/ui/action-styles";
import { planInput } from "@/lib/reference-library/contracts";
import type { planFromReferences } from "@/lib/reference-library/plan-server";

type Draft = Awaited<ReturnType<typeof planFromReferences>>;
type Choice = { id: string; momentId: string; title: string; technique: string };
const input = "rounded-lg border border-input bg-background px-3 py-2 text-foreground focus-visible:ring-2 focus-visible:ring-ring";
const time = (ms: number) => `${(ms / 1000).toFixed(2)}s`;

function editable(plan: Draft) {
  const lines = (s: string[]) => s.map((value) => `- ${value}`).join("\n");
  return [plan.title, `Target runtime: ${time(plan.targetMs)}`, `ASSUMPTIONS\n${lines(plan.assumptionList)}`, `SHOT AND EDIT PLAN\n${plan.beatMap.map((b) => `${time(b.startMs)}–${time(b.endMs)}: ${b.shot}\nEdit: ${b.edit}${b.caption ? `\nCaption: ${b.caption}` : ""}${b.script ? `\nScript: ${b.script}` : ""}`).join("\n\n")}`, `AUDIO CUES\n${plan.audioCueSheet.map((c) => `${time(c.startMs)}–${time(c.endMs)} (${c.layer}): ${c.sync}\nEffect: ${c.effect}\nAsset: ${c.asset}\nMix: ${c.mix}\nInspiration ${c.inspiration}`).join("\n\n")}`, `ASSETS\n${lines(plan.assetList)}`, `EDIT RECIPE\n${plan.editRecipe}`, `REVIEW\n${lines(plan.checklist)}`, `INSPIRATION INTERVALS\n${plan.inspirations.map((r) => `${r.selection}. ${r.technique} (${r.credit}) ${time(r.startMs)}–${time(r.endMs)}\n${r.sourceUrl}`).join("\n")}`].join("\n\n");
}

export function PlanDraft({ choices }: { choices: Choice[] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const selections = data.getAll("moment").flatMap((value) => {
      const chosen = choices[Number(value)];
      return chosen ? [{ referenceId: chosen.id, momentId: chosen.momentId }] : [];
    });
    const parsed = planInput.safeParse({ brief: data.get("brief"), targetMs: Math.round(Number(data.get("runtime")) * 1000), selections });
    if (!parsed.success) { setError("Choose one to three moments, add a brief, and enter a runtime from 2 seconds to 5 minutes."); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/reference-library/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed.data) });
      const data = await response.json() as Draft & { error?: string };
      if (!response.ok) { setError(data.error ?? "Could not make a plan. Try again."); return; }
      setDraft(editable(data));
    } catch { setError("Could not make a plan. Try again."); }
    finally { setBusy(false); }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([draft], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "komendly-edit-plan.txt"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (!choices.length) return null;
  return <section className="space-y-3 border-t border-border pt-4" aria-labelledby="reference-plan">
    <h2 id="reference-plan" className="text-lg font-semibold">Make an original plan</h2>
    <form className="space-y-3" onSubmit={submit}>
      <fieldset className="space-y-2"><legend className="font-medium">Choose one to three moments</legend>
        {choices.map((c, i) => <label key={`${c.id}/${c.momentId}`} className="flex items-start gap-2 text-sm"><input className="mt-1 focus-visible:ring-2 focus-visible:ring-ring" type="checkbox" name="moment" value={i} defaultChecked={i === 0} /><span className="break-words">{c.title}: {c.technique}</span></label>)}
      </fieldset>
      <label className="grid gap-1 text-sm">Your brief<textarea className={input} name="brief" placeholder="Offer, audience, platform, assets and call to action" maxLength={2000} rows={3} required /></label>
      <label className="grid max-w-48 gap-1 text-sm">Target runtime in seconds<input className={input} name="runtime" type="number" min="2" max="300" defaultValue="30" required /></label>
      <button className={primaryActionClass} type="submit" disabled={busy}>{busy ? "Drafting…" : "Draft a plan"}</button>
    </form>
    {error && <p role="status" className="text-sm">{error}</p>}
    {draft && <div className="space-y-2"><label className="grid gap-1 text-sm">Editable draft<textarea className={`${input} w-full`} rows={14} value={draft} onChange={(e) => setDraft(e.target.value)} /></label><button className={secondaryActionClass} type="button" onClick={download}>Download draft</button></div>}
  </section>;
}
