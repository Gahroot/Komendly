"use client";
/* ui-design: keep eyebrow — DESIGN.md Studio: Geist Mono kickers label each fact tile */
/* eslint-disable @next/next/no-img-element -- presigned bucket URLs and the logo redirect; next/image can't optimise them */
// "Business DNA": a moodboard of what Ozzy learned from the website. Every tile is real data: the brief proposal
// (proposeBrief, src/lib/owner-growth/onboarding.ts) and what BrandProfile already stores (logo, colours, photos via
// GrowthView.onboarding.brand). Tap a tile to edit it inline. Model summaries are marked "Our guess"; facts the site didn't
// give are dashed "Add this" tiles; anything we have no data for (logo, colours, photos) is left out, never invented.
import { useState } from "react";
import { Check, ExternalLink, Pencil, Plus, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ProposalItem } from "@/lib/owner-growth/onboarding";
import type { GrowthView } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";
import { FOCUS, KICKER } from "./growth-items";

export interface BriefDraft { name: string; offer: string; buyer: string; area: string; zips: string; hours: string; capacity: string; success: string; keep: Record<string, boolean> }
type SetDraft = (p: Partial<BriefDraft>) => void;

export const zipsOf = (s: string) => s.split(/[\n,\s]+/).map((x) => x.trim()).filter((z) => /^\d{5}$/.test(z));
const hostOf = (u: string) => { try { return new URL(u.includes("://") ? u : `https://${u}`).hostname.replace(/^www\./, ""); } catch { return u; } };

function Guess() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--studio-violet-soft)]/70 px-2 py-0.5 font-mono text-[10px] uppercase leading-tight tracking-wide text-[var(--studio-violet-soft)]">
      <Sparkles aria-hidden className="size-3" />Our guess
    </span>
  );
}
function SourceLink({ url }: { url: string | null }) {
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" className={cn("inline-flex min-h-6 items-center gap-1 rounded text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground", FOCUS)}>
      {hostOf(url)}<ExternalLink aria-hidden className="size-3" /><span className="sr-only">(source, opens in a new tab)</span>
    </a>
  );
}

const TILE = "relative flex min-w-0 flex-col gap-2 rounded-2xl border bg-card p-4 text-card-foreground";

/** One editable fact. Empty = a dashed "Add" tile; tap = inline editor. */
function FactTile({ id, label, value, display, onChange, item, placeholder, multiline, big, hint, className, style, children, editor }: {
  id: string; label: string; value: string; /** What the tile shows when it differs from the edited value. */ display?: string; onChange: (v: string) => void; item?: ProposalItem | null; placeholder: string; multiline?: boolean; big?: boolean; hint?: string;
  className?: string; style?: React.CSSProperties; children?: React.ReactNode; editor?: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const assumed = Boolean(item?.assumed && value === item.text);
  const sourced = item && value === item.text ? item.sourceUrl : null;
  if (editing) {
    return (
      <form className={cn(TILE, "border-[var(--studio-gold)]/60", className)} style={style} onSubmit={(e) => { e.preventDefault(); setEditing(false); }}>
        <Label htmlFor={id} className={KICKER}>{label}</Label>
        {multiline
          ? <Textarea id={id} autoFocus rows={3} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
          : <Input id={id} autoFocus value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}
        {editor}
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        <Button type="submit" size="sm" className="min-h-10 self-start"><Check className="size-4" />Done</Button>
      </form>
    );
  }
  const shown = display ?? value;
  if (!shown.trim()) {
    return (
      <button type="button" onClick={() => setEditing(true)} className={cn(TILE, "items-start justify-center border-dashed border-[var(--studio-gold)]/45 bg-transparent text-left transition-colors duration-150 hover:bg-card", FOCUS, className)} style={style}>
        <span className={KICKER}>{label}</span>
        <span className="inline-flex items-center gap-2 font-medium text-[var(--studio-gold)]"><Plus aria-hidden className="size-4" />Add this</span>
        <span className="text-xs text-muted-foreground">{hint ?? "Your site didn't say."}</span>
      </button>
    );
  }
  return (
    <div className={cn(TILE, assumed ? "border-[var(--studio-violet-soft)]/40" : "border-border", className)} style={style}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={KICKER}>{label}</span>
        {assumed && <Guess />}
        <span className="ml-auto"><SourceLink url={sourced} /></span>
      </div>
      <button type="button" onClick={() => setEditing(true)} aria-label={`Edit ${label.toLowerCase()}: ${shown}`}
        className={cn("group -mx-1 flex items-start gap-2 rounded-lg px-1 text-left transition-colors duration-150 hover:bg-muted", FOCUS)}>
        <span className={cn("min-w-0 flex-1 break-words", big ? "font-display text-2xl leading-tight sm:text-3xl" : "text-base leading-snug")}>{shown}</span>
        <Pencil aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground transition-colors duration-150 group-hover:text-foreground" />
      </button>
      {children}
    </div>
  );
}

function KeepList({ title, items, keep, set }: { title: string; items: ProposalItem[]; keep: Record<string, boolean>; set: SetDraft }) {
  return (
    <fieldset className={cn(TILE, "border-border")}>
      <legend className="sr-only">{title}</legend>
      <p aria-hidden className={KICKER}>{title}</p>
      <ul className="space-y-1">
        {items.map((f) => (
          <li key={f.text} className="flex items-start gap-3 rounded-lg py-1">
            <input id={`keep-${f.field}-${f.text.slice(0, 40)}`} type="checkbox" className="mt-1 size-4 shrink-0" checked={keep[f.text] !== false} onChange={(e) => set({ keep: { ...keep, [f.text]: e.target.checked } })} />
            <span className="min-w-0 flex-1 space-y-0.5">
              <label htmlFor={`keep-${f.field}-${f.text.slice(0, 40)}`} className={cn("block text-sm leading-snug", keep[f.text] === false && "text-muted-foreground line-through")}>{f.text}</label>
              <SourceLink url={f.sourceUrl} />
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Untick anything wrong. Ozzy only says what&apos;s ticked.</p>
    </fieldset>
  );
}

export function DnaBoard({ view, draft, set }: { view: GrowthView; draft: BriefDraft; set: SetDraft }) {
  const p = view.onboarding.proposal;
  const brand = view.onboarding.brand ?? null;
  const site = view.onboarding.siteUrl;
  const offerItem = p?.offers.find((o) => o.text === draft.offer) ?? null;
  const zipList = zipsOf(draft.zips);
  const rise = (i: number) => ({ "--rise-delay": `${i * 70}ms` } as React.CSSProperties);
  return (
    <div className="grid grid-flow-dense grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
      {/* Identity: name (+ logo only when the brand kit has one) */}
      <FactTile id="dna-name" label="Business" value={draft.name} onChange={(v) => set({ name: v })} item={p?.businessName} placeholder="Acme Plumbing"
        className="studio-rise sm:col-span-2 lg:col-span-2" style={rise(0)} big hint="How Ozzy signs your replies.">
        {brand?.logoUrl && <img src={brand.logoUrl} alt={`${draft.name || "Your"} logo`} className="mt-1 h-14 w-auto max-w-[60%] self-start rounded-lg bg-foreground object-contain p-2" />}
        {site && <SourceLink url={site} />}
      </FactTile>

      <FactTile id="dna-offer" label="The one offer Ozzy leads with" value={draft.offer} onChange={(v) => set({ offer: v })} item={offerItem} placeholder="Drain cleaning and repair"
        className="studio-rise sm:col-span-2 lg:col-span-4" style={rise(1)} big multiline hint="Pick one. Ozzy leads every reply with it.">
        {p && p.offers.length > 1 && (
          <div className="flex flex-wrap gap-2 pt-1" role="radiogroup" aria-label="Other offers from your site">
            {p.offers.map((o) => (
              <button key={o.text} type="button" role="radio" aria-checked={draft.offer === o.text} onClick={() => set({ offer: o.text })} className={cn("spell-chip min-h-10 max-w-full truncate rounded-full px-3 text-left text-xs leading-tight", FOCUS)}>{o.text.slice(0, 70)}</button>
            ))}
          </div>
        )}
      </FactTile>

      {brand && brand.colors.length > 0 && (
        <div className={cn(TILE, "studio-rise border-border lg:col-span-2")} style={rise(2)}>
          <p className={KICKER}>Your colours</p>
          <ul className="grid grid-cols-3 gap-2">
            {brand.colors.map((c) => (
              <li key={c.hex} className="space-y-1">
                <span aria-hidden className="block h-12 rounded-lg border border-foreground/25" style={{ background: c.hex }} />
                <span className="block font-mono text-[11px] leading-tight">{c.hex}</span>
                <span className="block text-[11px] leading-tight text-muted-foreground">{c.role}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <FactTile id="dna-buyer" label="Who it's for" value={draft.buyer} onChange={(v) => set({ buyer: v })} item={p?.buyer} placeholder="Homeowners in older houses" multiline
        className="studio-rise lg:col-span-2" style={rise(3)} hint="Who your best customers are." />

      <FactTile id="dna-hours" label="Hours" value={draft.hours} onChange={(v) => set({ hours: v })} item={p?.hours} placeholder="Mon–Fri 8am–6pm"
        className="studio-rise lg:col-span-2" style={rise(4)} hint="Ozzy never promises a slot; this just sets expectations." />

      {brand && brand.photos.length > 0 && (
        <div className={cn(TILE, "studio-rise border-border sm:col-span-2 lg:col-span-3")} style={rise(5)}>
          <p className={KICKER}>From your website</p>
          <ul className="grid grid-cols-3 gap-2">
            {brand.photos.slice(0, 6).map((ph, i) => (
              <li key={ph.url} className={cn("overflow-hidden rounded-xl bg-muted", i === 0 && brand.photos.length > 2 ? "col-span-2 row-span-2" : "")}>
                <img src={ph.url} alt={`${ph.kind === "product" ? "Product" : "Photo"} ${i + 1} from your website`} loading="lazy" className="aspect-square size-full object-cover" />
              </li>
            ))}
          </ul>
        </div>
      )}

      <FactTile id="dna-area" label="Where you serve (optional)" value={draft.area} display={draft.area || (zipList.length ? `${zipList.length} ZIP code${zipList.length === 1 ? "" : "s"}` : "")}
        onChange={(v) => set({ area: v })} item={p?.serviceArea} placeholder="Austin and Round Rock" className="studio-rise sm:col-span-2 lg:col-span-3" style={rise(6)}
        hint="Only for local businesses. Leave it empty if you sell online or work anywhere."
        editor={<div className="space-y-1"><Label htmlFor="dna-zips" className={KICKER}>Service ZIP codes</Label><Input id="dna-zips" inputMode="numeric" value={draft.zips} onChange={(e) => set({ zips: e.target.value })} placeholder="78701, 78702" /></div>}>
        {zipList.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Service ZIP codes">
            {zipList.slice(0, 24).map((z) => <li key={z} className="rounded-full border border-border px-2.5 py-1 font-mono text-xs leading-tight tabular-nums">{z}</li>)}
            {zipList.length > 24 && <li className="px-1 py-1 text-xs text-muted-foreground">+{zipList.length - 24} more</li>}
          </ul>
        )}
        {p && p.zips.length > 0 && !p.serviceArea && <p className="text-xs text-muted-foreground">ZIPs seen on your site. Check they&apos;re the ones you serve.</p>}
      </FactTile>

      {p && p.proof.length > 0 && <div className="studio-rise sm:col-span-2 lg:col-span-3" style={rise(7)}><KeepList title="Proof from your site" items={p.proof} keep={draft.keep} set={set} /></div>}
      {p && p.facts.length > 0 && <div className="studio-rise sm:col-span-2 lg:col-span-3" style={rise(8)}><KeepList title="Facts Ozzy may use" items={p.facts} keep={draft.keep} set={set} /></div>}
    </div>
  );
}
