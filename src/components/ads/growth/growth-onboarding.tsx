"use client";
/* eslint-disable @next/next/no-img-element -- presigned bucket URLs and the logo redirect */
// Get-started for /ads/growth, Pomelli-style: Ozzy asks nothing, shows the owner THEIR business, then what he made for it.
//   welcome (3 calm cards + the URL spell field) -> reading (real things land: logo, colours, photos, facts) -> Business DNA
//   (growth-dna.tsx: one card in their own brand, ONE "Looks good") -> first moves (growth-moves.tsx) -> desk.
// Same API: PATCH /api/ads/growth {site | reread | brief(confirm) | test_inquiry | policy}. Ozzy's pose and line come only
// from real state (view + in-flight request), never from timers. No numbered wizard, no required fields.
import { useEffect, useState } from "react";
import { Dna, Loader2, Mail, RotateCcw, Sparkles, WandSparkles } from "lucide-react";
import { useSpell } from "@/components/studio/studio-spell";
import type { OzzyMood } from "@/components/testimonials/ozzy-perch";
import { isValidSiteUrl } from "@/lib/ads/url-submit";
import type { MilestoneMinutes } from "@/lib/owner-growth/onboarding";
import type { GrowthView } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";
import { BrandFonts, DnaCard, PageHead, TILE, hostOf, useBrandLook } from "./growth-dna";
import { FOCUS, GrowthOzzy, type Patch } from "./growth-items";

export type SetupStep = "welcome" | "reading" | "dna";

export function initialStep(view: GrowthView): SetupStep {
  const ob = view.onboarding;
  if (ob.status === "ready") return "dna";
  if (ob.status === "reading" || ob.status === "failed") return "reading";
  return "welcome";
}

export function GrowthOnboarding({ view, patch, busy, refresh, onConfirmed, start }: { view: GrowthView; patch: Patch; busy: string | null; refresh: () => Promise<void>; onConfirmed: () => void; start?: SetupStep }) {
  const ob = view.onboarding;
  const [step, setStep] = useState<SetupStep>(start ?? initialStep(view));
  // Poll while the engine reads the site.
  useEffect(() => {
    if (ob.status !== "reading") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const schedule = () => {
      if (cancelled || tries >= 60) return;
      const delay = tries < 15 ? 4000 : tries < 35 ? 8000 : 15_000;
      timer = setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState === "visible") {
          tries++;
          await refresh();
        }
        schedule();
      }, delay);
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [ob.status, refresh]);
  const go = (s: SetupStep) => { setStep(s); window.scrollTo({ top: 0, behavior: "smooth" }); };

  return (
    <section aria-labelledby="stage-title" className={cn("mx-auto w-full px-4 pb-20 pt-10 sm:px-6 sm:pt-14", step === "dna" ? "max-w-6xl" : "max-w-5xl")}>
      <div key={step} className="studio-rise">
        {step === "welcome" && <Welcome view={view} patch={patch} busy={busy} onRead={() => go("reading")} onManual={() => go("dna")} />}
        {step === "reading" && <Reading view={view} patch={patch} busy={busy} onNext={() => go("dna")} onRetry={() => go("welcome")} />}
        {step === "dna" && (
          <div className="space-y-10">
            <PageHead icon={Dna} title="Your Business DNA" sub={<>Here&apos;s {hostOf(ob.siteUrl) || "your business"} as Ozzy read it. He uses this in every reply and ad.<br className="hidden sm:inline" /> Tap the pencil on anything to change it.</>} />
            {ob.status === "reading" && <p role="status" className="text-center text-sm text-muted-foreground">Still reading your site. More lands here as Ozzy finds it.</p>}
            <DnaCard view={view} patch={patch} busy={busy} onConfirmed={onConfirmed} />
          </div>
        )}
      </div>
    </section>
  );
}

const PROMISE = [
  { icon: Dna, title: "Read your business", text: "Ozzy reads your website and shows you your brand: logo, colours, photos, what you sell." },
  { icon: Sparkles, title: "See Ozzy's first moves", text: "Real things made for you: a reply to an inquiry, your ads, a follow-up in your voice." },
  { icon: Mail, title: "Ozzy does the work", text: "He answers and follows up. Nothing goes out until you say OK." },
];

function Welcome({ view, patch, busy, onRead, onManual }: { view: GrowthView; patch: Patch; busy: string | null; onRead: () => void; onManual: () => void }) {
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
      setError(url.trim() ? "That doesn't look like a website yet. Try yourbusiness.com" : "Paste your website to begin, like yourbusiness.com");
      setState("invalid"); setSpell("invalid");
      return;
    }
    setState("cast"); setSpell("cast");
    const ok = await patch({ action: "site", url }, "Reading your website.");
    if (ok) onRead(); else { setState("valid"); setSpell("valid"); }
  };
  const mood: OzzyMood = busy === "site" ? { form: "explorer", expression: "focused", motion: "summon", line: "Opening your site…" } : { form: "classic", expression: "happy", motion: "wave", line: "G'day! Show me your website." };
  return (
    <div className="space-y-8 sm:space-y-12">
      <PageHead icon={WandSparkles} title="Meet Ozzy, your growth hand" sub="He reads your business, shows you what he'd do first, then does it with your OK." />
      <ol className="grid gap-3 sm:grid-cols-3 sm:gap-4">
        {PROMISE.map((x, i) => (
          <li key={x.title} className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1 rounded-3xl border border-border bg-card p-4 text-card-foreground sm:flex sm:flex-col sm:gap-4 sm:rounded-[2rem] sm:px-6 sm:py-7 sm:text-center">
            <span aria-hidden className="hidden size-7 items-center justify-center rounded-full border border-border font-mono text-xs text-muted-foreground sm:flex">{i + 1}</span>
            <span aria-hidden className="row-span-2 flex size-14 items-center justify-center rounded-2xl bg-[var(--studio-gold)] text-[var(--studio-gold-ink)] sm:order-2 sm:size-20 sm:rounded-3xl"><x.icon className="size-6 sm:size-8" /></span>
            <h2 className="font-display text-xl italic leading-tight sm:order-1 sm:text-2xl"><span className="sr-only">{i + 1}. </span>{x.title}</h2>
            <p className="text-sm leading-relaxed text-muted-foreground sm:order-3">{x.text}</p>
          </li>
        ))}
      </ol>
      <div className="mx-auto max-w-2xl">
        <GrowthOzzy mood={mood} size={104} className="relative z-10 -mb-[12px] ml-3" />
        <form onSubmit={submit} noValidate>
          <div className="spellbar flex flex-col gap-2 text-left sm:flex-row" data-state={state}>
            <label htmlFor="growth-url" className="sr-only">Your business website</label>
            <input id="growth-url" value={url} onChange={(e) => change(e.target.value)} onFocus={() => !url && setSpell("typing")} onBlur={() => !url && setSpell("idle")}
              placeholder="yourbusiness.com" aria-invalid={state === "invalid"} aria-describedby="growth-url-error" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} enterKeyHint="go"
              className="h-14 min-w-0 flex-1 rounded-2xl bg-transparent px-4 text-lg text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring placeholder:text-muted-foreground/70 sm:px-5" />
            <button type="submit" disabled={state === "cast" || busy !== null || !view.canDecide} className="spellbar__cta inline-flex h-14 items-center justify-center gap-2 rounded-full px-7 text-base font-semibold leading-tight disabled:opacity-90">
              {state === "cast" || busy === "site" ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
              {state === "cast" ? "Opening your site…" : "Let's go"}
            </button>
          </div>
          <p id="growth-url-error" role="alert" className="mt-3 min-h-5 text-sm text-red-300">{error}</p>
        </form>
        {!view.canDecide && <p className="text-center text-sm text-muted-foreground">Only the owner or an admin can set this up.</p>}
        <p className="text-center">
          <button type="button" onClick={onManual} className={cn("min-h-11 rounded px-2 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground", FOCUS)}>No website? Tell Ozzy about your business instead</button>
        </p>
      </div>
    </div>
  );
}

function Pending({ what, waiting }: { what: string; waiting: boolean }) {
  return <p className="flex items-center gap-2 text-sm text-muted-foreground"><span aria-hidden className="studio-dot size-2 rounded-full bg-[var(--studio-gold)]" />{waiting ? `Looking for ${what}…` : `No ${what} found.`}</p>;
}

/** Things land as the engine finds them: logo, colours, photos, then facts. Every state is real (view.onboarding). */
function Reading({ view, patch, busy, onNext, onRetry }: { view: GrowthView; patch: Patch; busy: string | null; onNext: () => void; onRetry: () => void }) {
  const ob = view.onboarding;
  const p = ob.proposal;
  const brand = ob.brand ?? null;
  const look = useBrandLook(view);
  const { setSpell } = useSpell();
  useEffect(() => { setSpell(ob.status === "reading" ? "cast" : "idle"); return () => setSpell("idle"); }, [ob.status, setSpell]);
  const host = hostOf(ob.siteUrl) || "your website";
  const facts = p ? [p.offers[0] && { k: "What you sell", t: p.offers[0].text }, p.buyer && { k: "Who it's for", t: p.buyer.text },
    ...p.proof.slice(0, 2).map((x) => ({ k: "Proof", t: x.text })), ...p.facts.slice(0, 4).map((x) => ({ k: "Fact", t: x.text }))].filter(Boolean) as { k: string; t: string }[] : [];
  const waiting = ob.status === "reading";
  const mood: OzzyMood = ob.status === "failed" ? { form: "classic", expression: "confused", motion: "think", line: "That site wouldn't open for me." }
    : ob.status === "ready" ? { form: "joyful", expression: "excited", motion: "celebrate", line: "Done! Have a look." }
    : { form: "explorer", expression: "focused", motion: "scan", line: `Reading ${host}…` };
  return (
    <div className="space-y-10">
      <BrandFonts families={look.families} />
      <PageHead icon={Dna} title={ob.status === "ready" ? `I've read ${host}` : ob.status === "failed" ? "I couldn't read that site" : `Reading ${host}`}
        sub={ob.status === "failed" ? `${ob.message ?? ""} Try another address, or tell Ozzy about your business yourself.` : ob.message ?? "Here's what I've found."} />
      <div className="mx-auto max-w-4xl">
        <GrowthOzzy mood={mood} size={96} className="relative z-10 -mb-[12px] ml-4" />
        <div className="grid gap-3 rounded-[2rem] border border-border bg-card p-3 text-card-foreground sm:grid-cols-2 sm:p-4" aria-live="polite">
          <div className={TILE}>
            <p className="text-sm font-medium text-muted-foreground">Name and logo</p>
            <div className="mt-3 flex items-center gap-4">
              {look.logoUrl && <img src={look.logoUrl} alt="" className="studio-rise size-16 rounded-2xl bg-[var(--logo-plate)] object-contain p-2" />}
              {brand?.name || p?.businessName ? <p className="studio-rise text-2xl leading-tight" style={{ fontFamily: look.heading }}>{brand?.name || p?.businessName?.text}</p> : <Pending what="your name" waiting={waiting} />}
            </div>
          </div>
          <div className={TILE}>
            <p className="text-sm font-medium text-muted-foreground">Colours</p>
            {brand?.colors.length ? (
              <ul className="mt-3 flex flex-wrap gap-3">
                {brand.colors.map((c, i) => <li key={c.hex} className="studio-rise" style={{ "--rise-delay": `${i * 90}ms` } as React.CSSProperties}><span className="block size-11 rounded-full border border-foreground/20" style={{ background: c.hex }} /><span className="sr-only">{c.hex}</span></li>)}
              </ul>
            ) : <div className="mt-3"><Pending what="your colours" waiting={waiting} /></div>}
          </div>
          <div className={cn(TILE, "sm:col-span-2")}>
            <p className="text-sm font-medium text-muted-foreground">Images</p>
            {brand?.photos.length ? (
              <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
                {brand.photos.map((ph, i) => <li key={ph.url} className="studio-rise overflow-hidden rounded-xl" style={{ "--rise-delay": `${i * 90}ms` } as React.CSSProperties}><img src={ph.url} alt="" className="aspect-square w-full object-cover" /></li>)}
              </ul>
            ) : <div className="mt-3"><Pending what="your photos" waiting={waiting} /></div>}
          </div>
          <div className={cn(TILE, "sm:col-span-2")}>
            <p className="text-sm font-medium text-muted-foreground">What Ozzy learned</p>
            {facts.length ? (
              <ul className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                {facts.map((f, i) => (
                  <li key={f.k + f.t} className="studio-rise text-sm" style={{ "--rise-delay": `${i * 90}ms` } as React.CSSProperties}>
                    <span className="block text-xs text-muted-foreground">{f.k}</span><span className="line-clamp-2">{f.t}</span>
                  </li>
                ))}
              </ul>
            ) : <div className="mt-3"><Pending what="facts about your business" waiting={waiting} /></div>}
          </div>
        </div>
      </div>
      <div className="mx-auto flex max-w-4xl flex-col-reverse items-stretch gap-3 sm:flex-row sm:items-center sm:justify-end">
        {ob.status === "failed" && <>
          <button type="button" onClick={onRetry} className={cn("min-h-12 rounded-full px-5 text-sm leading-tight text-muted-foreground hover:text-foreground", FOCUS)}>Try another address</button>
          <button type="button" disabled={busy !== null || !view.canDecide} onClick={() => patch({ action: "reread" }, "Reading your website again.")}
            className={cn("inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-border px-6 text-sm leading-tight hover:bg-muted disabled:opacity-60", FOCUS)}>{busy === "reread" ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <RotateCcw aria-hidden className="size-4" />}Read it again</button>
        </>}
        {ob.status !== "ready" && <button type="button" onClick={onNext} className={cn(ob.status === "failed" ? "spellbar__cta font-semibold" : "text-muted-foreground hover:text-foreground", "min-h-12 rounded-full px-6 text-sm leading-tight", FOCUS)}>{ob.status === "failed" ? "Tell Ozzy myself" : "Skip ahead"}</button>}
        {ob.status === "ready" && <button type="button" onClick={onNext} className={cn("spellbar__cta inline-flex min-h-12 items-center justify-center rounded-full px-8 text-base font-semibold leading-tight", FOCUS)}>See my Business DNA</button>}
      </div>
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

