"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import useSWR from "swr";
import { Check, Download, Loader2, Lock, RotateCcw, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Ratio } from "@/lib/ads/contracts";
import { AdsApiError } from "@/lib/ads/run-client";
import type { AdView, AdAssetView } from "@/lib/ads/run-types";
import { EDIT_ERROR_TEXT, type AdEditPatch } from "@/lib/ads/edit-contract";
import { editOptionsUrl, ensureStylePreviews, fetchEditJob, fetchEditOptions, refreshRunViews, startEdit, startUndo, uploadEditPhoto } from "@/lib/ads/edit-client";
import { sendEditEvent } from "@/lib/ads/edit-events";
import { applyPatchToForm, EDIT_TABS, formFromOptions, patchFromForm, POLL_INTERVAL_MS, pollDecision, precheckUpload, summaryOf, touchedTabs, type EditForm, type EditTab } from "@/lib/ads/edit-panel-logic";
import { EDIT_IMAGE_LIMITS, type EditAssetView, type EditJobStatusView, type EditOptionsView, type StylePreviewsView } from "@/lib/ads/edit-view";
import { AdMedia } from "./ad-media";
import { ColourFields, LayoutPicker, LogoField, PhotoPicker, WordsFields, type UploadedPhoto } from "./edit-ad-fields";
import { EditChatBox } from "./edit-chat-box";
import { MakeEditableCard } from "./make-editable-card";
import { EditPaywallCard } from "./edit-paywall-card";

type Phase =
  | { kind: "idle" }
  | { kind: "working"; what: "edit" | "undo" }
  | { kind: "slow"; jobId: string; what: "edit" | "undo" }
  | { kind: "error"; message: string }
  | { kind: "done"; what: "edit" | "undo" };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FALLBACK_ACCENT = "#1A73E8";

/** Ads that are one flat picture: an honest explainer, no controls. */
export function RedoExplainer({ runId, preview, onNavigate, action }: { runId: string | null; preview?: React.ReactNode; onNavigate?: () => void; action?: React.ReactNode }) {
  return (
    <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:items-center" data-testid="edit-redo">
      {preview && <div className="mx-auto w-full max-w-xs">{preview}</div>}
      <div className="space-y-3">
        <h3 className="text-base font-semibold">The words on this ad are part of the picture.</h3>
        <p className="text-sm text-muted-foreground">To get something different, make new ads from your pack page.</p>
        {action}
        {runId && (
          <Button asChild variant="outline">
            <Link href={`/ads/runs/${runId}#generate-more`} onClick={onNavigate}>Go to your pack to make new ads</Link>
          </Button>
        )}
      </div>
    </div>
  );
}

/** Shown above a greyed editor when this workspace can't edit yet. */
export function LockedBanner({ workspaceId, adId }: { workspaceId: string; adId: string }) {
  return (
    <div data-testid="edit-locked">
      <EditPaywallCard workspaceId={workspaceId} adId={adId} />
    </div>
  );
}

/** Edit panel for one ad: full-screen sheet on phones, wide dialog on desktop. */
export function EditAdPanel({ ad, ratio, open, onOpenChange, source = "button" }: { ad: AdView; ratio: Ratio; open: boolean; onOpenChange: (open: boolean) => void; /** How it was opened (analytics only). */ source?: "button" | "purchase" }) {
  const dirtyRef = useRef(false);
  const busyRef = useRef(false);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const guard = (next: boolean) => {
    if (!next && dirtyRef.current && !busyRef.current && !window.confirm("Close without saving your changes?")) return;
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={guard}>
      <DialogContent
        className="top-0 left-0 flex h-dvh max-h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:top-1/2 sm:left-1/2 sm:h-auto sm:max-h-[92dvh] sm:w-full sm:max-w-5xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-2 border-b px-5 py-3 pr-12 sm:py-4">
          <div className="min-w-0">
            <DialogTitle>Edit this ad</DialogTitle>
            <DialogDescription className="mt-0.5 line-clamp-1">{ad.headline}</DialogDescription>
          </div>
          <div ref={setActionsSlot} className="flex shrink-0 items-center gap-1" />
        </div>
        <PanelBody ad={ad} initialRatio={ratio} source={source} dirtyRef={dirtyRef} busyRef={busyRef} actionsSlot={actionsSlot} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PanelBody({ ad, initialRatio, source, dirtyRef, busyRef, actionsSlot, onClose }: { ad: AdView; initialRatio: Ratio; source: "button" | "purchase"; dirtyRef: React.RefObject<boolean>; busyRef: React.RefObject<boolean>; actionsSlot: HTMLElement | null; onClose: () => void }) {
  const { data: options, error: loadError, mutate: reload } = useSWR<EditOptionsView>(editOptionsUrl(ad.id), () => fetchEditOptions(ad.id), { revalidateOnFocus: false, shouldRetryOnError: false });
  // Only what the customer touched; everything else reads from the ad as it is now. Cleared after a change lands.
  const [overlay, setOverlay] = useState<Partial<EditForm>>({});
  const [proposal, setProposal] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [ratio, setRatio] = useState<Ratio>(initialRatio);
  const [uploads, setUploads] = useState<UploadedPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [fallbackAd, setFallbackAd] = useState<EditJobStatusView["ad"] | null>(null);
  const [tab, setTab] = useState<EditTab>("words");
  const sent = useRef<Set<string>>(new Set());
  const alive = useRef(true);
  const watching = useRef(0);
  const objectUrls = useRef<string[]>([]);

  const form: EditForm | null = useMemo(() => (options ? { ...formFromOptions(options), ...overlay } : null), [options, overlay]);
  const result = options && form ? patchFromForm(options, form) : null;
  const working = phase.kind === "working";
  const locked = options ? !options.access.allowed : false;
  // Pictures of this ad in the other styles (engine job, free render). Asked once the panel knows the customer can edit; asked
  // again after every saved change or undo (the ad changed, so the old pictures no longer match). Followed every 2.5 s while being made.
  const previewKey = options && !locked && options.editMode === "live" ? (["style-previews", ad.id, options.history.count, options.history.latestEditId ?? ""] as const) : null;
  const previewPolls = useRef(0);
  const previewKeyText = previewKey ? previewKey.join(":") : "";
  useEffect(() => { previewPolls.current = 0; }, [previewKeyText]);
  const { data: previews } = useSWR<StylePreviewsView>(previewKey, () => (++previewPolls.current > 48 ? Promise.resolve({ state: "failed", tiles: [] } as StylePreviewsView) : ensureStylePreviews(ad.id)), {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
    refreshInterval: (d) => (d?.state === "pending" ? 2500 : 0),
  });

  useEffect(() => {
    dirtyRef.current = result !== null && result.ok !== "empty";
    busyRef.current = working;
  });
  // Funnel beacons (once per panel open each): opened (we know by now if it is locked), and the first unsaved change.
  useEffect(() => {
    if (!options || sent.current.has("opened")) return;
    sent.current.add("opened");
    sendEditEvent(ad.id, { event: "edit_panel_opened", locked: !options.access.allowed, source });
  }, [options, ad.id, source]);
  useEffect(() => {
    if (!options || !form || locked || sent.current.has("changed")) return;
    const first = EDIT_TABS.find((t) => touchedTabs(options, form)[t.id]);
    if (!first) return;
    sent.current.add("changed");
    sendEditEvent(ad.id, { event: "edit_changed", tab: first.id });
  }, [options, form, locked, ad.id]);
  const openTab = (next: EditTab) => {
    setTab(next);
    if (!sent.current.has(`tab:${next}`)) {
      sent.current.add(`tab:${next}`);
      sendEditEvent(ad.id, { event: "edit_tab_viewed", tab: next, ...(options ? { locked: !options.access.allowed } : {}) });
    }
  };
  useEffect(() => {
    alive.current = true;
    const urls = objectUrls.current;
    return () => {
      alive.current = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
      // Closed while an edit was still running: refresh the pack's cards once it has had time to finish.
      if (busyRef.current) [8000, 25000].forEach((ms) => setTimeout(() => void refreshRunViews(), ms));
    };
  }, [busyRef]);

  /** Poll one job: every 1.5 s, up to 90 s; then a calm "still working" state the customer can re-check. */
  const watch = useCallback(async (jobId: string, what: "edit" | "undo") => {
    const mine = ++watching.current;
    const started = Date.now();
    setPhase({ kind: "working", what });
    for (;;) {
      let status: EditJobStatusView | null = null;
      try {
        status = await fetchEditJob(ad.id, jobId);
      } catch (e) {
        if (e instanceof AdsApiError && (e.status === 404 || e.status === 401)) {
          if (alive.current && mine === watching.current) setPhase({ kind: "error", message: e.message });
          return;
        }
      }
      if (!alive.current || mine !== watching.current) return;
      const decision = pollDecision(status, Date.now() - started);
      if (decision === "done") {
        const fresh = await reload().catch(() => undefined);
        if (!alive.current || mine !== watching.current) return;
        if (!fresh && status?.ad) setFallbackAd(status.ad);
        setOverlay({});
        setProposal(null);
        setPhase({ kind: "done", what });
        void refreshRunViews();
        return;
      }
      if (decision === "failed") {
        setPhase({ kind: "error", message: status?.error ?? EDIT_ERROR_TEXT.render_failed }); // the customer's typed values stay
        return;
      }
      if (decision === "timeout") {
        setPhase({ kind: "slow", jobId, what });
        return;
      }
      await sleep(POLL_INTERVAL_MS);
      if (!alive.current || mine !== watching.current) return;
    }
  }, [ad.id, reload]);

  // Reopened while an edit is still running: pick it up.
  const pendingId = options?.pending?.jobId ?? null;
  useEffect(() => {
    if (pendingId && watching.current === 0) void watch(pendingId, "edit");
  }, [pendingId, watch]);

  async function begin(start: () => Promise<{ jobId: string }>, what: "edit" | "undo") {
    setPhase({ kind: "working", what });
    try {
      const q = await start();
      await watch(q.jobId, what);
    } catch (e) {
      if (e instanceof AdsApiError && e.code === "edit_in_progress" && typeof e.data.jobId === "string") {
        await watch(e.data.jobId, what);
        return;
      }
      if (e instanceof AdsApiError && (e.code === "edit_locked" || e.code === "not_editable")) void reload();
      if (alive.current) setPhase({ kind: "error", message: e instanceof Error ? e.message : EDIT_ERROR_TEXT.render_failed });
    }
  }

  const change = (c: Partial<EditForm>) => {
    setOverlay((o) => ({ ...o, ...c }));
    setProposal(null);
    if (phase.kind === "error" || phase.kind === "done") setPhase({ kind: "idle" });
  };

  async function onUpload(file: File) {
    const early = precheckUpload(file, EDIT_IMAGE_LIMITS.maxBytes);
    if (early) return setUploadError(early);
    setUploadError(null);
    setUploading(true);
    try {
      const key = await uploadEditPhoto(ad.id, file);
      const url = URL.createObjectURL(file);
      objectUrls.current.push(url);
      setUploads((u) => [{ key, url }, ...u]);
      change({ photo: { mode: "pick", key } });
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : EDIT_ERROR_TEXT.image_unusable);
    } finally {
      setUploading(false);
    }
  }

  const onProposal = (patch: AdEditPatch, summary: string) => {
    if (!form) return;
    setOverlay({ ...overlay, ...applyPatchToForm(form, patch) });
    setProposal(summary);
    setPhase({ kind: "idle" });
  };

  const shown: { assets: EditAssetView[] } = fallbackAd ?? options?.ad ?? { assets: ad.assets };
  const images = shown.assets.filter((a) => a.mime.startsWith("image/"));
  const ratios = [...new Set(images.map((a) => a.ratio))];
  const asset = (images.find((a) => a.ratio === ratio) ?? images[0]) as AdAssetView | undefined;
  const preview = asset ? (
    <div className="relative mx-auto w-full max-w-[calc(30dvh*var(--ad-ratio))] md:max-w-[calc(58dvh*var(--ad-ratio))]" style={{ "--ad-ratio": asset.width / asset.height } as React.CSSProperties}>
      <AdMedia asset={asset} alt={ad.headline} className="rounded-xl border" />
      {working && (
        <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-xl bg-background/70 text-sm font-medium backdrop-blur-[2px]">
          <Loader2 className="size-5 animate-spin" aria-hidden />
          Updating your ad...
        </div>
      )}
    </div>
  ) : null;

  if (loadError && !options) {
    return (
      <div className="space-y-3 p-5" role="alert">
        <p className="text-sm">{loadError instanceof Error ? loadError.message : "We couldn't open the editor."}</p>
        <Button variant="outline" size="sm" onClick={() => void reload()}>Try again</Button>
      </div>
    );
  }
  if (!options || !form || !result) {
    return <div role="status" className="flex items-center gap-2 p-5 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden /> Opening the editor...</div>;
  }
  if (options.editMode === "redo") {
    // A flat AI picture: paying customers get one tap to make it editable (the card draws nothing while the feature is off); everyone else sees the unlock card.
    const action = locked
      ? <EditPaywallCard workspaceId={options.workspaceId} adId={ad.id} />
      : <MakeEditableCard adId={ad.id} runId={options.runId ?? ""} disabled={working} onDone={() => { void reload(); void refreshRunViews(); }} />;
    return <div className="overflow-y-auto p-5"><RedoExplainer runId={options.runId} preview={preview} onNavigate={onClose} action={action} /></div>;
  }
  if (options.editMode === "none" || options.status !== "ready") {
    return <p className="p-5 text-sm text-muted-foreground" data-testid="edit-unavailable">This ad can&apos;t be edited right now. Only finished still ads can be changed here.</p>;
  }

  const summary = proposal ?? summaryOf(result);
  const accent = form.accent ?? options.spec.overrides.accent ?? options.brand.colors.find((c) => c.role === "primary")?.hex ?? options.brand.colors[0]?.hex ?? FALLBACK_ACCENT;
  const theme = form.theme ?? options.spec.overrides.theme;
  const showLogo = (form.logo ?? options.spec.overrides.logo ?? "show") === "show";
  const layoutNow = form.layout ?? options.spec.layout;
  const wantsPhoto = options.layouts.find((l) => l.id === layoutNow)?.photo === true;
  const hasPhoto = form.photo.mode === "pick" || (form.photo.mode === "keep" && options.spec.imageKeys.length > 0);
  const canApply = !locked && !working && result.ok === true;
  const touched = touchedTabs(options, form);
  const savedAndClean = phase.kind === "done" && result.ok === "empty" && Boolean(asset);
  const startOver = () => { setOverlay({}); setProposal(null); setPhase({ kind: "idle" }); };

  return (
    <>
      {!locked && actionsSlot && createPortal(
        <>
          <Button type="button" variant="ghost" size="sm" disabled={working || !options.history.canUndo} title="Undo your last saved change" onClick={() => void begin(() => startUndo(ad.id), "undo")}>
            <Undo2 aria-hidden /> Undo
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={working || result.ok === "empty"} title="Clear what you've changed and go back to the saved ad" onClick={startOver}>
            <RotateCcw aria-hidden /> Start over
          </Button>
        </>,
        actionsSlot,
      )}
      <Tabs
        value={tab}
        onValueChange={(v) => openTab(v as EditTab)}
        className="min-h-0 flex-1 gap-0 overflow-hidden md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:grid-rows-[minmax(0,1fr)] md:gap-6 md:px-5 md:py-4"
      >
        <div className="shrink-0 space-y-2 px-5 pt-3 md:self-start md:p-0">
          {ratios.length > 1 && (
            <Tabs value={asset?.ratio ?? ratio} onValueChange={(v) => setRatio(v as Ratio)} className="items-center">
              <TabsList aria-label="Ad size">{ratios.map((r) => <TabsTrigger key={r} value={r}>{r}</TabsTrigger>)}</TabsList>
            </Tabs>
          )}
          {preview}
        </div>
        <div className="flex min-h-0 flex-1 flex-col pt-3 md:pt-0">
          <TabsList aria-label="What to change" className="mx-5 grid h-auto w-auto grid-cols-4 md:mx-0">
            {EDIT_TABS.map((t) => (
              <TabsTrigger key={t.id} value={t.id} className="relative h-10 flex-none px-1 text-[13px] sm:text-sm">
                {t.label}
                {(t.id === "ask" ? proposal !== null : touched[t.id]) && (
                  <>
                    <span aria-hidden className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary" />
                    <span className="sr-only">(has a change)</span>
                  </>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pt-4 pb-4 md:px-0 md:pr-1">
            {locked && <div id="edit-unlock"><LockedBanner workspaceId={options.workspaceId} adId={ad.id} /></div>}
            <fieldset disabled={locked || working} aria-disabled={locked || working} className={`border-0 p-0 ${locked ? "opacity-60" : ""}`}>
              <legend className="sr-only">Change this ad</legend>
              <TabsContent value="words" forceMount className="space-y-5 data-[state=inactive]:hidden">
                <WordsFields form={form} limits={options.limits} onChange={change} />
              </TabsContent>
              <TabsContent value="look" forceMount className="space-y-6 data-[state=inactive]:hidden">
                <ColourFields accent={accent} brandColors={options.brand.colors} theme={theme} onAccent={(hex) => change({ accent: hex })} onTheme={(t) => change({ theme: t })} />
                <LayoutPicker
                  layouts={options.layouts}
                  current={options.spec.layout}
                  value={form.layout}
                  onChange={(id) => change({ layout: id })}
                  {...(previewKey && previews?.state !== "failed" ? { previews: { ratio: previews?.ratio ?? "4:5", urls: previews?.state === "ready" ? Object.fromEntries(previews.tiles.map((t) => [t.layout, t.url])) : {}, currentUrl: previews?.state === "ready" && asset && asset.ratio === previews.ratio ? asset.previewUrl : null, pending: previews?.state !== "ready" } } : {})}
                />
                {wantsPhoto && !hasPhoto && <p className="text-xs text-muted-foreground">This style looks best with a photo. Add one on the Photo &amp; logo tab.</p>}
              </TabsContent>
              <TabsContent value="photo" forceMount className="space-y-6 data-[state=inactive]:hidden">
                <LogoField show={showLogo} available={options.brand.hasLogo} brandId={options.brand.id} onChange={(show) => change({ logo: show ? "show" : "hide" })} />
                <PhotoPicker
                  photos={options.brand.photos}
                  uploads={uploads}
                  currentKeys={options.spec.imageKeys}
                  choice={form.photo}
                  busy={uploading}
                  error={uploadError}
                  onNone={() => change({ photo: { mode: "none" } })}
                  onPick={(key) => change({ photo: { mode: "pick", key } })}
                  onUpload={(f) => void onUpload(f)}
                />
              </TabsContent>
              <TabsContent value="ask" forceMount className="data-[state=inactive]:hidden">
                <EditChatBox
                  adId={ad.id}
                  current={{ headline: form.headline, body: form.body.trim() || null, cta: form.cta.trim() || null, layout: layoutNow ?? "automatic" }}
                  disabled={locked || working}
                  onProposal={onProposal}
                />
              </TabsContent>
            </fieldset>
          </div>
        </div>
      </Tabs>
      <div className="flex flex-col gap-2 border-t bg-background px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div aria-live="polite" className="min-h-5 text-sm sm:min-w-0 sm:flex-1">
          {working && <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden /> Updating your ad...</p>}
          {phase.kind === "slow" && (
            <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
              Still working on it. You can close this and check back in a minute; the change will show on your ad when it&apos;s done.
              <Button size="sm" variant="outline" onClick={() => void watch(phase.jobId, phase.what)}>Check again</Button>
            </p>
          )}
          {phase.kind === "done" && <p className="flex items-center gap-2 text-foreground"><Check className="size-4 shrink-0 text-primary" aria-hidden /> {phase.what === "undo" ? "Done. Your last change is undone." : "Saved! Your ad is updated."}</p>}
          {phase.kind === "error" && <p role="alert" className="text-destructive">{phase.message}</p>}
          {phase.kind === "idle" && result.ok === false && <p role="alert" className="text-destructive">{result.error}</p>}
          {phase.kind === "idle" && result.ok !== false && summary && <p className="line-clamp-3 text-muted-foreground"><span className="font-medium text-foreground">{proposal ? "Suggested change: " : "Your change: "}</span>{summary}{proposal ? " Happy with it? Press Save changes." : ""}</p>}
        </div>
        {locked ? (
          <Button type="button" className="h-11 w-full sm:h-10 sm:w-auto sm:min-w-44" onClick={() => { sendEditEvent(ad.id, { event: "edit_unlock_clicked", where: "footer" }); document.getElementById("edit-unlock-options")?.scrollIntoView({ behavior: "smooth", block: "end" }); }}>
            <Lock aria-hidden /> Unlock editing
          </Button>
        ) : savedAndClean && asset ? (
          <Button asChild className="h-11 w-full sm:h-10 sm:w-auto sm:min-w-44">
            <a href={asset.downloadUrl}><Download aria-hidden /> Download this ad</a>
          </Button>
        ) : (
          <Button type="button" className="h-11 w-full sm:h-10 sm:w-auto sm:min-w-44" disabled={!canApply} onClick={() => result.ok === true && void begin(() => startEdit(ad.id, result.patch, options.history.latestEditId), "edit")}>
            {working ? <Loader2 className="animate-spin" aria-hidden /> : null} Save changes
          </Button>
        )}
      </div>
    </>
  );
}
