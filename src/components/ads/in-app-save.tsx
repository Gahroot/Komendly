"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { browserName, downloadTarget, inAppBrowser, openOutsideHref, type InAppOs } from "@/lib/ads/in-app-browser";
import { track } from "@/lib/analytics/track";
import { notifyAdDownloaded } from "@/lib/ads/offer-session";

type Target = { assetId: string } | "pack";
const EVENT = "komendly:in-app-save";

/** For code that starts a download itself (Save to phone): true when the save sheet took over. */
export function openInAppSave(downloadUrl: string): boolean {
  if (!inAppBrowser(navigator.userAgent)) return false;
  const e = new CustomEvent(EVENT, { detail: downloadUrl, cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

/**
 * Facebook's and Instagram's built-in browsers often drop downloads without a word. There, every download button on the pack page
 * opens this sheet instead: open the ads in the phone's own browser (signed link, no sign-in), or press and hold the picture.
 * Draws nothing and changes nothing in a normal browser, or when the link can't be made.
 */
export function InAppSave({ runId }: { runId: string }) {
  const [os, setOs] = useState<InAppOs | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const used = useRef(false);
  // Back from saving: the pack page may ask its one next question (run-them-offer.tsx). Closed without doing anything: it stays quiet.
  const close = () => {
    setTarget(null);
    if (used.current) notifyAdDownloaded(runId);
    used.current = false;
  };

  useEffect(() => {
    const found = inAppBrowser(navigator.userAgent);
    if (!found) return;
    let live = true;
    void fetch(`/api/ads/runs/${runId}/save-link`, { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<{ path: string | null }>) : null))
      .then((d) => {
        if (!live || !d?.path) return;
        setOs(found);
        setLink(`${window.location.origin}${d.path}`);
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, [runId]);

  useEffect(() => {
    if (!link) return;
    const show = (href: string): boolean => {
      let pathname: string;
      try { pathname = new URL(href, window.location.href).pathname; } catch { return false; }
      const t = downloadTarget(pathname);
      if (!t) return false;
      setTarget(t);
      track("in_app_save_shown", { run_id: runId, scope: t === "pack" ? "all" : "asset" });
      return true;
    };
    const onClick = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (a && show((a as HTMLAnchorElement).href)) e.preventDefault();
    };
    const onEvent = (e: Event) => {
      if (show((e as CustomEvent<string>).detail)) e.preventDefault();
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener(EVENT, onEvent);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(EVENT, onEvent);
    };
  }, [link, runId]);

  if (!link || !os) return null;
  return (
    <Dialog open={target !== null} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-3xl bg-background! sm:max-w-md" data-testid="in-app-save">
        <DialogTitle className="pr-6 text-xl leading-snug">Save your ads in {browserName(os)}</DialogTitle>
        <DialogDescription className="text-base">You&apos;re inside another app, and it often blocks downloads. Open your ads in {browserName(os)} and save them there. No sign-in needed.</DialogDescription>
        <SaveActions link={link} os={os} runId={runId} onUsed={() => { used.current = true; }} />
        {target && target !== "pack" && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Or press and hold this ad, then tap Save.</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/ads/assets/${target.assetId}/preview`} alt="Your ad" className="mx-auto max-h-[46dvh] w-auto rounded-xl border" onError={(e) => { e.currentTarget.parentElement?.classList.add("hidden"); }} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** "Open in Chrome / Safari" + "Copy the link". Shared by the sheet and the save page itself (when it is still inside the app). */
export function SaveActions({ link, os, runId, onUsed }: { link: string; os: InAppOs; runId?: string; onUsed?: () => void }) {
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);
  const copy = async () => {
    onUsed?.();
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt("Copy this link", link);
    }
  };
  return (
    <div className="space-y-2">
      <Button asChild size="lg" className="h-12 w-full text-base">
        <a href={openOutsideHref(link, os)} onClick={() => { onUsed?.(); track("in_app_save_opened", { run_id: runId ?? "", os }); }}><ExternalLink aria-hidden /> Open in {browserName(os)}</a>
      </Button>
      <Button type="button" variant="outline" size="lg" className="h-12 w-full text-base" onClick={() => void copy()}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? "Copied" : "Copy the link"}
      </Button>
      <p className="text-sm text-muted-foreground">Nothing opened? Copy the link and paste it into {browserName(os)}.</p>
    </div>
  );
}
