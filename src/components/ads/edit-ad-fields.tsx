"use client";
/* eslint-disable @next/next/no-img-element -- presigned bucket URLs and local previews; next/image can't optimise them */
import { useRef } from "react";
import { ChevronDown, ImageOff, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { counter, type EditForm } from "@/lib/ads/edit-panel-logic";
import type { EditBrandPhoto, EditOptionsView, EditTheme } from "@/lib/ads/edit-view";

const CHIP = "flex cursor-pointer items-center gap-1.5 rounded-lg border bg-background px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-accent has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60";

function Counter({ text, limit }: { text: string; limit: number }) {
  const c = counter(text, limit);
  return <span className={`text-xs tabular-nums ${c.over ? "font-medium text-destructive" : "text-muted-foreground"}`}>{c.label}</span>;
}

type Patch = (change: Partial<EditForm>) => void;

/** Headline, body text and button text with live character counters. */
export function WordsFields({ form, limits, onChange }: { form: EditForm; limits: EditOptionsView["limits"]; onChange: Patch }) {
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="edit-headline">Headline</Label>
          <Counter text={form.headline} limit={limits.headline} />
        </div>
        <Input id="edit-headline" value={form.headline} onChange={(e) => onChange({ headline: e.target.value })} aria-describedby="edit-headline-count" autoComplete="off" />
        <span id="edit-headline-count" className="sr-only">{counter(form.headline, limits.headline).label} characters</span>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="edit-body">Body text</Label>
          <Counter text={form.body} limit={limits.body} />
        </div>
        <Textarea id="edit-body" rows={3} value={form.body} onChange={(e) => onChange({ body: e.target.value })} placeholder="Leave empty for none" />
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="edit-cta">Button text</Label>
          <Counter text={form.cta} limit={limits.cta} />
        </div>
        <Input id="edit-cta" value={form.cta} onChange={(e) => onChange({ cta: e.target.value })} placeholder="Leave empty for none" autoComplete="off" />
      </div>
    </div>
  );
}

/** Small radio chips with plain layout names. */
export function LayoutPicker({ layouts, current, value, onChange }: { layouts: EditOptionsView["layouts"]; current: string | null; value: string | null; onChange: (id: string) => void }) {
  const selected = value ?? current;
  return (
    <details className="group space-y-2 rounded-xl border p-3" open={Boolean(value) && value !== current}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <span>Try a different style <span className="font-normal text-muted-foreground">(now: {layouts.find((l) => l.id === current)?.name ?? "automatic"})</span></span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition group-open:rotate-180" aria-hidden />
      </summary>
      <div className="flex flex-wrap gap-1.5 pt-2">
        {layouts.map((l) => (
          <label key={l.id} className={CHIP}>
            <input type="radio" name="edit-layout" value={l.id} checked={selected === l.id} onChange={() => onChange(l.id)} className="sr-only" />
            <span>{l.name}</span>
            {l.photo && <span className="text-[10px] font-normal text-muted-foreground">needs a photo</span>}
            {l.id === current && <span className="text-[10px] font-normal text-muted-foreground">(now)</span>}
          </label>
        ))}
      </div>
      {!selected && <p className="text-xs text-muted-foreground">This ad uses an automatic style. Pick one to change it.</p>}
    </details>
  );
}

const THEMES: { id: EditTheme; label: string }[] = [
  { id: "page", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "accent", label: "Colour" },
];

/** Accent colour (native picker + brand swatches) and the three background choices. */
export function ColourFields({ accent, brandColors, theme, onAccent, onTheme }: {
  accent: string;
  brandColors: { hex: string; role: string }[];
  theme: EditTheme | null;
  onAccent: (hex: string) => void;
  onTheme: (t: EditTheme) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="edit-accent">Main colour</Label>
        <div className="flex flex-wrap items-center gap-2">
          <input id="edit-accent" type="color" value={accent.toLowerCase()} onChange={(e) => onAccent(e.target.value.toUpperCase())} className="h-9 w-12 cursor-pointer rounded-md border bg-transparent p-1 disabled:cursor-not-allowed" />
          <span className="text-xs tabular-nums text-muted-foreground">{accent.toUpperCase()}</span>
          {brandColors.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Your brand colours">
              {brandColors.map((c) => (
                <button key={c.hex} type="button" onClick={() => onAccent(c.hex)} aria-label={`Use brand colour ${c.hex}`} aria-pressed={c.hex === accent.toUpperCase()} title={`${c.role} ${c.hex}`}
                  className={`size-7 rounded-full border ring-offset-background transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed ${c.hex === accent.toUpperCase() ? "ring-2 ring-primary ring-offset-2" : ""}`}
                  style={{ backgroundColor: c.hex }} />
              ))}
            </div>
          )}
        </div>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Background</legend>
        <div className="flex flex-wrap gap-1.5">
          {THEMES.map((t) => (
            <label key={t.id} className={CHIP}>
              <input type="radio" name="edit-theme" value={t.id} checked={theme === t.id} onChange={() => onTheme(t.id)} className="sr-only" />
              {t.label}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

/** Show or hide the brand logo. */
export function LogoField({ show, available, onChange }: { show: boolean; available: boolean; onChange: (show: boolean) => void }) {
  return (
    <div className="flex items-start gap-2">
      <input id="edit-logo" type="checkbox" checked={show} disabled={!available} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 accent-[var(--primary)] disabled:cursor-not-allowed" />
      <div className="space-y-0.5">
        <Label htmlFor="edit-logo">Show my logo</Label>
        {!available && <p className="text-xs text-muted-foreground">No logo is saved for this brand yet.</p>}
      </div>
    </div>
  );
}

export interface UploadedPhoto { key: string; url: string }

/** Pick a brand photo, upload your own, or use no photo. */
export function PhotoPicker({ photos, uploads, currentKeys, choice, busy, error, onNone, onPick, onUpload }: {
  photos: EditBrandPhoto[];
  uploads: UploadedPhoto[];
  currentKeys: string[];
  choice: EditForm["photo"];
  busy: boolean;
  error: string | null;
  onNone: () => void;
  onPick: (key: string) => void;
  onUpload: (file: File) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const selectedKey = choice.mode === "pick" ? choice.key : choice.mode === "keep" ? (currentKeys[0] ?? null) : null;
  const noPhoto = choice.mode === "none" || (choice.mode === "keep" && currentKeys.length === 0);
  const tiles = [...uploads.map((u) => ({ key: u.key, url: u.url, label: "Your photo" })), ...photos.filter((p) => !uploads.some((u) => u.key === p.key)).map((p, i) => ({ key: p.key, url: p.url, label: `Brand photo ${i + 1}` }))];
  const TILE = "relative flex size-16 cursor-pointer items-center justify-center overflow-hidden rounded-lg border bg-muted transition hover:border-primary/60 has-[:checked]:border-primary has-[:checked]:ring-2 has-[:checked]:ring-primary has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60";
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Photo</legend>
      <div className="flex flex-wrap gap-2">
        <label className={TILE} title="No photo">
          <input type="radio" name="edit-photo" checked={noPhoto} onChange={onNone} className="sr-only" aria-label="No photo" />
          <ImageOff className="size-5 text-muted-foreground" aria-hidden />
        </label>
        {tiles.map((t) => (
          <label key={t.key} className={TILE} title={t.label}>
            <input type="radio" name="edit-photo" checked={selectedKey === t.key} onChange={() => onPick(t.key)} className="sr-only" aria-label={t.label} />
            <img src={t.url} alt="" className="size-full object-cover" />
          </label>
        ))}
        {selectedKey && !tiles.some((t) => t.key === selectedKey) && (
          <label className={TILE} title="Photo now on this ad">
            <input type="radio" name="edit-photo" checked readOnly className="sr-only" aria-label="Photo now on this ad" />
            <span className="px-1 text-center text-[10px] leading-tight text-muted-foreground">In use</span>
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label="Upload your own photo" disabled={busy}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onUpload(f); }} />
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />} Upload your own photo
        </Button>
        <span className="text-xs text-muted-foreground">JPG, PNG or WebP, up to 8 MB.</span>
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </fieldset>
  );
}
