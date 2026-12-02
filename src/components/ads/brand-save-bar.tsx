"use client";

import Link from "next/link";
import { CheckCircle2, Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface SaveBarInput {
  /** Something differs from what is saved. */
  dirty: boolean;
  /** A colour code can't be saved as typed. */
  invalid: boolean;
  saving: boolean;
  /** A save just finished and nothing has been changed since. */
  justSaved: boolean;
}

export interface SaveBarState {
  visible: boolean;
  tone: "hidden" | "unsaved" | "invalid" | "saving" | "saved";
  message: string;
  buttonLabel: string;
  canSave: boolean;
  canDiscard: boolean;
}

export const SAVE_MESSAGES = {
  unsaved: "You have unsaved changes",
  invalid: "Fix the colour codes to save. A code looks like #1A2B3C.",
  saving: "Saving…",
  saved: "New ads will use this. Your current ads stay as they are.",
} as const;

/** What the bar at the bottom shows. Nothing until something changes; "Saved" after a save; nothing again once that has been seen. */
export function saveBarState({ dirty, invalid, saving, justSaved }: SaveBarInput): SaveBarState {
  if (saving) return { visible: true, tone: "saving", message: SAVE_MESSAGES.saving, buttonLabel: "Saving…", canSave: false, canDiscard: false };
  if (invalid) return { visible: true, tone: "invalid", message: SAVE_MESSAGES.invalid, buttonLabel: "Save changes", canSave: false, canDiscard: dirty };
  if (dirty) return { visible: true, tone: "unsaved", message: SAVE_MESSAGES.unsaved, buttonLabel: "Save changes", canSave: true, canDiscard: true };
  if (justSaved) return { visible: true, tone: "saved", message: SAVE_MESSAGES.saved, buttonLabel: "Saved", canSave: false, canDiscard: false };
  return { visible: false, tone: "hidden", message: "", buttonLabel: "Save changes", canSave: false, canDiscard: false };
}

/** Sticky at the bottom of the screen. The live region stays in the page so "Saved" is announced when it appears. */
export const MAKE_PACK_LABEL = "Make a new pack";

/** `makeHref`: after a save, one tap starts a new pack that uses what was just saved (the current ads are not changed). */
export function BrandSaveBar({ state, onSave, onDiscard, makeHref, onMake }: { state: SaveBarState; onSave: () => void; onDiscard: () => void; makeHref?: string; onMake?: () => void }) {
  return (
    <div
      data-save-bar={state.tone}
      className={cn("glass-float sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 rounded-2xl", !state.visible && "hidden")}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <p className={cn("min-w-0 flex-1 text-sm", state.tone === "invalid" ? "text-destructive" : "text-muted-foreground")} role="status" aria-live="polite">
          {state.message}
        </p>
        <div className="flex shrink-0 gap-2">
          {state.canDiscard && <Button type="button" variant="ghost" className="h-11" onClick={onDiscard}>Discard</Button>}
          {state.tone === "saved" && makeHref && <Button asChild className="h-11"><Link href={makeHref} onClick={onMake}>{MAKE_PACK_LABEL}</Link></Button>}
          {!(state.tone === "saved" && makeHref) && (
            <Button type="button" className="h-11" onClick={onSave} disabled={!state.canSave}>
              {state.tone === "saving" ? <Loader2 className="animate-spin" aria-hidden /> : state.tone === "saved" ? <CheckCircle2 aria-hidden /> : <Save aria-hidden />} {state.buttonLabel}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
