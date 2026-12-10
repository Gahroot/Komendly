"use client";
// "Thinking of cancelling?": offers Starter instead (src/lib/ads/cancel-save.ts), else continues to Stripe's portal.
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CANCEL_SAVE_KEEPS, CANCEL_SAVE_LOSES } from "@/lib/ads/cancel-save";

export function CancelSaveButton({ toName, toPriceLabel }: { toName: string; toPriceLabel: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"switch" | "portal" | null>(null);
  async function post(url: string, kind: "switch" | "portal") {
    setBusy(kind);
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const data: { ok?: boolean; url?: string | null; error?: string } = await res.json().catch(() => ({}));
      if (kind === "switch" && res.ok && data.ok) { toast.success(`Switched to ${toName}.`); window.location.reload(); }
      else if (kind === "portal" && res.ok && data.url) window.location.assign(data.url);
      else toast.error(data.error ?? "That didn't work. Try again in a minute.");
    } finally { setBusy(null); }
  }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="mx-auto block text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">Thinking of cancelling?</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Keep Ozzy for less?</DialogTitle>
            <DialogDescription>Switch to {toName} at {toPriceLabel}/month instead of cancelling. {CANCEL_SAVE_KEEPS} {CANCEL_SAVE_LOSES} {toName} starts at your next renewal. You can cancel any time.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => void post("/api/ads-billing/portal", "portal")} disabled={busy !== null}>{busy === "portal" ? "Opening…" : "No thanks, continue to cancel"}</Button>
            <Button onClick={() => void post("/api/ads-billing/downgrade", "switch")} disabled={busy !== null}>{busy === "switch" ? "Switching…" : `Switch to ${toName}`}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
