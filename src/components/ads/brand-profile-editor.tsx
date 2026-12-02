"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAdBrand } from "@/hooks/useAdBrand";
import { changedFields, editedKeys, isHex, PROOF_KINDS, rebaseDraft, toBrandForm, type BrandForm, type ProofKind } from "@/lib/ads/brand-form";
import type { BrandDetail } from "@/lib/ads/brand-view";
import { AdsApiError, postJson, savePendingRun } from "@/lib/ads/run-client";
import { startHref } from "@/lib/ads/url-submit";
import { BrandAvatar } from "./brand-avatar";
import { BrandColorEditor } from "./brand-color-editor";
import { BRAND_FIELDS, BRAND_SECTIONS, logoHelp, PROOF_EMPTY } from "./brand-copy";
import { BrandLogoControl } from "./brand-logo-control";
import { BrandEditorSection } from "./brand-editor-section";
import { BrandFieldLabel } from "./brand-field-label";
import { BrandFontEditor } from "./brand-font-editor";
import { BrandLeaveGuard } from "./brand-leave-guard";
import { BrandSaveBar, saveBarState } from "./brand-save-bar";
import { BrandSourcedListEditor, type SourcedRow } from "./brand-sourced-list-editor";
import { RefreshBrandButton } from "./refresh-brand-button";

const proofKind = (k: string | undefined): ProofKind => PROOF_KINDS.find((p) => p === k) ?? "other";

/** How long "Saved" stays on the bar. */
const SAVED_SHOWN_MS = 15000;

export const KEPT_LINE = "Anything you change here is kept when Ozzy re-reads your site.";

/** The profile page for one loaded brand: header, three sections (Look open first), the Make ads card and the bottom save bar. */
export function BrandProfileForm({ brand, onSaved, onRefreshed }: { brand: BrandDetail; onSaved: (b: BrandDetail) => void; onRefreshed: () => void }) {
  const saved = useMemo(() => toBrandForm(brand), [brand]);
  const [draft, setDraft] = useState<BrandForm>(saved);
  // A refresh from the website can land while the form is open: parts they have not touched take the new values, what they typed stays.
  const prevSaved = useRef(saved);
  useEffect(() => {
    if (prevSaved.current === saved) return;
    const prev = prevSaved.current;
    prevSaved.current = saved;
    setDraft((d) => rebaseDraft(prev, d, saved));
  }, [saved]);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => {
    if (!justSaved) return;
    const t = setTimeout(() => setJustSaved(false), SAVED_SHOWN_MS);
    return () => clearTimeout(t);
  }, [justSaved]);
  const edited = editedKeys(brand);
  const changes = changedFields(saved, draft);
  const dirty = Object.keys(changes).length > 0;
  const invalid = draft.colors.some((c) => !isHex(c.hex));
  const bar = saveBarState({ dirty, invalid, saving, justSaved });
  const set = <K extends keyof BrandForm>(key: K, value: BrandForm[K]) => {
    setJustSaved(false);
    setDraft((d) => ({ ...d, [key]: value }));
  };
  const fallbackSource = brand.url;
  const shownName = brand.name ?? brand.domain;

  async function save() {
    setSaving(true);
    try {
      const updated = await postJson<BrandDetail>(`/api/ads/brands/${brand.id}`, changes, "PATCH");
      onSaved(updated);
      setDraft(toBrandForm(updated));
      setJustSaved(true);
    } catch (err) {
      toast.error(err instanceof AdsApiError ? err.message : "Couldn't save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6 pb-4">
      <BrandLeaveGuard dirty={dirty} />
      <div className="space-y-3">
        <div className="flex items-center gap-4">
          <BrandAvatar name={shownName} logoUrl={brand.logoUrl} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-2xl font-semibold tracking-tight sm:text-3xl">{shownName}</h1>
            <a href={brand.url} target="_blank" rel="noopener noreferrer" className="text-sm text-muted-foreground hover:text-primary">{brand.domain}</a>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{KEPT_LINE}</p>
      </div>
      <RefreshBrandButton brandId={brand.id} domain={brand.domain} lastReadAt={brand.lastReadAt} checkOnMount onUpdated={onRefreshed} />

      <div className="space-y-4">
        <BrandEditorSection title={BRAND_SECTIONS.look.title} description={BRAND_SECTIONS.look.help} contentClassName="space-y-6">
          <div className="space-y-2">
            <BrandFieldLabel edited={edited.has("logoKey")} help={logoHelp(Boolean(brand.logoUrl))}>{BRAND_FIELDS.logo.label}</BrandFieldLabel>
            <BrandAvatar name={shownName} logoUrl={brand.logoUrl} size="lg" />
            <BrandLogoControl brandId={brand.id} hasLogo={Boolean(brand.logoUrl)} onChanged={onRefreshed} />
          </div>
          <div className="space-y-2">
            <BrandFieldLabel edited={edited.has("colors")} help={BRAND_FIELDS.colors.help}>{BRAND_FIELDS.colors.label}</BrandFieldLabel>
            <BrandColorEditor colors={draft.colors} onChange={(v) => set("colors", v)} />
          </div>
          <div className="space-y-2">
            <BrandFieldLabel edited={edited.has("fonts")} help={BRAND_FIELDS.fonts.help}>{BRAND_FIELDS.fonts.label}</BrandFieldLabel>
            <BrandFontEditor fonts={draft.fonts} onChange={(v) => set("fonts", v)} />
          </div>
        </BrandEditorSection>

        <BrandEditorSection title={BRAND_SECTIONS.about.title} description={BRAND_SECTIONS.about.help} contentClassName="space-y-6" defaultOpen={false}>
          <div className="space-y-2">
            <BrandFieldLabel htmlFor="brand-name" edited={edited.has("name")} help={BRAND_FIELDS.name.help}>{BRAND_FIELDS.name.label}</BrandFieldLabel>
            <Input id="brand-name" className="h-11" value={draft.name} onChange={(e) => set("name", e.target.value)} maxLength={120} />
          </div>
          <div className="space-y-2">
            <BrandFieldLabel htmlFor="brand-offer" edited={edited.has("mainOffer")} help={BRAND_FIELDS.mainOffer.help}>{BRAND_FIELDS.mainOffer.label}</BrandFieldLabel>
            <Textarea id="brand-offer" value={draft.mainOffer} onChange={(e) => set("mainOffer", e.target.value)} rows={3} maxLength={500} />
          </div>
          <div className="space-y-2">
            <BrandFieldLabel htmlFor="brand-audience" edited={edited.has("audience")} help={BRAND_FIELDS.audience.help}>{BRAND_FIELDS.audience.label}</BrandFieldLabel>
            <Textarea id="brand-audience" value={draft.audience} onChange={(e) => set("audience", e.target.value)} rows={3} maxLength={500} />
          </div>
          <div className="space-y-2">
            <BrandFieldLabel htmlFor="brand-voice" edited={edited.has("voice")} help={BRAND_FIELDS.voice.help}>{BRAND_FIELDS.voice.label}</BrandFieldLabel>
            <Textarea id="brand-voice" value={draft.voice} onChange={(e) => set("voice", e.target.value)} rows={2} maxLength={500} />
          </div>
          <div className="space-y-2">
            <BrandFieldLabel htmlFor="brand-landing" edited={edited.has("landingPage")} help={BRAND_FIELDS.landingPage.help}>{BRAND_FIELDS.landingPage.label}</BrandFieldLabel>
            <Input id="brand-landing" className="h-11" type="url" value={draft.landingPage} onChange={(e) => set("landingPage", e.target.value)} maxLength={2048} />
          </div>
          <div className="space-y-2">
            <BrandFieldLabel edited={edited.has("pains")} help={BRAND_FIELDS.pains.help}>{BRAND_FIELDS.pains.label} ({draft.pains.length} of 8)</BrandFieldLabel>
            <BrandSourcedListEditor label="Problem" addLabel="Add a problem" max={8} showQuote defaultSource={fallbackSource} rows={draft.pains} onChange={(rows) => set("pains", rows.map((r) => ({ text: r.text, sourceUrl: r.sourceUrl, quote: r.quote || undefined })))} />
          </div>
        </BrandEditorSection>

        <BrandEditorSection title={BRAND_SECTIONS.facts.title} description={BRAND_SECTIONS.facts.help} contentClassName="space-y-6" defaultOpen={false}>
          <div className="space-y-2">
            <BrandFieldLabel edited={edited.has("facts")} help={BRAND_FIELDS.facts.help}>{BRAND_FIELDS.facts.label} ({draft.facts.length})</BrandFieldLabel>
            <BrandSourcedListEditor
              label="Fact"
              addLabel="Add something your ads may say"
              max={40}
              showQuote
              defaultSource={fallbackSource}
              rows={draft.facts.map((f): SourcedRow => ({ text: f.claim, sourceUrl: f.sourceUrl, quote: f.quote }))}
              onChange={(rows) => set("facts", rows.map((r) => ({ claim: r.text, sourceUrl: r.sourceUrl, quote: r.quote ?? "" })))}
            />
          </div>
          <div className="space-y-2">
            <BrandFieldLabel edited={edited.has("proof")} help={BRAND_FIELDS.proof.help}>{BRAND_FIELDS.proof.label} ({draft.proof.length})</BrandFieldLabel>
            <BrandSourcedListEditor label="Reason" addLabel="Add a reason to trust you" emptyText={PROOF_EMPTY} max={20} kinds={PROOF_KINDS} defaultSource={fallbackSource} rows={draft.proof} onChange={(rows) => set("proof", rows.map((r) => ({ text: r.text, sourceUrl: r.sourceUrl, kind: proofKind(r.kind) })))} />
          </div>
        </BrandEditorSection>
      </div>

      <div className="glass-subtle flex flex-col gap-3 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">Ready to make ads for {brand.domain}?</h2>
          <p className="text-sm text-muted-foreground">We&apos;ll use what is saved here.</p>
        </div>
        <Button asChild className="h-11 w-full sm:w-auto">
          {/* Saved first, as the home form does: the start page reads a saved request before the address in the link. */}
          <Link href={startHref(brand.url, "auto", true)} onClick={() => savePendingRun({ url: brand.url, goal: "auto" })}>Make ads for this website <ArrowRight aria-hidden /></Link>
        </Button>
      </div>

      <BrandSaveBar state={bar} onSave={() => void save()} onDiscard={() => { setJustSaved(false); setDraft(saved); }} makeHref={startHref(brand.url, "auto", true)} onMake={() => savePendingRun({ url: brand.url, goal: "auto" })} />
    </div>
  );
}

export function BrandProfileEditor({ id }: { id: string }) {
  const { data, error, mutate } = useAdBrand(id);
  const notFound = error instanceof AdsApiError && error.status === 404;
  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2 h-11"><Link href="/ads/brands"><ArrowLeft aria-hidden /> Your brands</Link></Button>
      {error ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-8 text-center" role="alert">
          <p className="font-medium">{notFound ? "We can't find this brand." : "We couldn't load this brand."}</p>
          {notFound ? (
            <Button asChild className="h-11"><Link href="/ads/brands">Back to my brands</Link></Button>
          ) : (
            <Button type="button" className="h-11" onClick={() => void mutate()}>Try again</Button>
          )}
        </div>
      ) : !data ? (
        <div className="space-y-6" aria-busy="true" aria-label="Loading your brand">
          <div className="flex items-center gap-4"><Skeleton className="h-14 w-14 rounded-xl" /><div className="flex-1 space-y-2"><Skeleton className="h-7 w-48" /><Skeleton className="h-4 w-32" /></div></div>
          <Skeleton className="h-8 w-56" />
          <div className="space-y-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}</div>
        </div>
      ) : (
        <BrandProfileForm key={data.id} brand={data} onSaved={(b) => void mutate(b, { revalidate: false })} onRefreshed={() => void mutate()} />
      )}
    </div>
  );
}
