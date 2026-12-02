"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, ExternalLink, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PreviewImage } from "@/components/ads/ad-media";
import { cn } from "@/lib/utils";
import { LinkShare } from "./link-share";
import {
  SHOWCASE_BLURB_MAX, SHOWCASE_MAX_ADS, SHOWCASE_NAME_MAX, SHOWCASE_OPEN_ERROR, SHOWCASE_PERMISSION,
  pickedText, showcaseLink, showcaseServerError, toggleAd, validateShowcase, type ShowcaseErrors,
} from "./showcase-model";

export interface ShowcaseAd { id: string; headline: string; thumbUrl: string }
export interface ShowcaseSaved { slug: string; title: string; blurb: string; adIds: string[]; enabled: boolean; botd: boolean }

/** Ads empty state: one button. */
export function ShowcaseEmpty() {
  return (
    <section data-empty="showcase" className="glass space-y-4 rounded-3xl p-6 text-center">
      <h2 className="text-lg font-semibold">You don&apos;t have ads to show yet</h2>
      <p className="text-sm text-muted-foreground">Make your first ads, then come back here to show the ones you like.</p>
      <Link href="/ads/app" className="spellbar__cta inline-flex h-14 w-full items-center justify-center rounded-xl px-5 text-base font-semibold sm:w-auto">Make my ads</Link>
    </section>
  );
}

/** Public showcases switched off: say so plainly. */
export function ShowcaseClosed() {
  return (
    <section data-showcase-closed className="glass space-y-4 rounded-3xl p-6 text-center">
      <h2 className="text-lg font-semibold">Public showcases aren&apos;t switched on yet</h2>
      <p className="text-sm text-muted-foreground">Nothing of yours is public. Your ads stay private.</p>
      <Link href="/ads/app" className="spellbar__cta inline-flex h-14 w-full items-center justify-center rounded-xl px-5 text-base font-semibold sm:w-auto">Back to my ads</Link>
    </section>
  );
}

/**
 * Pick ads (thumbnails) -> your name -> the permission line -> Publish -> your public link with Copy.
 * Nothing is public until Publish is pressed; Take it down makes it private again at once.
 */
export function ShowcaseFlow({ ads, initial, defaultTitle, baseUrl }: { ads: ShowcaseAd[]; initial: ShowcaseSaved | null; defaultTitle: string; baseUrl: string }) {
  const [title, setTitle] = useState(initial?.title || defaultTitle);
  const [blurb, setBlurb] = useState(initial?.blurb ?? "");
  const [sel, setSel] = useState<string[]>(initial?.adIds ?? []);
  const [botd, setBotd] = useState(initial?.botd ?? false);
  const [pub, setPub] = useState<{ slug: string; enabled: boolean } | null>(initial ? { slug: initial.slug, enabled: initial.enabled } : null);
  const [busy, setBusy] = useState<"publish" | "unpublish" | null>(null);
  const [errors, setErrors] = useState<ShowcaseErrors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const jump = useRef(false);
  const atMax = sel.length >= SHOWCASE_MAX_ADS;
  const isPublic = pub?.enabled === true;

  // After publishing, bring the success card (at the top) into view: the button the person pressed is far below it.
  useEffect(() => {
    if (jump.current && isPublic) {
      jump.current = false;
      top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [isPublic]);

  async function save(enabled: boolean) {
    if (enabled) {
      const found = validateShowcase({ title, adIds: sel, hasSlug: !!pub?.slug });
      if (found.name || found.ads) return setErrors(found);
    }
    setBusy(enabled ? "publish" : "unpublish");
    setErrors({});
    setNotice(null);
    try {
      const res = await fetch("/api/ads/showcase", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, blurb, adIds: sel, enabled, botd }) });
      const data = (await res.json().catch(() => ({}))) as { slug?: string; error?: string };
      if (!res.ok) return setErrors(showcaseServerError(res.status, data.error));
      jump.current = enabled;
      setPub({ slug: data.slug ?? pub?.slug ?? "", enabled });
      setNotice(enabled ? "Your showcase is public." : "Your showcase is private again. Nothing is public.");
    } catch {
      setErrors({ form: SHOWCASE_OPEN_ERROR });
    } finally {
      setBusy(null);
    }
  }

  const link = pub?.slug ? showcaseLink(baseUrl, pub.slug) : "";
  return (
    <div className="space-y-6">
      <div ref={top} className="scroll-mt-20" />
      {isPublic && link && (
        <section className="studio-frame space-y-4 rounded-3xl p-5 sm:p-6" aria-labelledby="live-title" data-showcase-state="public">
          <div>
            <h2 id="live-title" className="flex items-center gap-2 text-lg font-semibold"><Check className="size-5 text-[var(--studio-gold)]" aria-hidden />Your showcase is public</h2>
            <p role="status" className="mt-1 text-sm text-muted-foreground">{notice ?? "Anyone with this link can see it."}</p>
          </div>
          <LinkShare link={link} label="Your public link" shareTitle={`${title.trim() || "My"}: ads made with Komendly`} shareText={`Have a look at my ads: ${link}`} />
          <div className="grid gap-2 sm:grid-cols-2">
            <a href={`/showcase/${pub?.slug}`} target="_blank" rel="noopener noreferrer" className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-border px-4 text-sm font-medium hover:bg-white/[0.08]">View page <ExternalLink className="size-4" aria-hidden /></a>
            <button type="button" disabled={busy !== null} onClick={() => void save(false)} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-border px-4 text-sm font-medium hover:bg-white/[0.08] disabled:opacity-70">
              {busy === "unpublish" && <Loader2 className="size-4 animate-spin" aria-hidden />}Take it down
            </button>
          </div>
        </section>
      )}
      {!isPublic && notice && <p role="status" className="glass rounded-2xl p-4 text-sm">{notice}</p>}

      <section className="glass space-y-4 rounded-3xl p-5 sm:p-6" aria-labelledby="pick-title">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="pick-title" className="text-lg font-semibold">1. Pick your ads</h2>
          <p className="text-sm text-muted-foreground" aria-live="polite">{pickedText(sel.length)}</p>
        </div>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Your ads">
          {ads.map((a) => {
            const on = sel.includes(a.id);
            const locked = !on && atMax;
            return (
              <li key={a.id}>
                <label className={cn("relative block aspect-square cursor-pointer overflow-hidden rounded-2xl border-2 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--studio-gold)]", on ? "border-[var(--studio-gold)]" : "border-border", locked && "cursor-not-allowed opacity-45")}>
                  <input type="checkbox" className="sr-only" checked={on} disabled={locked} onChange={() => { setSel((s) => toggleAd(s, a.id)); setErrors((e) => ({ ...e, ads: undefined })); }} aria-label={a.headline} />
                  <PreviewImage src={a.thumbUrl} alt="" compact className="size-full" />
                  <span aria-hidden className={cn("absolute right-2 top-2 flex size-8 items-center justify-center rounded-full border-2 shadow", on ? "border-[var(--studio-gold)] bg-[var(--studio-gold)] text-[#2a0f10]" : "border-white/70 bg-black/40")}>{on && <Check className="size-5" />}</span>
                </label>
              </li>
            );
          })}
        </ul>
        {atMax && <p className="text-sm text-muted-foreground">You can show up to {SHOWCASE_MAX_ADS} ads. Untick one to pick another.</p>}
        {errors.ads && <p role="alert" className="text-sm text-destructive">{errors.ads}</p>}
      </section>

      <section className="glass space-y-4 rounded-3xl p-5 sm:p-6" aria-labelledby="name-title">
        <h2 id="name-title" className="text-lg font-semibold">2. Your name on the page</h2>
        <div className="space-y-1.5">
          <label htmlFor="sc-title" className="text-sm font-medium">Business name</label>
          <Input id="sc-title" maxLength={SHOWCASE_NAME_MAX} autoComplete="organization" value={title} onChange={(e) => { setTitle(e.target.value); setErrors((x) => ({ ...x, name: undefined })); }} aria-invalid={!!errors.name} aria-describedby={errors.name ? "sc-title-error" : undefined} className="h-12 rounded-xl bg-black/25 text-base" />
          {errors.name && <p id="sc-title-error" role="alert" className="text-sm text-destructive">{errors.name}</p>}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="sc-blurb" className="text-sm font-medium">One line about you <span className="font-normal text-muted-foreground">(optional)</span></label>
          <Textarea id="sc-blurb" rows={2} maxLength={SHOWCASE_BLURB_MAX} value={blurb} onChange={(e) => setBlurb(e.target.value)} placeholder="Family bakery in Leeds since 1998" className="rounded-xl bg-black/25 text-base placeholder:text-muted-foreground/50" />
          <p className="text-xs text-muted-foreground">Shown exactly as you write it.</p>
        </div>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" checked={botd} onChange={(e) => setBotd(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--studio-gold)]" />
          <span>Also let Ozzy feature my business as &quot;business of the day&quot; <span className="text-muted-foreground">(optional)</span></span>
        </label>
      </section>

      <section className="space-y-4" aria-labelledby="publish-title">
        <div className="rounded-2xl border border-[var(--studio-gold)]/40 bg-[var(--studio-gold)]/[0.06] p-4 text-sm" data-showcase-permission>
          <p id="publish-title" className="font-medium">{SHOWCASE_PERMISSION.title}</p>
          <p className="mt-1 text-muted-foreground">{SHOWCASE_PERMISSION.shown}</p>
          <p className="mt-1 text-muted-foreground">{SHOWCASE_PERMISSION.removable}</p>
        </div>
        {errors.form && <p role="alert" className="text-sm text-destructive">{errors.form}</p>}
        <button type="button" disabled={busy !== null} onClick={() => void save(true)} className="spellbar__cta inline-flex h-14 w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold disabled:opacity-70">
          {busy === "publish" && <Loader2 className="size-5 animate-spin" aria-hidden />}
          {errors.form ? "Try again" : isPublic ? "Update my showcase" : "Publish my showcase"}
        </button>
      </section>
    </div>
  );
}
