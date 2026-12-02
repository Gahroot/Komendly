"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AdsApiError, postJson } from "@/lib/ads/run-client";
import { ozzy } from "@/components/ozzy/store";

/** The server's reasons, in the owner's words. */
function plainReason(err: unknown): string {
  if (err instanceof AdsApiError && err.code === "retries_exhausted") return "Ozzy has already looked again as many times as he can. Tap Change something to fix it yourself.";
  return "Ozzy couldn't look again just now. Please try once more.";
}

/** "Ask Ozzy to look again": a quiet text link on the confirm screen that opens a short note box. */
export function RetryExtractionDialog({ runId, retriesLeft, onDone, onOpenChange }: { runId: string; retriesLeft: number; onDone: () => void; onOpenChange: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  function change(next: boolean) {
    setOpen(next);
    onOpenChange(next);
  }

  async function submit() {
    setBusy(true);
    try {
      await postJson(`/api/ads/runs/${runId}/retry`, { note: note.trim() || undefined });
      ozzy.emit({ type: "recovery:retry" });
      change(false);
      onDone();
    } catch (err) {
      toast.error(plainReason(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>
        <button type="button" disabled={retriesLeft <= 0} className="rounded-sm text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground disabled:pointer-events-none disabled:no-underline disabled:opacity-50">
          Ask Ozzy to look again
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ask Ozzy to look again</DialogTitle>
          <DialogDescription>Optional: tell Ozzy what he got wrong. He can look again {retriesLeft} more {retriesLeft === 1 ? "time" : "times"}.</DialogDescription>
        </DialogHeader>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={4} placeholder="e.g. We sell to clinic owners, not patients. Focus on the booking product." />
        <DialogFooter>
          <Button onClick={submit} disabled={busy}>Look again</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
