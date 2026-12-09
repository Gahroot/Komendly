"use client";
/* ui-design: keep arrow-link — ArrowRight on gold CTAs matches the homepage spellbar (StudioUrlForm) */
// Get-started stage for /ads/growth: one focused step at a time, Pomelli-style.
//   site (URL spell field) -> reading (real brand_refresh status) -> dna (Business DNA board) -> win (success + capacity,
//   confirms the brief) -> connect (tool grid from the provider registry) -> first (test inquiry plays out).
// Same API calls as before: PATCH /api/ads/growth {site | reread | brief(confirm) | test_inquiry | ...}. Ozzy's pose and
// line come only from real state (view + in-flight request), never from timers.
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Circle, Inbox, Loader2, Minus, Plus, RotateCcw, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useSpell } from "@/components/studio/studio-spell";
import type { OzzyMood } from "@/components/testimonials/ozzy-perch";
import { isValidSiteUrl } from "@/lib/ads/url-submit";
import { SUCCESS_DEFINITIONS, SUCCESS_LABELS } from "@/lib/owner-growth/contracts";
import { sampleInquiry, type MilestoneMinutes } from "@/lib/owner-growth/onboarding";
import type { GrowthView } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";
import { ConnectGrid } from "./growth-connections";
import { DnaBoard, zipsOf, type BriefDraft } from "./growth-dna";
import { ApprovalCard, FOCUS, GrowthOzzy, KICKER, type Patch } from "./growth-items";

export type SetupStep = "site" | "reading" | "dna" | "win" | "connect" | "first";
const RAIL: { id: SetupStep; label: string }[] = [
  { id: "site", label: "Website" }, { id: "dna", label: "Your business" }, { id: "win", label: "Your win" }, { id: "connect", label: "Connect" }, { id: "first", label: "First reply" },
];
const railOf = (s: SetupStep): SetupStep => (s === "reading" ? "site" : s);
const hostOf = (u: string | null) => { if (!u) return ""; try { return new URL(u.includes("://") ? u : `https://${u}`).hostname.replace(/^www\./, ""); } catch { return u; } };
const WIN_HINT: Record<string, string> = {
  booked_estimate: "Someone books you to come and look.", booked_consult: "A call or meeting lands in your calendar.", accepted_quote: "They say yes to your price.",
  paid_job: "Money arrives for the work.", qualified_inquiry: "A real lead worth your callback.",
};

export function initialStep(view: GrowthView): SetupStep {
  const ob = view.onboarding;
  if (ob.briefConfirmed) return ob.hasTestAction || ob.hasLiveAction ? "first" : "connect";
  if (ob.status === "ready") return "dna";
  if (ob.status === "reading" || ob.status === "failed") return "reading";
  return "site";
}

export function GrowthOnboarding({ view, patch, busy, refresh, onDesk, start }: { view: GrowthView; patch: Patch; busy: string | null; refresh: () => Promise<void>; onDesk: () => void; start?: SetupStep }) {
  const ob = view.onboarding;
  const b = view.brief;
  const p = ob.proposal;
  const [step, setStep] = useState<SetupStep>(start ?? initialStep(view));
  const [manual, setManual] = useState(false);
  const [draft, setDraftState] = useState<BriefDraft>(() => ({
    name: b.businessName ?? p?.businessName?.text ?? "", offer: b.offer ?? p?.offers[0]?.text ?? "", buyer: b.buyer ?? p?.buyer?.text ?? "",
    area: b.serviceArea ?? p?.serviceArea?.text ?? "", zips: (b.serviceZips.length ? b.serviceZips : p?.zips ?? []).join(", "), hours: b.hours ?? p?.hours?.text ?? "",
    capacity: b.capacityPerWeek === undefined ? "" : String(b.capacityPerWeek), success: b.successDefinition ?? "", keep: {},
  }));
  const set = (x: Partial<BriefDraft>) => setDraftState((d) => ({ ...d, ...x }));
  // Fill empty tiles as the website read lands, also when a partial read (status "reading") grows into the full one;
  // never overwrite what the owner typed. Adjusting state during render ("storing information from previous renders"), not in an effect.
  const seedKey = p ? JSON.stringify([p.businessName?.text, p.offers[0]?.text, p.buyer?.text, p.serviceArea?.text, p.zips, p.hours?.text]) : "";
  const [seeded, setSeeded] = useState(seedKey);
  if (p && seedKey !== seeded) {
    setSeeded(seedKey);
    setDraftState((d) => ({
      ...d, name: d.name || p.businessName?.text || "", offer: d.offer || b.offer || p.offers[0]?.text || "", buyer: d.buyer || p.buyer?.text || "",
      area: d.area || p.serviceArea?.text || "", zips: d.zips || p.zips.join(", "), hours: d.hours || p.hours?.text || "",
    }));
  }

  // Poll while the engine reads the site.
  useEffect(() => {
    if (ob.status !== "reading") return;
    const t = setInterval(() => void refresh(), 4000);
    return () => clearInterval(t);
  }, [ob.status, refresh]);

  const reachable = (s: SetupStep) => s === "site" || ((s === "dna" || s === "win") && (ob.status !== "none" || manual || ob.briefConfirmed)) || ((s === "connect" || s === "first") && ob.briefConfirmed);
  const back = (): SetupStep | null => ({ site: null, reading: "site", dna: ob.status === "none" ? "site" : "reading", win: "dna", connect: "win", first: "connect" } as const)[step];
  const go = (s: SetupStep) => { setStep(s); window.scrollTo({ top: 0, behavior: "smooth" }); };

  const zipList = zipsOf(draft.zips);
  const sourced = [...(p?.facts ?? []), ...(p?.proof ?? [])];
  const missing = [!draft.offer.trim() && "one offer", !draft.success && "what counts as a win", !draft.area.trim() && !zipList.length && "where you work"].filter(Boolean) as string[];
  const confirm = async () => {
    const chosen = sourced.filter((f) => draft.keep[f.text] !== false);
    const facts = [...new Set([...b.facts, ...chosen.map((f) => f.text)])].slice(0, 30);
    const sources = chosen.filter((f) => f.sourceUrl).map((f) => ({ text: f.text, url: f.sourceUrl! })).slice(0, 60);
    const cap = draft.capacity.trim() === "" ? undefined : Math.max(0, Math.min(10_000, Math.round(Number(draft.capacity) || 0)));
    const offer = draft.offer.trim();
    const ok = await patch({
      action: "brief", confirm: true, notifyEmail: view.notifyEmail,
      brief: {
        ...b, businessName: draft.name.trim() || b.businessName || p?.businessName?.text || undefined, offer: offer || undefined, buyer: draft.buyer.trim() || undefined,
        successDefinition: draft.success || undefined, serviceArea: draft.area.trim() || undefined, serviceZips: zipList, hours: draft.hours.trim() || undefined, capacityPerWeek: cap,
        services: b.services.length ? b.services : offer ? [offer] : [], facts, sources,
      },
    }, "Brief confirmed.");
    if (ok) go("connect");
  };

  const mood = moodFor(step, view, draft, busy);
  const wide = step === "dna" || step === "connect";
  const prev = back();

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col">
      <nav aria-label="Setup steps" className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-4 pt-4 sm:flex-nowrap sm:px-6">
        {prev ? (
          <Button variant="ghost" size="sm" className="min-h-11" onClick={() => go(prev)}><ArrowLeft className="size-4" />Back</Button>
        ) : <span className="w-[4.5rem]" />}
        <ol className="order-last flex w-full min-w-0 items-center justify-center gap-1 sm:order-none sm:w-auto sm:flex-1 sm:gap-2">
          {RAIL.map((r, i) => {
            const current = railOf(step) === r.id;
            const done = RAIL.findIndex((x) => x.id === railOf(step)) > i;
            const ok = reachable(r.id);
            return (
              <li key={r.id} className="flex items-center gap-1 sm:gap-2">
                {i > 0 && <span aria-hidden className={cn("h-px w-2 sm:w-6", done || current ? "bg-[var(--studio-gold)]/70" : "bg-border")} />}
                <button type="button" disabled={!ok || current} onClick={() => go(r.id === "site" && (ob.status === "reading" || ob.status === "failed") ? "reading" : r.id)}
                  aria-current={current ? "step" : undefined}
                  className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-xs leading-tight transition-colors duration-150 sm:px-3", FOCUS,
                    current ? "bg-primary font-semibold text-primary-foreground" : done ? "text-foreground hover:bg-muted" : ok ? "text-muted-foreground hover:bg-muted" : "text-muted-foreground/60")}>
                  <span aria-hidden className={cn("flex size-5 items-center justify-center rounded-full border font-mono text-[10px]", current ? "border-primary-foreground/40" : done ? "border-[var(--studio-gold)] text-[var(--studio-gold)]" : "border-border")}>{done ? <Check className="size-3" /> : i + 1}</span>
                  <span className={cn(current ? "inline" : "sr-only sm:not-sr-only")}>{r.label}</span>
                  {done && <span className="sr-only">(done)</span>}
                </button>
              </li>
            );
          })}
        </ol>
        <Button variant="ghost" size="sm" className="ml-auto min-h-11 sm:ml-0" onClick={onDesk}>Skip to desk<ArrowRight className="size-4" /></Button>
      </nav>

      <section aria-labelledby="stage-title" className={cn("mx-auto flex w-full flex-1 flex-col justify-center px-4 pb-16 pt-6 sm:px-6", wide ? "max-w-6xl" : "max-w-3xl")}>
        <GrowthOzzy mood={mood} size={step === "site" ? 120 : 96} className="relative z-10 -mb-[14px] ml-2 sm:ml-6" />
        <div key={step} className="studio-rise rounded-3xl border border-border bg-card p-5 text-card-foreground shadow-2xl sm:p-10">
          {step === "site" && <SiteStep view={view} patch={patch} busy={busy} onRead={() => go("reading")} onManual={() => { setManual(true); go("dna"); }} />}
          {step === "reading" && <ReadingStep view={view} patch={patch} busy={busy} onNext={() => go("dna")} onManual={() => { setManual(true); go("dna"); }} onRetry={() => go("site")} />}
          {step === "dna" && (
            <div className="space-y-6">
              <StageHead n={2} title="Here's your business, as I read it" sub="Tap any tile to fix it. Ozzy only uses what you keep here." />
              <DnaBoard view={view} draft={draft} set={set} />
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end">
                {ob.status === "reading" && <p role="status" className="text-sm text-muted-foreground">Still reading your site. New facts appear as they land.</p>}
                <button type="button" onClick={() => go("win")} className={cn("spellbar__cta inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-6 font-semibold", FOCUS)}>Looks right<ArrowRight className="size-4" /></button>
              </div>
            </div>
          )}
          {step === "win" && <WinStep view={view} draft={draft} set={set} busy={busy} missing={missing} onConfirm={confirm} onFix={() => go("dna")} />}
          {step === "connect" && (
            <div className="space-y-6">
              <StageHead n={4} title="Where do your inquiries arrive?" sub="Connect the tools you already use. Your website form is where most owners start; payment tools make results verified." />
              <ConnectGrid view={view} patch={patch} busy={busy} />
              <div className="flex justify-end">
                <button type="button" onClick={() => go("first")} className={cn("spellbar__cta inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-6 font-semibold", FOCUS)}>Watch Ozzy reply<ArrowRight className="size-4" /></button>
              </div>
            </div>
          )}
          {step === "first" && <FirstReply view={view} patch={patch} busy={busy} refresh={refresh} onDesk={onDesk} />}
        </div>
      </section>
    </div>
  );
}

function StageHead({ n, title, sub, id = "stage-title" }: { n: number; title: string; sub?: string; id?: string }) {
  return (
    <header className="space-y-2">
      <p className={KICKER}>Step {n} of 5</p>
      <h1 id={id} className="font-display text-3xl leading-[1.1] sm:text-4xl">{title}</h1>
      {sub && <p className="max-w-prose text-muted-foreground">{sub}</p>}
    </header>
  );
}

function SiteStep({ view, patch, busy, onRead, onManual }: { view: GrowthView; patch: Patch; busy: string | null; onRead: () => void; onManual: () => void }) {
  const { setSpell } = useSpell();
  const [url, setUrl] = useState(view.onboarding.siteUrl ?? "");
  const [state, setState] = useState<"idle" | "valid" | "invalid" | "cast">(view.onboarding.siteUrl && isValidSiteUrl(view.onboarding.siteUrl) ? "valid" : "idle");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => setSpell("idle"), [setSpell]);
  const change = (v: string) => {
    setUrl(v); setError(null);
    const valid = isValidSiteUrl(v);
    setState(valid ? "valid" : "idle");
    setSpell(valid ? "valid" : v ? "typing" : "idle");
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidSiteUrl(url)) {
      setError(url.trim() ? "That doesn't look like a website yet. Try yourbusiness.com" : "Paste your website to begin, e.g. yourbusiness.com");
      setState("invalid"); setSpell("invalid");
      return;
    }
    setState("cast"); setSpell("cast");
    const ok = await patch({ action: "site", url }, "Reading your website.");
    if (ok) onRead(); else { setState("valid"); setSpell("valid"); }
  };
  return (
    <div className="space-y-6 text-center">
      <header className="space-y-2">
        <p className={KICKER}>Step 1 of 5</p>
        <h1 id="stage-title" className="font-display text-4xl leading-[1.05] sm:text-5xl">What&apos;s your website?</h1>
        <p className="mx-auto max-w-md text-muted-foreground">Ozzy reads it, shows you what he learned, then answers new inquiries the way you would.</p>
      </header>
      <form onSubmit={submit} noValidate>
        <div className="spellbar flex flex-col gap-2 text-left sm:flex-row" data-state={state}>
          <label htmlFor="growth-url" className="sr-only">Your business website</label>
          <input id="growth-url" value={url} onChange={(e) => change(e.target.value)} onFocus={() => !url && setSpell("typing")} onBlur={() => !url && setSpell("idle")}
            placeholder="yourbusiness.com" aria-invalid={state === "invalid"} aria-describedby="growth-url-error" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} enterKeyHint="go"
            className="h-14 min-w-0 flex-1 rounded-2xl bg-transparent px-4 text-lg text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring placeholder:text-muted-foreground/70 sm:px-5" />
          <button type="submit" disabled={state === "cast" || busy !== null || !view.canDecide} className="spellbar__cta inline-flex h-14 items-center justify-center gap-2 rounded-2xl px-6 text-base font-semibold disabled:opacity-90">
            {state === "cast" || busy === "site" ? <Loader2 className="size-4 animate-spin" /> : null}
            {state === "cast" ? "Opening your site…" : "Read my site"}
            {state !== "cast" && <ArrowRight className="size-4" />}
          </button>
        </div>
        <p id="growth-url-error" role="alert" className="mt-3 min-h-5 text-left text-sm text-red-300">{error}</p>
      </form>
      {!view.canDecide && <p className="text-sm text-muted-foreground">Only the owner or an admin can set this up.</p>}
      <button type="button" onClick={onManual} className={cn("min-h-11 rounded text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground", FOCUS)}>No website? Type it in yourself</button>
    </div>
  );
}

function ReadingStep({ view, patch, busy, onNext, onManual, onRetry }: { view: GrowthView; patch: Patch; busy: string | null; onNext: () => void; onManual: () => void; onRetry: () => void }) {
  const ob = view.onboarding;
  const p = ob.proposal;
  const { setSpell } = useSpell();
  useEffect(() => { setSpell(ob.status === "reading" ? "cast" : "idle"); return () => setSpell("idle"); }, [ob.status, setSpell]);
  const found = p ? [
    p.businessName && { k: "Business", t: p.businessName.text },
    p.offers[0] && { k: "Offer", t: p.offers[0].text },
    p.buyer && { k: "Who it's for", t: p.buyer.text },
    p.serviceArea && { k: "Where you work", t: p.serviceArea.text },
    p.zips.length > 0 && { k: "ZIP codes", t: p.zips.slice(0, 6).join(", ") },
    p.hours && { k: "Hours", t: p.hours.text },
    ...p.proof.slice(0, 2).map((x) => ({ k: "Proof", t: x.text })),
    ...p.facts.slice(0, 3).map((x) => ({ k: "Fact", t: x.text })),
  ].filter(Boolean) as { k: string; t: string }[] : [];
  const stages: { label: string; state: "done" | "active" | "failed" | "todo" }[] = [
    { label: `Found ${hostOf(ob.siteUrl) || "your website"}`, state: "done" },
    { label: ob.status === "failed" ? "Couldn't read your pages" : "Reading your pages", state: ob.status === "reading" ? "active" : ob.status === "failed" ? "failed" : "done" },
    { label: "Your Business DNA", state: ob.status === "ready" ? "done" : "todo" },
  ];
  return (
    <div className="space-y-6">
      <StageHead n={1} title={ob.status === "ready" ? "I've read your website" : ob.status === "failed" ? "I couldn't read that site" : "Reading your website"}
        sub={ob.status === "failed" ? `${ob.message ?? ""} You can fill in your business yourself, or try another address.` : ob.message ?? "Here's what I found."} />
      <ol className="space-y-2" aria-label="Reading progress">
        {stages.map((s) => (
          <li key={s.label} className="flex items-center gap-3">
            <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-full border",
              s.state === "done" ? "border-[var(--studio-gold)] bg-primary text-primary-foreground" : s.state === "failed" ? "border-red-400 text-red-300" : s.state === "active" ? "border-[var(--studio-gold)] text-[var(--studio-gold)]" : "border-border text-muted-foreground")}>
              {s.state === "done" ? <Check className="size-4" /> : s.state === "failed" ? <X className="size-4" /> : s.state === "active" ? <Circle className="studio-dot size-2.5 fill-current" /> : <Circle className="size-2.5" />}
            </span>
            <span className={cn(s.state === "todo" && "text-muted-foreground")}>{s.label}<span className="sr-only"> ({s.state === "todo" ? "not yet" : s.state})</span></span>
          </li>
        ))}
      </ol>
      {found.length > 0 && (
        <div className="space-y-2">
          <p className={KICKER}>What I&apos;ve learned so far</p>
          <ul className="grid gap-2 sm:grid-cols-2" aria-live="polite">
            {found.map((f, i) => (
              <li key={f.k + f.t} className="studio-rise rounded-xl border border-border bg-muted px-3 py-2" style={{ "--rise-delay": `${i * 120}ms` } as React.CSSProperties}>
                <span className="block text-[11px] text-muted-foreground">{f.k}</span>
                <span className="line-clamp-2 text-sm">{f.t}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
        {ob.status === "failed" && <>
          <Button variant="ghost" className="min-h-11" onClick={onRetry}>Try another address</Button>
          <Button variant="outline" className="min-h-11" disabled={busy !== null || !view.canDecide} onClick={() => patch({ action: "reread" }, "Reading your website again.")}>{busy === "reread" ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}Read it again</Button>
        </>}
        {ob.status !== "ready" && <Button variant={ob.status === "failed" ? "default" : "ghost"} className="min-h-11" onClick={onManual}>Fill it in myself</Button>}
        {ob.status === "ready" && <button type="button" onClick={onNext} className={cn("spellbar__cta inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-6 font-semibold", FOCUS)}>See what I learned<ArrowRight className="size-4" /></button>}
      </div>
    </div>
  );
}

function WinStep({ view, draft, set, busy, missing, onConfirm, onFix }: { view: GrowthView; draft: BriefDraft; set: (p: Partial<BriefDraft>) => void; busy: string | null; missing: string[]; onConfirm: () => void; onFix: () => void }) {
  const cap = draft.capacity.trim() === "" ? null : Math.max(0, Math.round(Number(draft.capacity) || 0));
  const step = (d: number) => set({ capacity: String(Math.max(0, Math.min(10_000, (cap ?? (d > 0 ? 0 : 1)) + d))) });
  return (
    <div className="space-y-8">
      <StageHead n={3} title="What counts as a win?" sub="Ozzy steers every conversation toward this, and results are measured against it." />
      <fieldset className="space-y-3">
        <legend className="sr-only">What counts as a win</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {SUCCESS_DEFINITIONS.map((s) => (
            <label key={s} className={cn("relative flex min-h-24 cursor-pointer flex-col justify-between gap-2 rounded-2xl border p-4 transition-colors duration-150 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring",
              draft.success === s ? "border-[var(--studio-gold)] bg-[var(--studio-gold)]/10" : "border-border hover:border-[var(--studio-gold)]/40")}>
              <input type="radio" name="growth-win" value={s} checked={draft.success === s} onChange={() => set({ success: s })} className="sr-only" />
              <span className="flex items-start justify-between gap-2">
                <span className="font-display text-lg leading-snug">{SUCCESS_LABELS[s]}</span>
                <span aria-hidden className={cn("mt-1 flex size-5 shrink-0 items-center justify-center rounded-full border", draft.success === s ? "border-[var(--studio-gold)] bg-primary text-primary-foreground" : "border-border")}>{draft.success === s && <Check className="size-3" />}</span>
              </span>
              <span className="text-xs text-muted-foreground">{WIN_HINT[s]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor="growth-cap" className="text-base">New jobs you can take a week</Label>
        <div className="flex items-center gap-3">
          <Button type="button" variant="outline" size="icon" className="size-12 rounded-xl" aria-label="One fewer" disabled={cap === 0} onClick={() => step(-1)}><Minus className="size-4" /></Button>
          <input id="growth-cap" type="number" min={0} max={10_000} inputMode="numeric" value={draft.capacity} placeholder="–" onChange={(e) => set({ capacity: e.target.value })}
            className={cn("h-12 w-24 rounded-xl border border-input bg-transparent text-center font-display text-2xl tabular-nums text-foreground", FOCUS)} aria-describedby="growth-cap-help" />
          <Button type="button" variant="outline" size="icon" className="size-12 rounded-xl" aria-label="One more" onClick={() => step(1)}><Plus className="size-4" /></Button>
        </div>
        <p id="growth-cap-help" className="text-xs text-muted-foreground">{cap === 0 ? "Fully booked: Ozzy hands every inquiry to you." : "0 = fully booked: Ozzy hands every inquiry to you. Leave empty if you're not sure."}</p>
      </div>

      <div className="space-y-3 border-t border-border pt-6">
        <p className="text-xs text-muted-foreground">Quiet hours and how many replies a day are set with auto-replies on your desk. Until then every reply waits for you.</p>
        {missing.length > 0 && (
          <p role="status" className="text-sm">Still needed: {missing.join(", ")}.{" "}
            {missing.some((m) => m !== "what counts as a win") && <button type="button" onClick={onFix} className={cn("rounded underline underline-offset-4", FOCUS)}>Add it on your business board</button>}
          </p>
        )}
        <div className="flex justify-end">
          <button type="button" onClick={onConfirm} disabled={busy !== null || !view.canDecide || missing.length > 0} className={cn("spellbar__cta inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-6 font-semibold disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto", FOCUS)}>
            {busy === "brief" ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}Confirm my business
          </button>
        </div>
      </div>
    </div>
  );
}

function FirstReply({ view, patch, busy, refresh, onDesk }: { view: GrowthView; patch: Patch; busy: string | null; refresh: () => Promise<void>; onDesk: () => void }) {
  const ob = view.onboarding;
  const sending = busy === "test_inquiry";
  const testItem = view.needsApproval.find((i) => i.opportunity?.mode === "test") ?? null;
  const handledTest = view.handled.find((i) => i.opportunity?.mode === "test") ?? null;
  const preview = sampleInquiry(view.brief, view.notifyEmail);
  return (
    <div className="space-y-6">
      <StageHead n={5} title={testItem ? "Ozzy's first draft is waiting for you" : "Watch Ozzy answer an inquiry"}
        sub="A labelled test inquiry goes through the same steps as a real one. Nothing is sent to anyone." />

      {!testItem && !sending && (
        <div className="flex flex-col items-start gap-3">
          <button type="button" disabled={busy !== null || !view.canDecide} onClick={() => patch({ action: "test_inquiry" }, "Test inquiry received. Ozzy's draft is in Needs your approval.")}
            className={cn("spellbar__cta inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-6 font-semibold disabled:opacity-60", FOCUS)}>
            <Send className="size-4" />Send a test inquiry
          </button>
          {handledTest && <p className="text-sm text-muted-foreground">Your last test reply was handled already. You can send another, or open your desk.</p>}
        </div>
      )}

      {(sending || testItem) && (
        <ol className="space-y-4" aria-live="polite">
          <li className="studio-rise">
            <p className={cn("mb-2 flex items-center gap-2", KICKER)}><Inbox aria-hidden className="size-3.5" />Inquiry arrived</p>
            <div className="rounded-2xl border border-border bg-muted p-4 text-sm">
              <p className="font-medium">{testItem?.opportunity?.name ?? String(preview.name)}<span className="ml-2 rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase leading-tight">test</span></p>
              <p className="mt-1 text-muted-foreground">{testItem?.opportunity?.message ?? String(preview.message)}</p>
            </div>
          </li>
          {sending && (
            <li role="status" className="studio-rise flex items-center gap-3 text-sm" style={{ "--rise-delay": "200ms" } as React.CSSProperties}>
              <Loader2 className="size-4 animate-spin text-[var(--studio-gold)]" />Ozzy is drafting a reply from your business brief…
            </li>
          )}
          {testItem && (
            <li className="studio-rise space-y-2" style={{ "--rise-delay": "250ms" } as React.CSSProperties}>
              <p className={cn("flex items-center gap-2", KICKER)}><span aria-hidden className="size-2 rounded-full bg-amber-300" />Needs your approval</p>
              <ApprovalCard item={testItem} canDecide={view.canDecide} paused={view.paused} onDone={refresh} />
            </li>
          )}
        </ol>
      )}

      <MilestoneLine minutes={ob.minutes} />

      {(testItem || handledTest || ob.hasTestAction) && (
        <div className="flex justify-end">
          <button type="button" onClick={onDesk} className={cn("spellbar__cta inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-6 font-semibold", FOCUS)}>Open my desk<ArrowRight className="size-4" /></button>
        </div>
      )}
    </div>
  );
}

/** The 30-minute target as a calm line from real milestone timestamps (milestoneMinutes). Not a countdown. */
export function MilestoneLine({ minutes: m }: { minutes: MilestoneMinutes }) {
  const marks = [
    { label: "Brief confirmed", at: m.toBrief },
    { label: "First test reply", at: m.toFirstTest },
    { label: "First live reply", at: m.toFirstLive },
  ].filter((x): x is { label: string; at: number } => x.at !== null);
  const first = [m.toFirstTest, m.toFirstLive].filter((x): x is number => x !== null);
  const firstAt = first.length ? Math.min(...first) : null;
  const pos = (x: number) => `${Math.min(100, (x / 30) * 100)}%`;
  const fmt = (x: number) => (x >= 120 ? `${Math.round(x / 60)} h` : `${Math.round(x)} min`);
  const end = marks.length ? Math.max(...marks.map((x) => x.at)) : 0;
  return (
    <figure className="space-y-3 rounded-2xl border border-border p-4">
      <figcaption className="text-sm">
        {m.firstActionWithin30 === true ? <>First action <b>{fmt(firstAt!)}</b> after you signed up, inside the 30-minute target.</>
          : m.firstActionWithin30 === false ? <>First action {fmt(firstAt!)} after you signed up. The target is 30 minutes.</>
          : <>Target: Ozzy&apos;s first reply within 30 minutes of signing up.</>}
      </figcaption>
      {marks.length > 0 && (
        <div aria-hidden className="relative h-10">
          <div className="absolute inset-x-0 top-3 h-1 rounded-full bg-muted" />
          <div className="absolute left-0 top-3 h-1 rounded-full bg-[var(--studio-gold)] motion-safe:transition-[width] motion-safe:duration-700" style={{ width: pos(end) }} />
          {marks.map((x) => (
            <span key={x.label} className="absolute top-1.5 -translate-x-1/2" style={{ left: pos(x.at) }}>
              <span className="block size-4 rounded-full border-2 border-[var(--studio-gold)] bg-[var(--studio-ink)]" />
            </span>
          ))}
          <span className="absolute right-0 top-6 font-mono text-[10px] text-muted-foreground">30 min</span>
          <span className="absolute left-0 top-6 font-mono text-[10px] text-muted-foreground">Sign-up</span>
        </div>
      )}
      {marks.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {marks.map((x) => <li key={x.label}>{x.label}: {fmt(x.at)}</li>)}
        </ul>
      )}
    </figure>
  );
}

/** Ozzy's pose and one line, from real state only. */
function moodFor(step: SetupStep, view: GrowthView, d: BriefDraft, busy: string | null): OzzyMood {
  const ob = view.onboarding;
  const p = ob.proposal;
  if (step === "site") return busy === "site" ? { form: "explorer", expression: "focused", motion: "summon", line: "Opening your site…" } : { form: "classic", expression: "happy", motion: "wave", line: "Paste your website and I'll learn your business." };
  if (step === "reading") {
    if (ob.status === "failed") return { form: "classic", expression: "confused", motion: "think", line: "That site wouldn't open for me. Let's do it together." };
    if (ob.status === "ready") return { form: "joyful", expression: "excited", motion: "celebrate", line: "Done! Here's what I learned." };
    const k = p ? [p.businessName, p.offers[0], p.buyer, p.serviceArea, p.hours].filter(Boolean).length + p.facts.length + p.proof.length : 0;
    return { form: "explorer", expression: "focused", motion: "scan", line: k ? `Found ${k} thing${k === 1 ? "" : "s"} so far…` : `Reading ${hostOf(ob.siteUrl) || "your site"}…` };
  }
  if (step === "dna") {
    const gaps = [d.offer, d.buyer, d.area || d.zips, d.hours].filter((x) => !x.trim()).length;
    return { form: "classic", expression: "happy", motion: "nod", line: gaps ? `${gaps} thing${gaps === 1 ? "" : "s"} your site didn't say. Add ${gaps === 1 ? "it" : "them"}?` : "Tap anything I got wrong." };
  }
  if (step === "win") return d.success ? { form: "joyful", expression: "happy", motion: "nod", line: `Got it: ${SUCCESS_LABELS[d.success as keyof typeof SUCCESS_LABELS].toLowerCase()}.` } : { form: "classic", expression: "neutral", motion: "think", line: "What does a good week look like?" };
  if (step === "connect") {
    const c = view.proof.channels.filter((x) => x.state === "connected").length;
    return { form: "developer", expression: "happy", motion: "idle", line: c ? `${c} tool${c === 1 ? "" : "s"} connected.` : "Show me where inquiries arrive." };
  }
  if (busy === "test_inquiry") return { form: "developer", expression: "focused", motion: "type", line: "Drafting a reply…" };
  if (view.needsApproval.some((i) => i.opportunity?.mode === "test")) return { form: "creator", expression: "excited", motion: "celebrate", line: "My draft is ready. Your call." };
  return { form: "classic", expression: "happy", motion: "idle", line: "Send me a test inquiry and watch." };
}
