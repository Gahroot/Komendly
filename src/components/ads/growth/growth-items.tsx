"use client";
/* ui-design: keep eyebrow — DESIGN.md Studio Geist Mono kickers; middots are the existing contact/meta separator */
/* ui-design: keep middot-join — DESIGN.md Studio Geist Mono kickers; middots are the existing contact/meta separator */
// Shared pieces of /ads/growth: the state tag, the approval card (onboarding's first reply and the desk's lane use the same
// card and the same POST /api/ads/growth/actions/:id) and Ozzy perched with one line from real state.
import { useState } from "react";
import { Check, Loader2, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { OzzyPerch, type OzzyMood } from "@/components/testimonials/ozzy-perch";
import type { GrowthItem } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";
import { teamFetch } from "@/components/ads/team/team-app";
import { when } from "@/components/ads/team/team-bits";

export type Patch = (b: Record<string, unknown>, ok: string) => Promise<boolean>;

/** Focus ring for hand-rolled controls (Button already has one). */
export const FOCUS = "outline-none focus-visible:ring-[3px] focus-visible:ring-ring";
/** Small mono label used above facts and numbers. */
export const KICKER = "font-mono text-[11px] uppercase tracking-wide text-muted-foreground";

const STATE_LABEL: Record<string, { label: string; cls: string }> = {
  sent: { label: "Sent", cls: "border-[var(--studio-gold)]/50 text-[var(--studio-gold)]" },
  confirmed: { label: "Delivered", cls: "border-[var(--studio-gold)]/50 text-[var(--studio-gold)]" },
  approved: { label: "Approved", cls: "border-[var(--studio-cyan)]/50 text-[var(--studio-cyan)]" },
  rejected: { label: "You skipped", cls: "border-border text-muted-foreground" },
  denied: { label: "Blocked by your rules", cls: "border-border text-muted-foreground" },
  failed: { label: "Failed", cls: "border-red-500/50 text-red-300" },
  unconfirmed: { label: "May not have sent", cls: "border-amber-500/50 text-amber-300" },
  needs_approval: { label: "Needs you", cls: "border-amber-500/50 text-amber-300" },
  drafted: { label: "Drafting", cls: "border-border text-muted-foreground" },
};

export function Tag({ state, mode }: { state: string; mode: string }) {
  const s = state === "approved" && mode === "dry_run" ? { label: "Dry run, not sent", cls: "border-border text-muted-foreground" }
    : state === "approved" && mode === "test" ? { label: "Test, not sent", cls: "border-border text-muted-foreground" }
    : STATE_LABEL[state] ?? { label: state, cls: "border-border text-muted-foreground" };
  return <span className={cn("rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase leading-tight tracking-wide", s.cls)}>{s.label}</span>;
}

/** Ozzy on a top edge, pose + line chosen by the caller from real state only (DESIGN.md). Decorative; the line is a live status. */
export function GrowthOzzy({ mood, size = 96, className }: { mood: OzzyMood; size?: number; className?: string }) {
  return <OzzyPerch mood={mood} size={size} className={className} />;
}

export function ApprovalCard({ item, canDecide, paused, onDone, className }: { item: GrowthItem; canDecide: boolean; paused: boolean; onDone: () => Promise<void>; className?: string }) {
  const [subject, setSubject] = useState(item.subject);
  const [text, setText] = useState(item.text);
  const [editing, setEditing] = useState(false);
  const [suppress, setSuppress] = useState(false);
  const [busy, setBusy] = useState(false);
  const o = item.opportunity;
  const review = item.state === "unconfirmed";
  const act = async (decision: "approve" | "reject") => {
    setBusy(true);
    const body = decision === "approve" ? { decision, subject, text } : { decision, suppress };
    const r = await teamFetch<{ state: string; mode: string }>(`/api/ads/growth/actions/${item.id}`, { method: "POST", body: JSON.stringify(body) });
    if (!r.ok) toast.error(r.error);
    else if (decision === "reject") toast.success("Skipped. Nothing was sent.");
    else toast.success(r.data.state === "sent" ? "Sent." : r.data.mode === "dry_run" ? "Approved. Practice mode: nothing was sent." : paused ? "Approved. It sends when you resume." : "Approved.");
    await onDone(); setBusy(false);
  };
  const who = o?.name || o?.email || o?.phone || "Inquiry";
  return (
    <article aria-label={`Reply to ${who}`} className={cn("overflow-hidden rounded-2xl border border-border bg-card text-card-foreground", className)}>
      <div className="space-y-2 border-b border-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Tag state={item.state} mode={item.mode} />
          {o?.mode === "test" && <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase leading-tight">test inquiry</span>}
          <span suppressHydrationWarning className="ml-auto text-xs text-muted-foreground">{o ? `arrived ${when(o.receivedAt)}` : when(item.createdAt)}</span>
        </div>
        <h3 className="font-display text-lg leading-snug">{who}{o?.service ? <span className="text-muted-foreground"> · {o.service}</span> : null}</h3>
        <p className="text-sm text-muted-foreground">
          {review ? "This reply may or may not have gone out. Check your sent mail or with the customer before doing anything else." : item.handoffReason ? `Ozzy handed this to you: ${item.handoffReason}.` : `Waiting because: ${item.reasons.join(", ") || "you review every reply"}.`}
        </p>
        {o && (
          <div className="rounded-xl border border-border bg-muted p-3 text-sm">
            <p className="text-xs text-muted-foreground">{[o.email, o.phone, o.zip && `ZIP ${o.zip}`].filter(Boolean).join(" · ")}</p>
            {o.message && <p className="mt-1 whitespace-pre-wrap break-words">{o.message}</p>}
            {item.gloss && (item.gloss.language!=="en" || item.gloss.englishQuestion !== o.message) && <div className="mt-3 space-y-2 border-t border-border pt-3">
              <p className="font-medium">English translation · reply language: {item.gloss.language.toUpperCase()}</p>
              <p className="whitespace-pre-wrap break-words">{item.gloss.englishQuestion}</p>
              <p className="whitespace-pre-wrap break-words text-muted-foreground">{item.gloss.englishAnswer}</p>
            </div>}
          </div>
        )}
      </div>
      <div className="space-y-3 p-4">
        <p className={KICKER}>Ozzy&apos;s draft {item.fallback ? "(simple holding reply)" : ""}</p>
        {editing ? (
          <div className="space-y-2">
            <Label htmlFor={`s-${item.id}`}>Subject</Label>
            <Input id={`s-${item.id}`} value={subject} onChange={(e) => setSubject(e.target.value)} />
            <Label htmlFor={`t-${item.id}`}>Message</Label>
            <Textarea id={`t-${item.id}`} rows={8} value={text} onChange={(e) => setText(e.target.value)} />
          </div>
        ) : (
          <div className="rounded-xl border-l-2 border-[var(--studio-gold)] bg-muted px-3 py-2 text-sm">
            <p className="font-medium">{subject}</p>
            <p className="mt-2 whitespace-pre-wrap break-words leading-relaxed">{text}</p>
          </div>
        )}
        {item.recipient && <p className="text-xs text-muted-foreground">Ozzy adds one line at the bottom so they can ask not to be emailed again.</p>}
        {!review && canDecide && (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Button className="min-h-11" disabled={busy || !item.recipient} onClick={() => act("approve")}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}{editing ? "Send my version" : "Approve & send"}</Button>
            <Button className="min-h-11" variant="outline" disabled={busy} onClick={() => setEditing((e) => !e)}><Pencil className="size-4" />{editing ? "Done editing" : "Edit"}</Button>
            <Button className="min-h-11" variant="ghost" disabled={busy} onClick={() => act("reject")}><X className="size-4" />Don&apos;t send</Button>
            <label className="flex min-h-11 items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" className="size-4" checked={suppress} onChange={(e) => setSuppress(e.target.checked)} />Never contact this person</label>
          </div>
        )}
        {!item.recipient && <p className="text-xs text-muted-foreground">No email address: call {o?.phone ?? "them"} yourself.</p>}
        {!canDecide && <p className="text-xs text-muted-foreground">Only the owner or an admin can approve replies.</p>}
      </div>
    </article>
  );
}
