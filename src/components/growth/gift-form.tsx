"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Gift, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AdsApiError, postJson } from "@/lib/ads/run-client";
import { GIFT_LIMITS, GIFT_URL_ERROR_CODES, validateGiftForm, type GiftFormErrors, type GiftFormValues } from "./gift-model";

const FIELD = "h-12 rounded-xl bg-black/25 text-base placeholder:text-muted-foreground/50";

function FieldError({ id, text }: { id: string; text?: string }) {
  return text ? <p id={id} role="alert" className="text-sm text-destructive">{text}</p> : null;
}

/**
 * Their website, their first name, your note -> POST /api/ads/gifts -> the gift's own page (link + Copy).
 * Your first name is already filled in, so it shows as "From: Sam" with a Change link; it only opens as a field when it is empty.
 * `onValues` lets a page show a live preview of what they will see.
 */
export function GiftForm({ defaultSender, cta = "Make their 3 ads", hint, onValues }: { defaultSender: string; cta?: string; hint?: string | null; onValues?: (v: GiftFormValues) => void }) {
  const router = useRouter();
  const [form, setForm] = useState<GiftFormValues>({ url: "", senderName: defaultSender, recipientName: "", note: "" });
  const [errors, setErrors] = useState<GiftFormErrors & { form?: string }>({});
  const [editSender, setEditSender] = useState(!defaultSender.trim());
  const [busy, setBusy] = useState(false);
  const set = (k: keyof GiftFormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const next = { ...form, [k]: e.target.value };
    setForm(next);
    onValues?.(next);
    if (k === "url" && errors.url) setErrors((x) => ({ ...x, url: undefined }));
    if (k === "senderName" && errors.sender) setErrors((x) => ({ ...x, sender: undefined }));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const found = validateGiftForm(form);
    if (found.url || found.sender) {
      if (found.sender) setEditSender(true);
      return setErrors(found);
    }
    setBusy(true);
    setErrors({});
    try {
      const res = await postJson<{ id: string }>("/api/ads/gifts", {
        url: form.url.trim(),
        senderName: form.senderName.trim(),
        ...(form.recipientName.trim() ? { recipientName: form.recipientName.trim() } : {}),
        ...(form.note.trim() ? { note: form.note.trim() } : {}),
      });
      router.push(`/ads/gifts/${res.id}`);
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : "Something went wrong. Please try again.";
      setErrors(err instanceof AdsApiError && GIFT_URL_ERROR_CODES.has(err.code) ? { url: message } : { form: message });
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <label htmlFor="gift-url" className="text-sm font-medium">Their website</label>
        <Input id="gift-url" inputMode="url" autoComplete="off" autoCapitalize="none" placeholder="joesbakery.com" value={form.url} onChange={set("url")} aria-invalid={!!errors.url} aria-describedby={errors.url ? "gift-url-error" : undefined} className={FIELD} />
        <FieldError id="gift-url-error" text={errors.url} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="gift-to" className="text-sm font-medium">Their first name <span className="font-normal text-muted-foreground">(optional)</span></label>
        <Input id="gift-to" autoComplete="off" maxLength={GIFT_LIMITS.recipient} placeholder="Joe" value={form.recipientName} onChange={set("recipientName")} className={FIELD} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="gift-note" className="text-sm font-medium">Your note <span className="font-normal text-muted-foreground">(optional)</span></label>
        <Textarea id="gift-note" maxLength={GIFT_LIMITS.note} rows={3} placeholder="Saw your new menu, thought these might help!" value={form.note} onChange={set("note")} className="rounded-xl bg-black/25 text-base placeholder:text-muted-foreground/50" />
      </div>
      {editSender ? (
        <div className="space-y-1.5">
          <label htmlFor="gift-from" className="text-sm font-medium">Your first name</label>
          <Input id="gift-from" autoComplete="given-name" maxLength={GIFT_LIMITS.sender} value={form.senderName} onChange={set("senderName")} aria-invalid={!!errors.sender} aria-describedby={errors.sender ? "gift-from-error" : undefined} className={FIELD} />
          <FieldError id="gift-from-error" text={errors.sender} />
        </div>
      ) : (
        <p className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground">
          From: <span className="font-medium text-foreground">{form.senderName}</span>
          <button type="button" onClick={() => setEditSender(true)} className="inline-flex min-h-11 items-center px-1 text-[var(--studio-gold)] underline underline-offset-4">Change</button>
        </p>
      )}
      <FieldError id="gift-form-error" text={errors.form} />
      <div className="space-y-2">
        <button type="submit" disabled={busy} className="spellbar__cta inline-flex h-14 w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold disabled:opacity-70">
          {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Gift className="size-5" aria-hidden />}
          {busy ? "Starting…" : errors.form ? "Try again" : cta}
        </button>
        {hint && <p className="text-center text-xs text-muted-foreground">{hint}</p>}
      </div>
    </form>
  );
}
