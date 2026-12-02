"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { adCopyParts } from "@/lib/ads/launch-guide";
import type { AdView } from "@/lib/ads/run-types";

/** Clipboard API first; older phone browsers (or no permission) fall back to a hidden textarea + execCommand. */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    el.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    el.remove();
    return ok;
  } catch { return false; }
}

/** One big, tappable copy button. Only the words go on the clipboard (no labels). If copying fails, the text is shown to select by hand. */
export function CopyButton({ text, label, className = "" }: { text: string; label: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    const ok = await copyToClipboard(text);
    setState(ok ? "copied" : "failed");
    if (ok) setTimeout(() => setState("idle"), 2000);
  };
  return (
    <div className={`space-y-1 ${className}`}>
      <Button type="button" variant="outline" className="h-auto min-h-11 w-full whitespace-normal text-sm" onClick={() => void copy()} aria-live="polite">
        {state === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
        {state === "copied" ? "Copied" : label}
      </Button>
      {state === "failed" && (
        <>
          <p className="text-xs text-muted-foreground">Couldn&apos;t copy. Press and hold the text to select it.</p>
          <textarea readOnly value={text} rows={3} className="w-full rounded-md border bg-background p-2 text-sm" onFocus={(e) => e.currentTarget.select()} />
        </>
      )}
    </div>
  );
}

/** "Copy main text", "Copy headline", "Copy my website link": the three things Meta asks for, each pasted as-is. */
export function CopyButtons({ ad, siteUrl, className = "" }: { ad: Pick<AdView, "headline" | "body">; siteUrl?: string | null; className?: string }) {
  const { main, headline } = adCopyParts(ad);
  return (
    <div className={`space-y-2 ${className}`}>
      {main && <CopyButton text={main} label="Copy main text" />}
      <CopyButton text={headline} label="Copy headline" />
      {siteUrl && <CopyButton text={siteUrl} label="Copy my website link" />}
    </div>
  );
}
