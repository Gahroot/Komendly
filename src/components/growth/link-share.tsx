"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Check, Copy, Mail, MessageCircle, MessageSquareText, Share2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { COPIED_RESET_MS, COPY_HELP, COPY_LABEL, canNativeShare, copyResultUi, copyToClipboard, nativeShare, type CopyUi } from "./share-model";
import type { ShareChannel } from "./share-buttons";

const noop = () => () => undefined;

/** Copy state for one link: `copy()` tries the clipboard, shows "Copied" for 2 seconds, or "failed" so the page can say what to do. */
export function useCopy(text: string, onDone?: () => void) {
  const [ui, setUi] = useState<CopyUi>("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy() {
    const next = copyResultUi(await copyToClipboard(text));
    setUi(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setUi("idle"), next === "copied" ? COPIED_RESET_MS : COPIED_RESET_MS * 3);
    if (next === "copied") onDone?.();
  }
  return { ui, copy };
}

/**
 * The one "send this link" block: the link, a big Copy button ("Copied" for two seconds), and the phone's own Share button
 * when the browser has one. Without a share sheet (a desktop) it shows Text / WhatsApp / Email as links instead.
 * `onShare` fires once per channel so a page can keep its own counts (it is optional).
 */
export function LinkShare({ link, shareTitle, shareText, subject, onShare, label = "Your link", className }: {
  link: string;
  shareTitle: string;
  /** The whole message, containing the link. */
  shareText: string;
  subject?: string;
  onShare?: (channel: ShareChannel) => void;
  label?: string;
  className?: string;
}) {
  const id = useId();
  const canShare = useSyncExternalStore(noop, () => canNativeShare(), () => false);
  const { ui, copy } = useCopy(link, () => onShare?.("copy"));
  const enc = encodeURIComponent;
  const pill = "inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-white/[0.04] px-2 text-sm font-medium transition-colors hover:bg-white/[0.09] focus-visible:outline-2 focus-visible:outline-[var(--studio-gold)]";
  return (
    <div className={cn("min-w-0 space-y-3", className)} data-link-share>
      <div className="space-y-1.5">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        <input
          id={id}
          readOnly
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          autoComplete="off"
          spellCheck={false}
          className="block h-12 w-full min-w-0 rounded-xl border border-[var(--studio-gold)]/30 bg-black/30 px-3 font-mono text-[13px] text-foreground/90 outline-none focus-visible:border-[var(--studio-gold)]"
        />
      </div>
      <div className={cn("grid gap-2", canShare && "sm:grid-cols-2")}>
        <button type="button" onClick={() => void copy()} data-copy-state={ui} className="spellbar__cta inline-flex h-14 w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold">
          {ui === "copied" ? <Check className="size-5" aria-hidden /> : <Copy className="size-5" aria-hidden />}
          {COPY_LABEL[ui]}
        </button>
        {canShare && (
          <button type="button" onClick={() => void nativeShare({ title: shareTitle, text: shareText, url: link }).then((r) => r === "shared" && onShare?.("native"))} className={cn(pill, "h-14 text-base")}>
            <Share2 className="size-5" aria-hidden />Share
          </button>
        )}
      </div>
      {!canShare && (
        <div className="grid grid-cols-3 gap-2">
          <a className={pill} href={`sms:?&body=${enc(shareText)}`} onClick={() => onShare?.("sms")}><MessageSquareText className="size-4" aria-hidden />Text it</a>
          <a className={pill} href={`https://wa.me/?text=${enc(shareText)}`} target="_blank" rel="noopener noreferrer" onClick={() => onShare?.("whatsapp")}><MessageCircle className="size-4" aria-hidden />WhatsApp</a>
          <a className={pill} href={`mailto:?subject=${enc(subject ?? shareTitle)}&body=${enc(shareText)}`} onClick={() => onShare?.("email")}><Mail className="size-4" aria-hidden />Email it</a>
        </div>
      )}
      <p role="status" aria-live="polite" className={cn("min-h-5 text-sm", ui === "failed" ? "text-destructive" : "text-muted-foreground")}>{COPY_HELP[ui]}</p>
    </div>
  );
}
