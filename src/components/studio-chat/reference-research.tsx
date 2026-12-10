"use client";

import { BookOpen, Search } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { CONTENT_CLASSES, FORMATS, TECHNIQUES, planInput, searchedWords, type ReferenceMoment } from "@/lib/reference-library/contracts";
import { BLUEPRINT_SECTIONS, sectionTitles, type BlueprintSection } from "@/lib/reference-library/research";
import { seconds, sourceInterval, techniqueLabel, type StudioResearchInput } from "@/lib/studio/research";
import type { StudioResearchResult } from "@/lib/studio/research-server";
import { api } from "./api";
import { ReferenceFrames, ReferenceInspection, researchField, researchTile } from "./reference-inspection";

type Result<A> = Extract<StudioResearchResult, { action: A }>;
type Found = Result<"search">["items"][number];
type Card = Result<"open">["reference"];
type Plan = Result<"plan">["plan"];
type Selection = { reference: Found | Card; moment: ReferenceMoment; use: string };
export type ReferenceDraft = Result<"draft">;
const label = (value: string) => value.replaceAll("_", " ");
const momentKey = (ref: string, moment: string) => `${ref}/${moment}`;
const sourceLink = "rounded-sm text-[var(--studio-gold)] underline underline-offset-2 focus-visible:outline-2";

function Citation({ citation }: { citation: Found["citation"] }) {
  return <span className="text-xs text-muted-foreground">{citation.credit} / Observed {citation.observedAt.slice(0, 10)}{citation.url && <> / <a className={sourceLink} href={citation.url} target="_blank" rel="noreferrer">Original source</a></>}</span>;
}

function Moment({ moment }: { moment: ReferenceMoment }) {
  return <div className="space-y-1 break-words text-sm">
    <p><strong>{moment.technique}</strong> <span className="ml-1 font-mono text-xs text-muted-foreground">{sourceInterval(moment.startMs, moment.endMs)}</span></p>
    <p className="text-xs text-muted-foreground">{techniqueLabel[moment.category]} / {moment.evidence === "measured" ? "Measured evidence" : "Publisher observation"}</p>
    <p>{moment.observation}</p>
    {moment.pictureSync && <p><strong>Picture sync:</strong> {moment.pictureSync}</p>}
    {moment.layers.length > 0 && <ul aria-label="Observed sound layers">{moment.layers.map(({ layer, role }, i) => <li key={i}><strong>{label(layer)}:</strong> {role}</li>)}</ul>}
    {moment.listenerEffect && <p><strong>Possible listener effect:</strong> {moment.listenerEffect}</p>}
  </div>;
}

function formatPlan(plan: Plan) {
  const list = (values: string[]) => values.map((value) => `• ${value}`).join("\n");
  return [
    `${plan.title}\nTarget runtime: ${seconds(plan.targetMs)}`,
    plan.assumptionList.length && `Assumptions\n${list(plan.assumptionList)}`,
    `Shot and beat map (target timing)\n${plan.beatMap.map((b) => `${sourceInterval(b.startMs, b.endMs)} / ${b.shot}\nEdit: ${b.edit}${b.caption ? `\nCaption: ${b.caption}` : ""}${b.script ? `\nScript: ${b.script}` : ""}`).join("\n\n")}`,
    plan.audioCueSheet.length && `Audio cue sheet (target timing)\n${plan.audioCueSheet.map((cue) => `${sourceInterval(cue.startMs, cue.endMs)} / ${label(cue.layer)} [inspiration ${cue.inspiration}]\nSync: ${cue.sync}\nPurpose: ${cue.effect}\nAsset: ${cue.asset}\nMix: ${cue.mix}`).join("\n\n")}`,
    plan.assetList.length && `Assets or captures needed\n${list(plan.assetList)}`,
    `Edit recipe\n${plan.editRecipe}`, `Review checklist\n${list(plan.checklist)}`,
    `Source inspirations (source timing, not production instructions)\n${plan.inspirations.map((ref) => `[${ref.selection}] ${ref.credit}: ${ref.technique} / ${sourceInterval(ref.startMs, ref.endMs)}\n${ref.referenceId}/${ref.momentId}${ref.sourceUrl ? ` / ${ref.sourceUrl}` : ""}`).join("\n")}`,
  ].filter(Boolean).join("\n\n");
}

export function DraftCitations({ draft, onClear }: { draft: ReferenceDraft; onClear: () => void }) {
  return <div className="mb-2 flex flex-wrap items-start justify-between gap-1 rounded-xl border border-white/12 bg-black/25 px-3 py-2 text-xs">
    <details className="min-w-0 grow">
      <summary className="cursor-pointer text-muted-foreground">Draft inspiration / {draft.references.length} {draft.references.length === 1 ? "moment" : "moments"}</summary>
      <ul className="mt-1 space-y-1 break-words">{draft.references.map((ref) => <li key={momentKey(ref.referenceId, ref.momentId)}>{ref.technique} / {sourceInterval(ref.startMs, ref.endMs)} / <Citation citation={ref.citation} /><span className="block font-mono text-muted-foreground">{ref.referenceId}/{ref.momentId}</span></li>)}</ul>
    </details>
    <button type="button" onClick={onClear} aria-label="Dismiss inspiration record" className="rounded-sm px-1 text-muted-foreground underline underline-offset-2">Dismiss</button>
  </div>;
}

export function ReferenceResearch({ sessionId, initialBrief, canDraft, onDraft }: { sessionId: string; initialBrief: string; canDraft: boolean; onDraft: (draft: ReferenceDraft) => void }) {
  const [open, setOpen] = useState(false);
  const handedOff = useRef(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><button type="button" className="studio-chip studio-chip--ghost"><BookOpen className="size-4 text-[var(--studio-gold)]" aria-hidden />Research references</button></DialogTrigger>
    <DialogContent className="studio flex max-h-[88dvh] max-w-[calc(100%-1.25rem)] flex-col gap-3 overflow-hidden border-[var(--border)] bg-[var(--popover)] p-4 sm:max-w-3xl sm:p-5" onCloseAutoFocus={(event) => { if (handedOff.current) { event.preventDefault(); handedOff.current = false; document.getElementById("studio-composer-input")?.focus(); } }}>
      <DialogHeader className="pr-8 text-left">
        <p className="text-xs font-medium text-[var(--studio-gold)]">Ozzy Studio / Research mode</p>
        <DialogTitle className="font-display text-2xl">Research references</DialogTitle>
        <DialogDescription>Compare source moments and plan an original edit. Research, previews and planning use no render credits.</DialogDescription>
      </DialogHeader>
      {open && <ResearchWorkspace endpoint={`/api/studio/sessions/${encodeURIComponent(sessionId)}/references`} initialBrief={initialBrief} canDraft={canDraft} onDraft={(draft) => { handedOff.current = true; onDraft(draft); setOpen(false); }} />}
    </DialogContent>
  </Dialog>;
}

function ResearchWorkspace({ endpoint, initialBrief, canDraft, onDraft }: { endpoint: string; initialBrief: string; canDraft: boolean; onDraft: (draft: ReferenceDraft) => void }) {
  const [search, setSearch] = useState<Result<"search"> | Result<"similar"> | null>(null);
  const [criteria, setCriteria] = useState<Extract<StudioResearchInput, { action: "search" }>["input"]>({});
  const [reference, setReference] = useState<Card | null>(null);
  const [momentId, setMomentId] = useState<string>();
  const [within, setWithin] = useState("");
  const [section, setSection] = useState<BlueprintSection | "">("");
  const [blueprint, setBlueprint] = useState<Result<"blueprint"> | null>(null);
  const [selections, setSelections] = useState<Selection[]>([]);
  const [brief, setBrief] = useState(initialBrief.slice(0, 2000));
  const [runtime, setRuntime] = useState("15");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<StudioResearchInput["action"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copyState, setCopyState] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const workRef = useRef(false);
  const resultsRef = useRef<HTMLElement>(null);
  const referenceRef = useRef<HTMLElement>(null);
  const planRef = useRef<HTMLTextAreaElement>(null);

  const run = useCallback(async <I extends StudioResearchInput>(body: I, receive: (r: Result<I["action"]>) => void) => {
    const signal = abortRef.current?.signal;
    if (!signal || signal.aborted || workRef.current) return;
    workRef.current = true;
    setBusy(body.action);
    setError(null);
    try {
      const res = await api<Result<I["action"]>>(endpoint, { body, signal });
      if (signal.aborted) return;
      if (res.ok) receive(res.data);
      else {
        setError(res.error);
        if (res.status === 401 || res.status === 403) {
          setSearch(null); setReference(null); setBlueprint(null); setSelections([]); setPlan(null);
        }
      }
    } finally { workRef.current = false; if (!signal.aborted) setBusy(null); }
  }, [endpoint]);

  useEffect(() => {
    const abort = new AbortController();
    abortRef.current = abort;
    workRef.current = false;
    void run({ action: "search", input: {} }, setSearch);
    return () => abort.abort();
  }, [run]);

  function find(input: typeof criteria) {
    setCriteria(input);
    void run({ action: "search", input }, setSearch);
  }
  function show(id: string, moment?: string) {
    setReference(null);
    setBlueprint(null);
    setWithin("");
    setSection("");
    void run({ action: "open", input: { id } }, (result) => {
      setReference(result.reference);
      setMomentId(result.reference.moments.some((m) => m.id === moment) ? moment : undefined);
      requestAnimationFrame(() => referenceRef.current?.focus());
    });
  }
  function clearPlan() { setPlan(null); setCopyState(""); }
  function add(ref: Found | Card, moment: ReferenceMoment) {
    clearPlan();
    setSelections((list) => list.length < 3 && !list.some((r) => r.reference.id === ref.id && r.moment.id === moment.id) ? [...list, { reference: ref, moment, use: "" }] : list);
  }
  function build(action: "plan" | "draft") {
    const input = planInput.safeParse({ brief, targetMs: Math.round(Number(runtime) * 1000), selections: selections.map(({ reference, moment, use }) => ({ referenceId: reference.id, momentId: moment.id, use: use.trim() || undefined })) });
    if (!input.success) { setError("Select up to three moments and enter a brief and a runtime of 2–300 seconds."); return; }
    if (action === "draft") void run({ action: "draft", input: input.data }, onDraft);
    else { clearPlan(); void run({ action: "plan", input: input.data }, (result) => setPlan(result.plan)); }
  }
  const active = reference?.moments.find((m) => m.id === momentId);
  const similar = search?.action === "similar";
  const best = search?.items.find((item) => item.match);
  const hasMoment = (id: string, moment: string) => selections.some((choice) => choice.reference.id === id && choice.moment.id === moment);
  const allowAdd = (id: string, moment: string) => !busy && selections.length < 3 && !hasMoment(id, moment);

  return <div className="studio-scroll min-h-0 space-y-4 overflow-y-auto pr-1 text-sm">
    <div aria-live="polite" aria-atomic="true" className="sticky top-0 z-10 bg-[var(--popover)]">
      {error && <p role="alert" className="rounded-lg border border-[var(--studio-ember)]/40 px-3 py-2">{error}</p>}
      {busy && <p className="px-2 py-1.5 text-xs text-muted-foreground">{busy === "plan" ? "Ozzy is planning through Codex…" : "Working…"}</p>}
    </div>
    <form aria-label="Search reference library" onSubmit={(event) => {
      event.preventDefault();
      const d = new FormData(event.currentTarget);
      const read = (key: string) => String(d.get(key) ?? "").trim();
      find({ query: read("query"), category: (read("category") || undefined) as typeof criteria.category, contentClass: (read("class") || undefined) as typeof criteria.contentClass, niche: read("niche") || undefined, format: (read("format") || undefined) as typeof criteria.format });
    }}>
      <fieldset disabled={!!busy} className="space-y-2">
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1 text-xs">Technique or brief<input name="query" maxLength={240} className={researchField} placeholder="e.g. a quiet beat before a Foley-led reveal" /></label>
          <button type="submit" className="studio-chip h-9 shrink-0"><Search className="size-4" aria-hidden />Search</button>
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          <label>Technique<select name="category" className={researchField}><option value="">Any</option>{TECHNIQUES.map((v) => <option key={v} value={v}>{techniqueLabel[v]}</option>)}</select></label>
          <label>Content type<select name="class" className={researchField}><option value="">Any</option>{CONTENT_CLASSES.map((v) => <option key={v} value={v}>{label(v)}</option>)}</select></label>
          <label>Format<select name="format" className={researchField}><option value="">Any</option>{FORMATS.map((v) => <option key={v} value={v}>{label(v)}</option>)}</select></label>
          <label>Niche<input name="niche" maxLength={70} className={researchField} placeholder="All niches" /></label>
        </div>
      </fieldset>
    </form>

    {search && <section ref={resultsRef} tabIndex={-1} aria-label="Reference results" className="space-y-2 rounded-sm focus-visible:ring-2 focus-visible:ring-[var(--studio-gold)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{similar ? "Similar moments in other niches" : "Catalog results"}</h3>
        {best?.match && <button type="button" className="studio-chip" disabled={!allowAdd(best.id, best.match.id)} onClick={() => best.match && add(best, best.match)}>Use top match</button>}
      </div>
      {similar && <p className="break-words text-xs text-muted-foreground">Compared with {search.from.technique} / {sourceInterval(search.from.startMs, search.from.endMs)} / <Citation citation={search.from.source} />{search.coverage === "thin" && " / Coverage is thin"}</p>}
      {!similar && search.limitedSearchWindow && <p className="text-xs text-muted-foreground">Only the recent search window was checked. Try narrowing the filters.</p>}
      {!search.items.length && <p className="text-muted-foreground">No inspectable matches with these filters. Try another technique or remove the niche filter.</p>}
      <ul className="grid gap-2 sm:grid-cols-2">
        {search.items.map((item) => <li key={item.id} className={`${researchTile} min-w-0 space-y-2 break-words`}>
          <div><h4 className="font-semibold">{item.title}</h4><p className="text-xs text-muted-foreground">{label(item.contentClass)} / {label(item.format)} / {item.niche} / {item.availability === "inspectable" ? "Inspectable" : "Link only"}</p><Citation citation={item.citation} /></div>
          {item.match && <Moment moment={item.match} />}
          <div className="flex flex-wrap gap-1.5">
            <button className="studio-chip" type="button" disabled={!!busy} onClick={() => show(item.id, item.match?.id)}>{item.match ? "Open matching moment" : "Open reference"}</button>
            {item.match && <button className="studio-chip studio-chip--ghost" type="button" disabled={!allowAdd(item.id, item.match.id)} onClick={() => item.match && add(item, item.match)}>{hasMoment(item.id, item.match.id) ? "Selected" : "Select moment"}</button>}
          </div>
        </li>)}
      </ul>
      {!similar && <div className="flex gap-2">
        {!!criteria.offset && <button className="studio-chip" type="button" disabled={!!busy} onClick={() => find({ ...criteria, offset: Math.max(0, criteria.offset! - (criteria.limit ?? 12)) })}>Previous results</button>}
        {search.nextOffset !== null && <button className="studio-chip" type="button" disabled={!!busy} onClick={() => find({ ...criteria, offset: search.nextOffset ?? 0 })}>More results</button>}
      </div>}
    </section>}

    {reference && <section ref={referenceRef} tabIndex={-1} aria-label="Reference detail" className={`${researchTile} space-y-3 outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-gold)]`}>
      <header className="break-words">
        <p className="text-xs font-medium text-[var(--studio-gold)]">Format card</p>
        <h3 className="font-display text-xl">{reference.title}</h3>
        <p className="text-xs text-muted-foreground">{label(reference.contentClass)} / {label(reference.format)} / {reference.niche}{reference.width && reference.height ? ` / ${reference.width}×${reference.height}` : ""}{reference.durationMs ? ` / ${seconds(reference.durationMs)}` : ""} / Performance unknown</p>
        <Citation citation={reference.citation} />
        {reference.availability === "link_only" && <p className="text-xs">Link only. Source media inspection is unavailable.</p>}
      </header>
      {active && <div className="space-y-2 rounded-lg bg-black/25 p-3">
        <Moment moment={active} />
        <div className="flex flex-wrap gap-2">
          <button className="studio-chip" type="button" disabled={reference.availability !== "inspectable" || !allowAdd(reference.id, active.id)} onClick={() => add(reference, active)}>{hasMoment(reference.id, active.id) ? "Selected" : "Select this moment"}</button>
          <button className="studio-chip" type="button" disabled={!!busy} onClick={() => void run({ action: "similar", input: { id: reference.id, momentId: active.id, acrossNiches: true } }, (r) => { setSearch(r); requestAnimationFrame(() => resultsRef.current?.focus()); })}>Find similar across niches</button>
        </div>
      </div>}
      <label className="block text-xs">Find a moment in this video<input className={researchField} value={within} maxLength={240} onChange={(e) => setWithin(e.target.value)} placeholder="Search the timeline" /></label>
      <ul className="flex flex-wrap gap-1.5" aria-label="Editing moments">
        {reference.moments.filter((m) => searchedWords(within).every((word) => [m.technique, m.observation, m.pictureSync, m.listenerEffect, techniqueLabel[m.category], ...m.layers.map((l) => `${l.layer} ${l.role}`)].join(" ").toLowerCase().includes(word))).map((moment) => <li key={moment.id} className="max-w-full"><button type="button" className="studio-chip h-auto min-h-8 whitespace-normal break-words py-1 text-left" aria-pressed={momentId === moment.id} onClick={() => setMomentId(moment.id)}>{seconds(moment.startMs)} / {moment.technique}</button></li>)}
      </ul>
      <details className="space-y-2">
        <summary className="cursor-pointer font-semibold">Indexed frame sheet / {reference.frames.length} frames</summary>
        <p className="text-xs text-muted-foreground">Recorded samples, not exact-time extraction.</p>
        {reference.frames.length ? <ReferenceFrames frames={reference.frames} /> : <p>No indexed frames are available.</p>}
      </details>
      {reference.availability === "inspectable" && !!reference.durationMs && <ReferenceInspection key={momentKey(reference.id, active?.id ?? "custom")} endpoint={endpoint} id={reference.id} durationMs={reference.durationMs} interval={active} listen={reference.audio.playback === "permissioned_excerpt"} />}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setBlueprint(null); void run({ action: "blueprint", input: { id: reference.id, section: section || undefined } }, setBlueprint); }}>
        <label className="min-w-0 grow text-xs">Blueprint section<select value={section} disabled={!!busy} onChange={(e) => setSection(e.target.value as typeof section)} className={researchField}><option value="">Full blueprint</option>{BLUEPRINT_SECTIONS.map((s) => <option key={s} value={s}>{sectionTitles[s]}</option>)}</select></label>
        <button type="submit" disabled={!!busy} className="studio-chip">Open blueprint</button>
      </form>
      {blueprint?.sections.map((part) => <section key={part.key} className="space-y-2 border-t border-white/12 pt-2">
        <h4 className="font-semibold">{part.title}</h4>
        {part.key === "sound_and_mix" && <p className="text-xs text-muted-foreground">These observations do not establish isolated stems or original asset sources.</p>}
        {!part.moments.length && <p className="text-xs text-muted-foreground">No permitted observations for this section.</p>}
        {part.moments.map((m) => <div key={m.id} className="space-y-2"><Moment moment={m} /><ReferenceFrames frames={m.frames} /></div>)}
      </section>)}
    </section>}

    {selections.length > 0 && <section aria-label="Production planning" className="space-y-2 border-t border-white/12 pt-3">
      <h3 className="font-display text-xl">Compare and plan</h3>
      <ul className="grid gap-2 sm:grid-cols-2">
        {selections.map(({ reference: ref, moment, use }, i) => <li key={momentKey(ref.id, moment.id)} className={`${researchTile} min-w-0 space-y-1.5 break-words`}>
          <p className="text-xs text-muted-foreground">Inspiration {i + 1} / {ref.title} / {ref.niche}</p><Citation citation={ref.citation} /><Moment moment={moment} />
          <label className="block text-xs">What to borrow (optional)<input className={researchField} maxLength={200} disabled={!!busy} value={use} onChange={(e) => { const value = e.target.value; clearPlan(); setSelections((list) => list.map((s, j) => j === i ? { ...s, use: value } : s)); }} placeholder="e.g. the timing, not the sound assets" /></label>
          <button type="button" className="studio-chip studio-chip--ghost" disabled={!!busy} onClick={() => { clearPlan(); setSelections((list) => list.filter((_, j) => j !== i)); }}>Remove moment {i + 1}</button>
        </li>)}
      </ul>
      <form onSubmit={(e) => { e.preventDefault(); build("plan"); }}>
        <fieldset disabled={!!busy} className="space-y-2">
          <label className="block text-xs">Your production brief<textarea className={researchField} maxLength={2000} rows={3} required value={brief} onChange={(e) => { setBrief(e.target.value); clearPlan(); }} placeholder="Offer, audience, platform, assets and call to action" /></label>
          <label className="block max-w-40 text-xs">Runtime (seconds)<input className={researchField} type="number" min="2" max="300" step="0.001" value={runtime} onChange={(e) => { setRuntime(e.target.value); clearPlan(); }} required /></label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="studio-chip">Create production plan</button>
            <button type="button" className="studio-chip studio-chip--ghost" disabled={!canDraft || !brief.trim()} onClick={() => build("draft")}>Use in Studio draft</button>
          </div>
        </fieldset>
        <p className="mt-1 text-xs text-muted-foreground">The Studio draft uses your brief and directions, not publisher notes. You can review, edit and send it separately under normal Studio pricing.</p>
      </form>
      {plan && <div className={`${researchTile} space-y-2`}>
        <label className="block font-semibold">Production plan<textarea ref={planRef} className={`${researchField} mt-1 font-mono text-xs`} readOnly rows={12} value={formatPlan(plan)} /></label>
        <button type="button" className="studio-chip" onClick={async () => {
          try { await navigator.clipboard.writeText(formatPlan(plan)); setCopyState("Plan copied."); }
          catch { planRef.current?.select(); setCopyState("Select and copy the plan text."); }
        }}>Copy plan</button><p role="status" className="inline px-2 text-xs text-muted-foreground">{copyState}</p>
      </div>}
    </section>}
  </div>;
}
