"use client";
/* eslint-disable @next/next/no-img-element -- presigned bucket URLs and the logo redirect; next/image can't optimise them */
// "Your Business DNA" (Pomelli-style): one calm card that shows the business back to the owner in ITS OWN brand: name in
// their heading font (Google Fonts by family name, graceful fallback), logo, font specimens, colour swatches, photos, what
// they sell, who it's for, their voice and real quotes. Nothing is required: business type and the win are inferred
// (src/lib/owner-growth/dna.ts); a pencil edits any text inline; "Looks good" confirms a brief that always validates.
import { useState } from "react";
import { Check, ExternalLink, Link2, Loader2, Pencil } from "lucide-react";
import { BUSINESS_TYPES } from "@/lib/owner-growth/contracts";
import {
  BUSINESS_TYPE_LABELS, DEFAULT_WIN, brandTheme, briefFromDna, clipWords, googleFontHref, voiceChips, winChoices, winText,
  type BrandTheme, type BusinessType, type DnaEdits, type SuccessDefinition,
} from "@/lib/owner-growth/dna";
import type { GrowthView } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";
import { FOCUS, type Patch } from "./growth-items";

export const hostOf = (u: string | null | undefined) => { if (!u) return ""; try { return new URL(u.includes("://") ? u : `https://${u}`).hostname.replace(/^www\./, ""); } catch { return u; } };

// ---------- the business's own brand (fonts, colours) ----------
export interface BrandLook { theme: BrandTheme; heading: string; body: string; headingName: string | null; bodyName: string | null; families: string[]; logoUrl: string | null; name: string }

export function useBrandLook(view: GrowthView): BrandLook {
  const brand = view.onboarding.brand ?? null;
  const fonts = brand?.fonts ?? [];
  const headingName = fonts.find((f) => f.role === "heading")?.family ?? fonts[0]?.family ?? null;
  const bodyName = fonts.find((f) => f.role === "body")?.family ?? (fonts.length > 1 ? fonts[1]!.family : null);
  return {
    theme: brandTheme(brand?.colors ?? []),
    heading: `${headingName ? `"${headingName}", ` : ""}var(--font-fraunces), Georgia, serif`,
    body: `${bodyName ? `"${bodyName}", ` : ""}var(--font-geist-sans), system-ui, sans-serif`,
    headingName, bodyName, families: [...new Set([headingName, bodyName].filter((x): x is string => Boolean(x)))],
    logoUrl: brand?.logoUrl ?? null,
    name: view.brief.businessName || brand?.name || view.onboarding.proposal?.businessName?.text || view.businessName,
  };
}

/** One stylesheet per family so a family Google doesn't have can't stop the others; the fallback stack covers it. */
export function BrandFonts({ families }: { families: string[] }) {
  return <>{families.map((f) => <link key={f} rel="stylesheet" href={googleFontHref(f)} />)}</>;
}

// ---------- page frame shared by every screen (Pomelli rhythm: icon, italic serif title, one line) ----------
export function PageHead({ icon: Icon, title, sub, id = "stage-title" }: { icon: React.ComponentType<{ className?: string }>; title: string; sub?: React.ReactNode; id?: string }) {
  return (
    <header className="mx-auto max-w-2xl space-y-3 text-center">
      <Icon aria-hidden className="mx-auto size-6 text-[var(--studio-gold)]" />
      <h1 id={id} className="font-display text-4xl italic leading-[1.05] sm:text-5xl">{title}</h1>
      {sub && <p className="text-pretty text-muted-foreground">{sub}</p>}
    </header>
  );
}

export const TILE = "rounded-3xl border border-border/70 bg-[var(--studio-tile)] p-5 sm:p-6";
const LABEL = "text-sm font-medium text-muted-foreground";

/** Text with a pencil (visible on hover/focus, always on touch) that edits in place. Nothing here is required. */
function Editable({ label, value, onSave, multiline, className, children }: { label: string; value: string; onSave: (v: string) => void; multiline?: boolean; className?: string; children: React.ReactNode }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value);
  if (editing) {
    const id = `dna-${label.replace(/\W+/g, "-").toLowerCase()}`;
    return (
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); onSave(v.trim()); setEditing(false); }}>
        <label htmlFor={id} className="sr-only">{label}</label>
        {multiline
          ? <textarea id={id} autoFocus rows={4} value={v} onChange={(e) => setV(e.target.value)} className={cn("w-full rounded-xl border border-input bg-[var(--studio-ink)]/60 p-3 text-base leading-relaxed text-foreground", FOCUS)} />
          : <input id={id} autoFocus value={v} onChange={(e) => setV(e.target.value)} className={cn("h-12 w-full rounded-xl border border-input bg-[var(--studio-ink)]/60 px-3 text-base text-foreground", FOCUS)} />}
        <div className="flex gap-2">
          <button type="submit" className={cn("inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--studio-gold)] px-4 text-sm font-semibold leading-tight text-[var(--studio-gold-ink)]", FOCUS)}><Check aria-hidden className="size-4" />Done</button>
          <button type="button" onClick={() => { setV(value); setEditing(false); }} className={cn("min-h-10 rounded-full px-4 text-sm leading-tight text-muted-foreground hover:text-foreground", FOCUS)}>Cancel</button>
        </div>
      </form>
    );
  }
  return (
    <div className={cn("group relative", className)}>
      {children}
      <button type="button" onClick={() => { setV(value); setEditing(true); }} aria-label={`Edit ${label.toLowerCase()}`}
        className={cn("absolute -right-2 -top-2 flex size-10 items-center justify-center rounded-full bg-[var(--studio-ink)]/80 text-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100", FOCUS)}>
        <Pencil aria-hidden className="size-4" />
      </button>
    </div>
  );
}

export interface DnaValues { name: string; offer: string; buyer: string; type: BusinessType; success: SuccessDefinition }
export function dnaValues(view: GrowthView, e: DnaEdits): DnaValues {
  const b = view.brief;
  const brand = view.onboarding.brand ?? null;
  const p = view.onboarding.proposal;
  const inferred = b.businessType ?? brand?.inferred?.type ?? "professional_service";
  const type = e.type ?? inferred;
  return {
    name: e.name ?? (b.businessName || brand?.name || p?.businessName?.text || hostOf(view.onboarding.siteUrl)),
    offer: e.offer ?? (b.offer || brand?.offer || p?.offers[0]?.text || ""),
    buyer: e.buyer ?? (b.buyer || brand?.audience || p?.buyer?.text || ""),
    type,
    success: e.success ?? (e.type && e.type !== inferred ? DEFAULT_WIN[type] : b.successDefinition ?? DEFAULT_WIN[type]),
  };
}

/** The Business DNA card. `confirmed` = already saved once (button saves edits instead of confirming). */
export function DnaCard({ view, patch, busy, onConfirmed }: { view: GrowthView; patch: Patch; busy: string | null; onConfirmed?: () => void }) {
  const ob = view.onboarding;
  const brand = ob.brand ?? null;
  const look = useBrandLook(view);
  const [edits, setEdits] = useState<DnaEdits>({});
  const v = dnaValues(view, edits);
  const set = (x: DnaEdits) => setEdits((e) => ({ ...e, ...x }));
  const confirmed = ob.briefConfirmed;
  const dirty = Object.keys(edits).length > 0;
  const site = ob.siteUrl ?? brand?.url ?? null;
  const voice = voiceChips(brand?.voice);
  const quotes = brand?.quotes ?? [];
  const photos = brand?.photos ?? [];
  const colors = brand?.colors ?? [];
  const inferredType = view.brief.businessType ?? brand?.inferred?.type ?? "professional_service";

  const save = async () => {
    const brief = briefFromDna({ brief: view.brief, proposal: ob.proposal, edits: { ...edits, success: v.success, type: v.type }, inferred: inferredType, siteUrl: site, businessName: view.businessName });
    const ok = await patch({ action: "brief", confirm: !confirmed, notifyEmail: view.notifyEmail, brief }, confirmed ? "Saved." : "Got it. Here's what Ozzy would do first.");
    if (ok) { setEdits({}); onConfirmed?.(); }
  };

  return (
    <div className="space-y-8">
      <BrandFonts families={look.families} />
      <div className="rounded-[2rem] border border-border bg-card p-3 text-card-foreground shadow-2xl sm:p-5">
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-4">
          {/* Left column: who you are */}
          <div className="grid content-start gap-3 sm:grid-cols-2 lg:gap-4">
            <div className={cn(TILE, "sm:col-span-2")}>
              <Editable label="Business name" value={v.name} onSave={(x) => set({ name: x })}>
                <p className="break-words text-3xl leading-tight sm:text-4xl" style={{ fontFamily: look.heading }}>{v.name || "Your business"}</p>
              </Editable>
              {site && (
                <a href={site} target="_blank" rel="noreferrer noopener" className={cn("mt-3 inline-flex min-h-8 items-center gap-2 rounded text-sm text-muted-foreground hover:text-foreground", FOCUS)}>
                  <Link2 aria-hidden className="size-4" />{site.replace(/^https?:\/\//, "").replace(/\/$/, "")}<span className="sr-only">(opens in a new tab)</span>
                </a>
              )}
            </div>

            {look.logoUrl && (
              <div className={cn(TILE, "flex min-h-40 items-center justify-center")}>
                <img src={look.logoUrl} alt={`${v.name} logo`} className="max-h-24 w-auto max-w-full rounded-xl bg-[var(--logo-plate)] object-contain p-3" />
              </div>
            )}
            {look.families.length > 0 && (
              <div className={cn(TILE, !look.logoUrl && "sm:col-span-2")}>
                <p className={LABEL}>Fonts</p>
                <ul className="mt-3 flex flex-wrap items-end justify-around gap-4">
                  {[look.headingName, look.bodyName].filter((x, i, a): x is string => Boolean(x) && a.indexOf(x) === i).map((f) => (
                    <li key={f} className="text-center">
                      <span aria-hidden className="block text-5xl leading-none text-[var(--studio-gold)]" style={{ fontFamily: `"${f}", var(--font-fraunces), serif` }}>Aa</span>
                      <span className="mt-2 block text-xs">{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {colors.length > 0 && (
              <div className={cn(TILE, "sm:col-span-2")}>
                <p className={LABEL}>Colours</p>
                <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-4">
                  {colors.map((c) => (
                    <li key={c.hex} className="text-center">
                      <span aria-hidden className="mx-auto block size-14 rounded-full border border-foreground/20" style={{ background: c.hex }} />
                      <span className="mt-2 block font-mono text-xs tabular-nums">{c.hex.toLowerCase()}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className={cn(TILE, "border-transparent sm:col-span-2")} style={{ background: look.theme.primary, color: look.theme.primaryInk }}>
              <p className="text-sm font-medium opacity-80">What you sell</p>
              <Editable label="What you sell" value={v.offer} onSave={(x) => set({ offer: x })} multiline className="mt-2">
                <p className="text-pretty text-2xl italic leading-snug sm:text-[1.75rem]" style={{ fontFamily: look.heading }}>{v.offer ? clipWords(v.offer, 100) : "Tap the pencil to say what you sell."}</p>
              </Editable>
            </div>

            {voice.length > 0 && (
              <div className={TILE}>
                <p className={LABEL}>Tone of voice</p>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {voice.map((x) => <li key={x} className="rounded-lg border border-border px-3 py-1.5 text-sm leading-tight">{x}</li>)}
                </ul>
              </div>
            )}
            <div className={cn(TILE, voice.length === 0 && "sm:col-span-2")}>
              <p className={LABEL}>Who it&apos;s for</p>
              <Editable label="Who it's for" value={v.buyer} onSave={(x) => set({ buyer: x })} multiline className="mt-2">
                <p className="text-pretty pr-6 leading-relaxed" style={{ fontFamily: look.body }}>{v.buyer ? clipWords(v.buyer, 180) : "Tap the pencil to say who your best customers are."}</p>
              </Editable>
            </div>
          </div>

          {/* Right column: how you look, and what people say */}
          <div className="grid content-start gap-3 lg:gap-4">
            {photos.length > 0 && (
              <div className={TILE}>
                <p className={LABEL}>Images</p>
                <ul className="mt-3 grid grid-cols-3 gap-2">
                  {photos.slice(0, 6).map((ph, i) => (
                    <li key={ph.url} className={cn("overflow-hidden rounded-2xl bg-muted", i === 0 && photos.length >= 4 && "col-span-2 row-span-2")}>
                      <img src={ph.url} alt={`Image ${i + 1} from your website`} loading="lazy" className="aspect-square size-full object-cover" />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {quotes.length > 0 && (
              <div className={TILE}>
                <p className={LABEL}>What people say</p>
                <ul className="mt-3 space-y-4">
                  {quotes.map((q) => (
                    <li key={q.quote}>
                      <blockquote className="text-pretty leading-relaxed" style={{ fontFamily: look.body }}>&ldquo;{q.quote}&rdquo;</blockquote>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                        {q.attribution && <span>{q.attribution}</span>}
                        {q.sourceUrl && <a href={q.sourceUrl} target="_blank" rel="noreferrer noopener" className={cn("inline-flex min-h-6 items-center gap-1 rounded underline underline-offset-2 hover:text-foreground", FOCUS)}>{hostOf(q.sourceUrl)}<ExternalLink aria-hidden className="size-3" /><span className="sr-only">(source, opens in a new tab)</span></a>}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* What Ozzy inferred: one tap to change, never a question */}
          <div className={cn(TILE, "space-y-4 lg:col-span-2")}>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
              <p id="dna-type" className={cn(LABEL, "shrink-0")}>Business type</p>
              <div role="radiogroup" aria-labelledby="dna-type" className="flex flex-wrap gap-2">
                {BUSINESS_TYPES.map((t) => (
                  <button key={t} type="button" role="radio" aria-checked={v.type === t} onClick={() => set({ type: t, success: DEFAULT_WIN[t] })}
                    className={cn("spell-chip min-h-10 rounded-full px-4 text-sm leading-tight", FOCUS)}>{BUSINESS_TYPE_LABELS[t]}</button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
              <label htmlFor="dna-win" className={cn(LABEL, "shrink-0")}>Ozzy counts a win as</label>
              <select id="dna-win" value={v.success} onChange={(e) => set({ success: e.target.value as SuccessDefinition })}
                className={cn("min-h-10 w-full rounded-full border border-border bg-[var(--studio-ink)] px-4 text-sm leading-tight text-foreground sm:w-auto", FOCUS)}>
                {winChoices(v.type).map((s) => <option key={s} value={s}>{winText(s, v.type).replace(/^an? /, "").replace(/^./, (c) => c.toUpperCase())}</option>)}
              </select>
            </div>
            {brand?.inferred && !view.brief.businessType && !edits.type && <p className="text-xs text-muted-foreground">Ozzy guessed this from {brand.inferred.why}.</p>}
          </div>
        </div>

        <div className="flex flex-col items-stretch gap-3 px-2 pb-1 pt-5 sm:flex-row sm:items-center sm:justify-end sm:gap-6">
          <p className="text-sm text-muted-foreground sm:text-right">{confirmed ? (dirty ? "Ozzy uses your changes in every draft from now on." : "Ozzy uses this in every reply and ad.") : "Next, Ozzy uses your Business DNA to plan his first moves."}</p>
          {(!confirmed || dirty) && (
            <button type="button" onClick={save} disabled={busy !== null || !view.canDecide}
              className={cn("spellbar__cta inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-8 text-base font-semibold leading-tight disabled:opacity-60", FOCUS)}>
              {busy === "brief" && <Loader2 aria-hidden className="size-4 animate-spin" />}{confirmed ? "Save changes" : "Looks good"}
            </button>
          )}
        </div>
        {!view.canDecide && <p className="px-2 pb-2 text-right text-xs text-muted-foreground">Only the owner or an admin can confirm this.</p>}
      </div>
    </div>
  );
}
