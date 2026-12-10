"use client";
/* eslint-disable @next/next/no-img-element -- presigned bucket URLs, ad preview redirects and the logo redirect */
// "Ozzy's first moves" (the Pomelli Home moment): 3 suggestions picked for the business type, each with a REAL artifact
// in the business's own brand as its tall thumbnail: the drafted reply to a labelled sample inquiry (the real draft
// pipeline, test mode, never sent), their real ads (or the free pack that makes them), and a labelled sample follow-up.
// Tapping a card opens its detail (Pomelli's website-builder pattern): the artifact big, versions + Regenerate under it,
// what Ozzy does, the one connection it needs, and Turn on (approval-first, as today).
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Loader2, Plus, Sparkles } from "lucide-react";
import { sampleInquiry } from "@/lib/owner-growth/onboarding";
import { matchMove, movesFor, sampleEmail, type Move, type MoveId } from "@/lib/owner-growth/dna";
import type { GrowthItem, GrowthView } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";
import { when } from "@/components/ads/team/team-bits";
import { ConnectGrid, WebFormSteps } from "./growth-connections";
import { BrandFonts, PageHead, TILE, dnaValues, hostOf, useBrandLook, type BrandLook } from "./growth-dna";
import { ApprovalCard, FOCUS, type Patch } from "./growth-items";

const PILL = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-7 text-base font-semibold leading-tight";
const PILL_QUIET = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-border px-6 text-base leading-tight text-foreground hover:bg-muted";

// ---------- the email artifact, in the business's brand ----------
export function EmailArtifact({ look, subject, text, to, inquiry, label, pending, compact }: {
  look: BrandLook; subject: string; text: string | null; to: string; inquiry?: { name: string; message: string } | null; label: string; pending?: boolean; compact?: boolean;
}) {
  return (
    <div className={cn("overflow-hidden bg-[var(--paper)] text-left text-[var(--paper-ink)] shadow-xl", compact ? "rounded-xl text-[10.5px] leading-[1.45]" : "rounded-2xl text-[15px] leading-relaxed")} style={{ fontFamily: look.body }}>
      <div className={cn("flex items-center gap-2", compact ? "px-3 py-2" : "px-6 py-4")} style={{ background: look.theme.primary, color: look.theme.primaryInk }}>
        {look.logoUrl && <img src={look.logoUrl} alt="" className={cn("rounded bg-[var(--logo-plate)] object-contain", compact ? "size-5 p-0.5" : "size-8 p-1")} />}
        <span className={cn("truncate", compact ? "text-[12px]" : "text-lg")} style={{ fontFamily: look.heading }}>{look.name}</span>
        <span className={cn("ml-auto shrink-0 rounded-full border px-2 py-0.5 font-medium", compact ? "text-[9px]" : "text-xs")} style={{ borderColor: `${look.theme.primaryInk}66` }}>{label}</span>
      </div>
      {inquiry && (
        <div className={cn("border-b border-[var(--paper-rule)] bg-[var(--paper-well)]", compact ? "px-3 py-2" : "px-6 py-4")}>
          <p className="font-semibold">{inquiry.name} wrote:</p>
          <p className={cn("text-[var(--paper-soft)]", compact && "line-clamp-3")}>{inquiry.message}</p>
        </div>
      )}
      <div className={cn(compact ? "px-3 py-2" : "px-6 py-5")}>
        <p className="text-[var(--paper-faint)]">To: {to}</p>
        <p className={cn("font-semibold", compact ? "mt-0.5" : "mt-1 text-lg")}>{subject}</p>
        {pending ? (
          <p role="status" className={cn("flex items-center gap-2 text-[var(--paper-soft)]", compact ? "mt-2" : "mt-4")}><Loader2 aria-hidden className="size-3.5 animate-spin" />Ozzy is writing the reply…</p>
        ) : text ? (
          <p className={cn("whitespace-pre-wrap break-words", compact ? "mt-2" : "mt-4")}>{text}</p>
        ) : null}
      </div>
    </div>
  );
}

/** Tall thumbnail frame: the artifact sits inside and fades out at the bottom, like a creative preview. */
function Thumb({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("relative h-80 overflow-hidden rounded-2xl bg-[var(--studio-tile)] px-6 pt-6", className)}>
      <div className="mx-auto max-w-[17rem]">{children}</div>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[var(--studio-ink)] to-transparent opacity-80" />
    </div>
  );
}

// ---------- data for each move ----------
function testItems(view: GrowthView): GrowthItem[] {
  return [...view.needsApproval, ...view.handled].filter((i) => i.opportunity?.mode === "test").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function ReplyArtifact({ view, look, item, pending, compact }: { view: GrowthView; look: BrandLook; item: GrowthItem | null; pending: boolean; compact?: boolean }) {
  const preview = sampleInquiry(view.brief, view.notifyEmail);
  const o = item?.opportunity;
  const message = (o?.message ?? String(preview.message)).replace(/\s*\(This is a Komendly test inquiry\.\)\s*$/, "");
  return (
    <EmailArtifact look={look} compact={compact} label="Sample inquiry" to="Test customer" inquiry={{ name: "A new customer", message }}
      subject={item?.subject || `Re: ${String(preview.service)}`} text={item?.text ?? null} pending={pending && !item} />
  );
}

function AdsArtifact({ view, look, compact }: { view: GrowthView; look: BrandLook; compact?: boolean }) {
  const ads = view.ads;
  const photo = view.onboarding.brand?.photos[0]?.url ?? null;
  if (ads) return (
    <ul className={cn("grid grid-cols-2", compact ? "gap-2" : "gap-3")}>
      {ads.images.map((a) => <li key={a.id}><img src={a.url} alt={`Your ad: ${a.headline}`} className="aspect-[4/5] w-full rounded-lg object-cover shadow-lg" /></li>)}
    </ul>
  );
  // No ads yet: their own photo and name, plainly labelled as not made yet.
  return (
    <div className="overflow-hidden rounded-xl shadow-xl" style={{ background: look.theme.primary, color: look.theme.primaryInk }}>
      {photo ? <img src={photo} alt="" className="aspect-[4/3] w-full object-cover" /> : <div aria-hidden className="aspect-[4/3] w-full" style={{ background: look.theme.accent }} />}
      <div className={cn(compact ? "space-y-1 p-3" : "space-y-2 p-5")}>
        <p className={compact ? "text-sm" : "text-2xl"} style={{ fontFamily: look.heading }}>10 ads from {hostOf(view.onboarding.siteUrl) || "your website"}</p>
        <p className={cn("opacity-85", compact ? "text-[11px]" : "text-sm")} style={{ fontFamily: look.body }}>Not made yet. Your photos, colours and words, ready to post.</p>
      </div>
    </div>
  );
}

function SampleArtifact({ id, view, look, compact }: { id: Exclude<MoveId, "reply" | "ads">; view: GrowthView; look: BrandLook; compact?: boolean }) {
  const v = dnaValues(view, {});
  const s = sampleEmail(id, { businessName: look.name, offer: v.offer, signature: view.brief.signature });
  return <EmailArtifact look={look} compact={compact} label="Sample" to={s.to} subject={s.subject} text={s.text} />;
}

// ---------- the screen ----------
export function FirstMoves({ view, patch, busy, refresh, onDesk, initialOpen = null }: { view: GrowthView; patch: Patch; busy: string | null; refresh: () => Promise<void>; onDesk: () => void; initialOpen?: MoveId | null }) {
  const look = useBrandLook(view);
  const v = dnaValues(view, {});
  const moves = movesFor(v.type);
  const [open, setOpen] = useState<MoveId | null>(initialOpen);
  const [ask, setAsk] = useState("");
  const [askNote, setAskNote] = useState<string | null>(null);
  const tests = testItems(view);
  const drafting = busy === "test_inquiry";

  // The first visit drafts a real reply to a labelled sample inquiry (test mode, never sent), so card 1 shows real work.
  const tried = useRef(false);
  useEffect(() => {
    if (tried.current || tests.length || !view.canDecide || !view.onboarding.briefConfirmed || busy !== null) return;
    tried.current = true;
    void patch({ action: "test_inquiry" }, "Ozzy drafted a reply to a sample inquiry.");
  }, [tests.length, view.canDecide, view.onboarding.briefConfirmed, busy, patch]);

  const go = (id: MoveId | null) => { setOpen(id); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const current = moves.find((m) => m.id === open) ?? null;
  if (current) return <MoveDetail move={current} view={view} look={look} patch={patch} busy={busy} refresh={refresh} onBack={() => go(null)} onDesk={onDesk} />;

  const submitAsk = (e: React.FormEvent) => {
    e.preventDefault();
    const id = matchMove(ask, moves);
    if (id) { setAskNote(null); go(id); } else setAskNote(ask.trim() ? "Ozzy can't do that one yet. These three are what he does today." : "Say what you want more of, like faster replies or more ads.");
  };

  return (
    <div className="space-y-12">
      <BrandFonts families={look.families} />
      <PageHead icon={Sparkles} title="Ozzy's first moves" sub={<>Picked for {look.name} from your Business DNA. Tap one to see it up close.</>} />

      <form onSubmit={submitAsk} className="mx-auto max-w-2xl">
        <div className="rounded-3xl border border-border bg-[var(--studio-tile)] p-3">
          <label htmlFor="moves-ask" className="sr-only">Tell Ozzy what you want more of</label>
          <textarea id="moves-ask" rows={2} value={ask} onChange={(e) => { setAsk(e.target.value); setAskNote(null); }} placeholder="Tell Ozzy what you want more of"
            className={cn("w-full resize-none rounded-xl bg-transparent px-2 py-1 text-base text-foreground placeholder:text-muted-foreground", FOCUS)} />
          <div className="flex justify-end">
            <button type="submit" className={cn("spellbar__cta inline-flex min-h-10 items-center gap-2 rounded-full px-5 text-sm font-semibold leading-tight", FOCUS)}><Sparkles aria-hidden className="size-4" />Find the move</button>
          </div>
        </div>
        <p role="status" className="mt-2 min-h-5 text-center text-sm text-muted-foreground">{askNote}</p>
      </form>

      <section aria-labelledby="moves-title" className="space-y-4">
        <h2 id="moves-title" className="text-lg text-muted-foreground">Suggestions based on your Business DNA</h2>
        <ul className="grid gap-4 md:grid-cols-3">
          {moves.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => go(m.id)} className={cn("group flex h-full w-full flex-col gap-4 rounded-3xl border border-border bg-card p-3 text-left text-card-foreground transition-colors duration-150 hover:border-[var(--studio-gold)]/50", FOCUS)}>
                <Thumb>
                  {m.id === "reply" ? <ReplyArtifact view={view} look={look} item={tests[0] ?? null} pending={drafting || (!tests.length && view.canDecide)} compact />
                    : m.id === "ads" ? <AdsArtifact view={view} look={look} compact />
                    : <SampleArtifact id={m.id} view={view} look={look} compact />}
                </Thumb>
                <span className="space-y-1.5 px-2 pb-3">
                  <span className="flex items-center gap-2">
                    <span className="text-lg font-medium leading-snug">{m.title}</span>
                    {!m.live && <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] leading-tight text-muted-foreground">Coming next</span>}
                  </span>
                  <span className="block text-sm leading-relaxed text-muted-foreground">{m.line}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

const NEEDS: Partial<Record<MoveId, { title: string; only?: string[] }>> = {
  reply: { title: "Forward your contact form" },
  proposals: { title: "Connect where your proposals and payments live", only: ["quickbooks", "stripe", "calcom"] },
  rebook: { title: "Connect where your past jobs live", only: ["jobber", "quickbooks", "stripe"] },
  checkout: { title: "Connect your payments", only: ["stripe"] },
};

function MoveDetail({ move, view, look, patch, busy, refresh, onBack, onDesk }: { move: Move; view: GrowthView; look: BrandLook; patch: Patch; busy: string | null; refresh: () => Promise<void>; onBack: () => void; onDesk: () => void }) {
  const tests = testItems(view);
  const [pick, setPick] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const item = tests.find((t) => t.id === pick) ?? tests[0] ?? null;
  const drafting = busy === "test_inquiry";
  const needs = NEEDS[move.id];
  const site = view.onboarding.siteUrl;
  const on = move.id === "reply" && Boolean(view.policy);

  const turnOn = async () => {
    if (move.id !== "reply") return;
    // Approval-first, as today: Ozzy drafts every reply and waits for the owner. (Owner-only; others just go to the desk.)
    if (view.isOwner && !view.policy) { if (!(await patch({ action: "policy", autoSend: false, agreed: true }, "Ozzy is on. Every reply waits for your OK."))) return; }
    onDesk();
  };

  return (
    <div className="space-y-8">
      <BrandFonts families={look.families} />
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={onBack} className={cn("inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm leading-tight text-muted-foreground hover:text-foreground", FOCUS)}><ArrowLeft aria-hidden className="size-4" />All first moves</button>
        {!move.live && <span className="rounded-full border border-border px-3 py-1 text-xs leading-tight text-muted-foreground">Coming next</span>}
      </div>
      <PageHead icon={Sparkles} title={move.title} sub={move.line} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        {/* The thing Ozzy made, big, with its versions underneath */}
        <div className="min-w-0 space-y-4">
          <div className="rounded-[2rem] border border-border bg-card p-4 sm:p-8">
            <div className="mx-auto max-w-xl">
              {move.id === "reply" ? (editing && item && item.state === "needs_approval"
                ? <ApprovalCard item={item} canDecide={view.canDecide} paused={view.paused} onDone={async () => { setEditing(false); await refresh(); }} />
                : <ReplyArtifact view={view} look={look} item={item} pending={drafting} />)
                : move.id === "ads" ? <AdsArtifact view={view} look={look} />
                : <SampleArtifact id={move.id} view={view} look={look} />}
            </div>
          </div>
          {move.id === "reply" && (
            <ul className="flex gap-3 overflow-x-auto pb-1" aria-label="Versions">
              <li className="shrink-0">
                <button type="button" disabled={busy !== null || !view.canDecide} onClick={() => { setPick(null); void patch({ action: "test_inquiry" }, "New draft ready."); }}
                  className={cn("flex h-24 w-36 flex-col items-center justify-center gap-1 rounded-2xl bg-[var(--studio-gold)]/15 text-sm leading-tight text-[var(--studio-gold)] hover:bg-[var(--studio-gold)]/25 disabled:opacity-60", FOCUS)}>
                  {drafting ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <Plus aria-hidden className="size-5" />}{drafting ? "Writing…" : "Regenerate"}
                </button>
              </li>
              {tests.slice(0, 6).map((t, i) => (
                <li key={t.id} className="shrink-0">
                  <button type="button" onClick={() => { setPick(t.id); setEditing(false); }} aria-pressed={item?.id === t.id}
                    className={cn("flex h-24 w-36 flex-col justify-between rounded-2xl border bg-[var(--studio-tile)] p-3 text-left text-xs leading-tight", FOCUS, item?.id === t.id ? "border-[var(--studio-gold)]" : "border-border hover:border-[var(--studio-gold)]/50")}>
                    <span className="line-clamp-2">{t.subject}</span>
                    <span suppressHydrationWarning className="flex gap-2 text-muted-foreground"><span>V{tests.length - i}</span><span>{when(t.createdAt)}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* What Ozzy does, what it needs, and the one action */}
        <div className="min-w-0 space-y-4">
          <div className={TILE}>
            <h2 className="text-lg font-medium">What Ozzy will do</h2>
            <ul className="mt-3 space-y-2">
              {move.does.map((d) => <li key={d} className="flex gap-3 text-sm leading-relaxed"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" />{d}</li>)}
            </ul>
            {!move.live && <p className="mt-4 text-sm text-muted-foreground">Ozzy doesn&apos;t send these yet. The email shown here is a sample of how they&apos;ll read, written from your Business DNA.</p>}
            {move.id === "reply" && <p className="mt-4 text-sm text-muted-foreground">The inquiry above is a labelled sample. Nothing was sent to anyone.</p>}
          </div>
          {needs && (
            <div className={TILE}>
              <h2 className="text-lg font-medium">What it needs: {needs.title.charAt(0).toLowerCase() + needs.title.slice(1)}</h2>
              <div className="mt-3 text-sm">{move.id === "reply" ? <WebFormSteps view={view} /> : <ConnectGrid view={view} patch={patch} busy={busy} compact single only={needs.only} />}</div>
            </div>
          )}
          {move.id === "ads" && (
            <div className={TILE}>
              <h2 className="text-lg font-medium">What it needs</h2>
              <p className="mt-2 text-sm text-muted-foreground">Nothing more. Ozzy works from {hostOf(site) || "your website"}.</p>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        {move.id === "reply" && item?.state === "needs_approval" && view.canDecide && (
          <button type="button" onClick={() => setEditing((e) => !e)} className={cn(PILL_QUIET, FOCUS)}>{editing ? "Back to preview" : "Edit or approve"}</button>
        )}
        {move.id === "reply" && (
          <button type="button" onClick={turnOn} disabled={busy !== null} className={cn("spellbar__cta", PILL, FOCUS, "disabled:opacity-60")}>
            {busy === "policy" && <Loader2 aria-hidden className="size-4 animate-spin" />}{on ? "Open my desk" : "Turn on"}
          </button>
        )}
        {move.id === "ads" && (view.ads
          ? <a href={`/ads/runs/${view.ads.runId}`} className={cn("spellbar__cta", PILL, FOCUS)}>Open my ads</a>
          : <a href={`/ads/start?url=${encodeURIComponent(site ?? "")}`} className={cn("spellbar__cta", PILL, FOCUS)}>Make 10 free ads</a>)}
        {!move.live && <button type="button" onClick={onBack} className={cn(PILL_QUIET, FOCUS)}>Back to first moves</button>}
      </div>
    </div>
  );
}
