"use client";
/* eslint-disable @next/next/no-img-element -- presigned bucket URLs and local previews; next/image can't optimise them */
import { useRef } from "react";
import { ImageOff, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { counter, type EditForm } from "@/lib/ads/edit-panel-logic";
import type { EditBrandPhoto, EditOptionsView, EditTheme } from "@/lib/ads/edit-view";

const CHIP = "flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border bg-background px-3 py-2 text-sm font-medium transition-colors hover:bg-accent has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60";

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

/** Real small pictures of this ad in other styles (made by the engine job `style_previews`). Without them the picker is plain name chips. */
export interface StylePreviewProps {
  /** Ratio of the pictures, like "4:5". */
  ratio: string;
  /** Picture URL per layout id. */
  urls: Record<string, string>;
  /** The ad as it looks now, used for the "now" tile (same ratio as the pictures), or null. */
  currentUrl: string | null;
  /** Still being made. */
  pending: boolean;
}

const aspectOf = (ratio: string): string => {
  const [w, h] = ratio.split(":").map(Number);
  return w && h ? `${w} / ${h}` : "4 / 5";
};

/**
 * Layout choice, always visible (it lives on the Look tab). With previews: a swipe row of pictures on phones and a grid on
 * wider screens, the style in use first; styles without a picture (they need a photo, or don't suit this ad) stay as name chips.
 * Without previews (still being made, locked, failed): name chips only.
 */
export function LayoutPicker({ layouts, current, value, onChange, previews }: { layouts: EditOptionsView["layouts"]; current: string | null; value: string | null; onChange: (id: string) => void; previews?: StylePreviewProps }) {
  const selected = value ?? current;
  const hasPicture = (l: EditOptionsView["layouts"][number]) => Boolean(previews && (previews.urls[l.id] || (l.id === current && previews.currentUrl)));
  const withPicture = layouts.filter(hasPicture).sort((x, y) => Number(y.id === current) - Number(x.id === current));
  const plain = layouts.filter((l) => !hasPicture(l));
  const aspectRatio = aspectOf(previews?.ratio ?? "4:5");
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Try a different style <span className="font-normal text-muted-foreground">(now: {layouts.find((l) => l.id === current)?.name ?? "automatic"})</span></legend>
      {withPicture.length > 0 && previews && (
        <>
          <div className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pt-1 pb-2 sm:mx-0 sm:grid sm:grid-cols-4 sm:overflow-visible sm:px-0 sm:pb-0" data-testid="style-previews">
            {withPicture.map((l) => (
              <label key={l.id} className="group flex w-28 shrink-0 cursor-pointer snap-start flex-col gap-1 sm:w-auto has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
                <input type="radio" name="edit-layout" value={l.id} checked={selected === l.id} onChange={() => onChange(l.id)} className="peer sr-only" />
                <span className="block overflow-hidden rounded-lg border-2 border-transparent bg-muted/40 transition-colors group-hover:border-primary/40 peer-checked:border-primary peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50" style={{ aspectRatio }}>
                  <img src={l.id === current && previews.currentUrl ? previews.currentUrl : previews.urls[l.id]} alt="" loading="lazy" className="size-full object-cover" />
                </span>
                <span className="text-xs leading-tight font-medium">{l.name}{l.id === current ? <span className="font-normal text-muted-foreground"> (now)</span> : null}</span>
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Previews show your ad as last saved.</p>
        </>
      )}
      {withPicture.length === 0 && previews?.pending && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status"><Loader2 className="size-3 animate-spin" aria-hidden /> Making little previews of your ad…</p>
      )}
      {plain.length > 0 && (
        <>
          {withPicture.length > 0 && <p className="pt-1 text-xs text-muted-foreground">More styles</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            {plain.map((l) => (
              <label key={l.id} className={CHIP}>
                <input type="radio" name="edit-layout" value={l.id} checked={selected === l.id} onChange={() => onChange(l.id)} className="sr-only" />
                <span>{l.name}</span>
                {l.photo && <span className="text-[10px] font-normal text-muted-foreground">needs a photo</span>}
                {l.id === current && <span className="text-[10px] font-normal text-muted-foreground">(now)</span>}
              </label>
            ))}
          </div>
        </>
      )}
      {!selected && <p className="text-xs text-muted-foreground">This ad uses an automatic style. Pick one to change it.</p>}
    </fieldset>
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
          <input id="edit-accent" type="color" value={accent.toLowerCase()} onChange={(e) => onAccent(e.target.value.toUpperCase())} className="h-10 w-14 cursor-pointer rounded-md border bg-transparent p-1 disabled:cursor-not-allowed" />
          <span className="text-xs tabular-nums text-muted-foreground">{accent.toUpperCase()}</span>
          {brandColors.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Your brand colours">
              {brandColors.map((c) => (
                <button key={c.hex} type="button" onClick={() => onAccent(c.hex)} aria-label={`Use brand colour ${c.hex}`} aria-pressed={c.hex === accent.toUpperCase()} title={`${c.role} ${c.hex}`}
                  className={`size-9 rounded-full border ring-offset-background transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed ${c.hex === accent.toUpperCase() ? "ring-2 ring-primary ring-offset-2" : ""}`}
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
export function LogoField({ show, available, brandId, onChange }: { show: boolean; available: boolean; brandId?: string; onChange: (show: boolean) => void }) {
  return (
    <div className="flex items-start gap-2">
      <input id="edit-logo" type="checkbox" checked={show} disabled={!available} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 accent-[var(--primary)] disabled:cursor-not-allowed" />
      <div className="space-y-0.5">
        <Label htmlFor="edit-logo">Show my logo</Label>
        {!available && (
          <p className="text-xs text-muted-foreground">
            No logo is saved for this brand yet.{brandId && <> <a href={`/ads/brands/${brandId}`} className="font-medium text-primary underline underline-offset-2">Add your logo</a></>}
          </p>
        )}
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
  const TILE = "relative flex size-20 cursor-pointer items-center justify-center overflow-hidden rounded-lg border bg-muted transition hover:border-primary/60 has-[:checked]:border-primary has-[:checked]:ring-2 has-[:checked]:ring-primary has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60";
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
