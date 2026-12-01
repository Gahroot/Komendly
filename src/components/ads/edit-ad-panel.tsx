"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Check, Download, Loader2, RotateCcw, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Ratio } from "@/lib/ads/contracts";
import { AdsApiError } from "@/lib/ads/run-client";
import type { AdView, AdAssetView } from "@/lib/ads/run-types";
import { EDIT_ERROR_TEXT, type AdEditPatch } from "@/lib/ads/edit-contract";
import { editOptionsUrl, fetchEditJob, fetchEditOptions, refreshRunViews, startEdit, startUndo, uploadEditPhoto } from "@/lib/ads/edit-client";
import { applyPatchToForm, formFromOptions, patchFromForm, POLL_INTERVAL_MS, pollDecision, precheckUpload, summaryOf, type EditForm } from "@/lib/ads/edit-panel-logic";
import { EDIT_IMAGE_LIMITS, type EditAssetView, type EditJobStatusView, type EditOptionsView } from "@/lib/ads/edit-view";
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
        <h3 className="text-base font-semibold">This ad is one flat picture, so its words can&apos;t be edited here.</h3>
        <p className="text-sm text-muted-foreground">The words are part of the picture itself. To get something different, make new ads from your pack page.</p>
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
export function EditAdPanel({ ad, ratio, open, onOpenChange }: { ad: AdView; ratio: Ratio; open: boolean; onOpenChange: (open: boolean) => void }) {
  const dirtyRef = useRef(false);
  const busyRef = useRef(false);
  const guard = (next: boolean) => {
    if (!next && dirtyRef.current && !busyRef.current && !window.confirm("Close without saving your changes?")) return;
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={guard}>
      <DialogContent
        className="top-0 left-0 flex h-dvh max-h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:top-1/2 sm:left-1/2 sm:h-auto sm:max-h-[92dvh] sm:w-full sm:max-w-5xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl"
      >
        <div className="border-b px-5 py-4 pr-12">
          <DialogTitle>Edit this ad</DialogTitle>
          <DialogDescription className="mt-1 line-clamp-1">{ad.headline}</DialogDescription>
        </div>
        <PanelBody ad={ad} initialRatio={ratio} dirtyRef={dirtyRef} busyRef={busyRef} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PanelBody({ ad, initialRatio, dirtyRef, busyRef, onClose }: { ad: AdView; initialRatio: Ratio; dirtyRef: React.RefObject<boolean>; busyRef: React.RefObject<boolean>; onClose: () => void }) {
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
  const alive = useRef(true);
  const watching = useRef(0);
  const objectUrls = useRef<string[]>([]);

  const form: EditForm | null = useMemo(() => (options ? { ...formFromOptions(options), ...overlay } : null), [options, overlay]);
  const result = options && form ? patchFromForm(options, form) : null;
  const working = phase.kind === "working";
  const locked = options ? !options.access.allowed : false;

  useEffect(() => {
    dirtyRef.current = result !== null && result.ok !== "empty";
    busyRef.current = working;
  });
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
    <div className="relative mx-auto w-full" style={{ maxWidth: `calc(58dvh * ${asset.width} / ${asset.height})` }}>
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

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <div className="grid gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div className="space-y-3 md:sticky md:top-0 md:self-start">
            {ratios.length > 1 && (
              <Tabs value={asset?.ratio ?? ratio} onValueChange={(v) => setRatio(v as Ratio)} className="items-center">
                <TabsList aria-label="Ad size">{ratios.map((r) => <TabsTrigger key={r} value={r}>{r}</TabsTrigger>)}</TabsList>
              </Tabs>
            )}
            {preview}
          </div>
          <div className="space-y-5">
            {locked && <LockedBanner workspaceId={options.workspaceId} adId={ad.id} />}
            <EditChatBox
              adId={ad.id}
              current={{ headline: form.headline, body: form.body.trim() || null, cta: form.cta.trim() || null, layout: layoutNow ?? "automatic" }}
              disabled={locked || working}
              onProposal={onProposal}
            />
            <fieldset disabled={locked || working} aria-disabled={locked || working} className={`space-y-5 border-0 p-0 ${locked ? "opacity-60" : ""}`}>
              <legend className="sr-only">Change this ad</legend>
              <WordsFields form={form} limits={options.limits} onChange={change} />
              <LayoutPicker layouts={options.layouts} current={options.spec.layout} value={form.layout} onChange={(id) => change({ layout: id })} />
              {wantsPhoto && !hasPhoto && <p className="-mt-3 text-xs text-muted-foreground">This layout looks best with a photo. Pick or upload one below.</p>}
              <ColourFields accent={accent} brandColors={options.brand.colors} theme={theme} onAccent={(hex) => change({ accent: hex })} onTheme={(t) => change({ theme: t })} />
              <LogoField show={showLogo} available={options.brand.hasLogo} onChange={(show) => change({ logo: show ? "show" : "hide" })} />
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
            </fieldset>
          </div>
        </div>
      </div>
      <div className="space-y-2 border-t bg-background/80 px-5 py-3 backdrop-blur">
        <div aria-live="polite" className="min-h-5 text-sm">
          {working && <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden /> Updating your ad...</p>}
          {phase.kind === "slow" && (
            <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
              Still working on it. You can close this and check back in a minute; the change will show on your ad when it&apos;s done.
              <Button size="sm" variant="outline" onClick={() => void watch(phase.jobId, phase.what)}>Check again</Button>
            </p>
          )}
          {phase.kind === "done" && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex items-center gap-2 text-foreground"><Check className="size-4 text-primary" aria-hidden /> {phase.what === "undo" ? "Done. Your last change is undone." : "Saved! Your ad is updated."}</p>
              {asset && <Button asChild size="sm"><a href={asset.downloadUrl}><Download aria-hidden /> Download this ad</a></Button>}
            </div>
          )}
          {phase.kind === "error" && <p role="alert" className="text-destructive">{phase.message}</p>}
          {phase.kind === "idle" && result.ok === false && <p role="alert" className="text-destructive">{result.error}</p>}
          {phase.kind === "idle" && result.ok !== false && summary && <p className="text-muted-foreground"><span className="font-medium text-foreground">{proposal ? "Suggested change: " : "Your change: "}</span>{summary}{proposal ? " Happy with it? Press Save changes." : ""}</p>}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={locked || working || !options.history.canUndo} onClick={() => void begin(() => startUndo(ad.id), "undo")}>
              <Undo2 aria-hidden /> Undo last change
            </Button>
            <Button type="button" variant="ghost" disabled={working || result.ok === "empty"} onClick={() => { setOverlay({}); setProposal(null); setPhase({ kind: "idle" }); }}>
              <RotateCcw aria-hidden /> Start over
            </Button>
          </div>
          <Button type="button" disabled={!canApply} onClick={() => result.ok === true && void begin(() => startEdit(ad.id, result.patch, options.history.latestEditId), "edit")}>
            {working ? <Loader2 className="animate-spin" aria-hidden /> : null} Save changes
          </Button>
        </div>
      </div>
    </>
  );
}
