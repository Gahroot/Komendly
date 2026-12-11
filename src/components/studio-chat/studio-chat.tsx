"use client";
import { ArrowDown } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ozzy } from "@/components/ozzy";
import { Composer } from "./composer";
import { AssistantMessage, UserMessage } from "./message";
import { LaunchOfferCard, PaywallCard } from "./offer-card";
import { OzzyPerch } from "./ozzy-perch";
import { DraftCitations, ReferenceResearch, type ReferenceDraft } from "./reference-research";
import { StudioShell } from "./shell";
import { studioDeliveredTurns, studioNextPrice, studioPriceLine, studioRetryLabel, studioWaitLine } from "@/lib/studio/contracts";
import { pendingKey } from "./studio-home";
import type { SessionSummary, ThreadData } from "./types";
import { useStickToBottom } from "./use-stick-to-bottom";
import { useStudioThread } from "./use-studio-thread";
import { useUploads } from "./use-uploads";

export function StudioChat({ initial, sessions }: { initial: ThreadData; sessions: SessionSummary[] }) {
  const [line, setLine] = useState<string | null>(null);
  const t = useStudioThread(initial, { onLine: setLine });
  const [value, setValue] = useState("");
  const [referenceDraft, setReferenceDraft] = useState<ReferenceDraft | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const uploads = useUploads({ sessionId: initial.session.id, onUploaded: (u) => t.addUploads([u]), onError: (m) => toast.error(m) });
  const { scrollRef, contentRef, atBottom, scrollToBottom } = useStickToBottom();
  const sentPending = useRef(false);
  const draftKey = `studio-draft:${initial.session.id}`;

  // Paid at the paywall and came back: the request she typed is still in the box.
  useEffect(() => {
    try {
      const draft = localStorage.getItem(draftKey);
      if (!draft) return;
      localStorage.removeItem(draftKey);
      setTimeout(() => setValue((v) => v || draft), 0);
      if (new URLSearchParams(window.location.search).get("checkout") === "success") toast.success("Payment received. Your request is back in the box. Tap send.");
    } catch {
      /* private mode: nothing to restore */
    }
  }, [draftKey]);
  // Remember what she typed while the paywall is open (the page is left for Stripe).
  useEffect(() => {
    if (!t.paywall) return;
    try {
      if (value.trim()) localStorage.setItem(draftKey, value);
    } catch {
      /* ignore */
    }
  }, [t.paywall, value, draftKey]);

  const submit = useCallback(
    async (text: string, ids: string[] = []) => {
      scrollToBottom();
      const r = await t.send(text, ids);
      if (!r.ok && !r.paywall) toast.error(r.error);
      return r.ok;
    },
    [t, scrollToBottom],
  );

  // Handoff from /studio (hero composer or ?prompt=): send once.
  useEffect(() => {
    if (sentPending.current) return;
    sentPending.current = true;
    const raw = sessionStorage.getItem(pendingKey(initial.session.id));
    if (!raw) return;
    sessionStorage.removeItem(pendingKey(initial.session.id));
    try {
      const p = JSON.parse(raw) as { content?: string; uploadIds?: string[] };
      const content = p.content;
      if (content) void submit(content, p.uploadIds ?? []).then((ok) => { if (!ok) setValue(content); });
    } catch {
      /* ignore */
    }
  }, [initial.session.id, submit]);

  useEffect(() => {
    if (initial.messages.length === 0) ozzy.emit({ type: "page:landing" });
  }, [initial.messages.length]);

  const send = async () => {
    const text = value;
    const ids = uploads.readyIds;
    const citations = referenceDraft;
    setValue("");
    uploads.clear();
    if (await submit(text, ids)) setReferenceDraft((current) => current === citations ? null : current);
    else setValue(text);
  };
  const prefill = (text: string) => {
    setReferenceDraft(null);
    setValue(text);
    // Focus inside the click itself: iOS only opens the keyboard for a synchronous focus in a user gesture.
    textareaRef.current?.focus();
  };

  const lastIdx = t.messages.length - 1;
  const lastUserIdx = t.messages.map((m) => m.role).lastIndexOf("user");
  const price = studioNextPrice({ priorRenders: studioDeliveredTurns(t.renders), freeVideosLeft: t.account.freeVideosLeft, isPaidWorkspace: t.account.paid, unlimited: t.account.unlimited, autopilot: t.session.autopilot });
  const lastReply = t.messages[lastIdx];
  const failedLast = lastReply?.role === "assistant" && lastReply.status === "error";
  const regenLabel = `Make another version${price.free ? "" : ` (${price.credits} credit${price.credits === 1 ? "" : "s"})`}`;
  const watermarkedDelivered = t.renders.some((r) => r.free || r.watermarked);

  return (
    <StudioShell sessions={sessions} activeId={t.session.id} activeSession={t.session} title={t.session.title} account={t.account}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={scrollRef} className="studio-scroll flex-1 overflow-y-auto" role="log" aria-label="Conversation with Ozzy" aria-live="off">
          <div ref={contentRef} className="mx-auto w-full max-w-3xl space-y-8 px-4 pb-8 pt-6">
            {t.renders.length > 0 && (
              <nav aria-label="Versions" className="flex gap-2 overflow-x-auto pb-1">
                {t.renders.map((r) => (
                  <a key={r.id} href={`#render-${r.id}`} className="studio-chip shrink-0 font-mono">v{r.version} · {r.ratio}</a>
                ))}
              </nav>
            )}
            {t.messages.length === 0 && (
              <p className="pt-16 text-center font-display text-2xl text-[oklch(0.9_0.03_80)]">Tell Ozzy what to make.</p>
            )}
            {t.messages.map((m, i) => (
              <div key={m.id} className="studio-msg-in">
                {m.role === "user" ? (
                  <UserMessage m={m} uploads={t.uploads} canEdit={i === lastUserIdx && !t.active} onEdit={() => prefill(m.content)} />
                ) : (
                  <AssistantMessage m={m} sessionId={t.session.id} renders={t.renders} isLast={i === lastIdx} busy={t.active} onSend={(x) => void submit(x)} onPrefill={prefill} onRegenerate={() => void t.regenerate()} retryLabel={failedLast ? studioRetryLabel(price) : undefined} onRetry={() => void t.makeAgain().then((r) => { if (!r.ok && !r.paywall) toast.error(r.error); })} regenLabel={regenLabel} waitLine={studioWaitLine(t.renders.length === 0 && ["building", "rendering", "reviewing"].includes(m.phase ?? ""))} stalled={t.stalled} onStartOver={() => void t.startOver().then((r) => { if (!r.ok && !r.paywall) toast.error(r.error); })} />
                )}
              </div>
            ))}
            {watermarkedDelivered && !t.active && !t.paywall && <LaunchOfferCard account={t.account} placement="studio_chat" studioId={t.session.id} />}
            {t.paywall && <PaywallCard account={t.account} studioId={t.session.id} neededCredits={t.paywall.neededCredits} onClose={() => { try { localStorage.removeItem(draftKey); } catch { /* ignore */ } t.setPaywall(null); }} />}
          </div>
        </div>
        {!atBottom && (
          <button type="button" onClick={() => scrollToBottom()} className="absolute bottom-40 left-1/2 z-10 grid size-10 -translate-x-1/2 place-items-center rounded-full border border-white/15 bg-[oklch(0.22_0.08_295/0.95)] text-white shadow-lg hover:bg-[oklch(0.28_0.1_295)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-gold)]" aria-label="Scroll to latest">
            <ArrowDown className="size-4" />
          </button>
        )}
        <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-4">
          <OzzyPerch line={line} size={56} />
          <div className="mb-2 flex justify-start">
            <ReferenceResearch sessionId={t.session.id} initialBrief={value} canDraft={!t.active} onDraft={(draft) => {
              setValue(draft.text);
              setReferenceDraft(draft);
            }} />
          </div>
          {referenceDraft && <DraftCitations draft={referenceDraft} onClear={() => setReferenceDraft(null)} />}
          <Composer
            value={value}
            onChange={setValue}
            onSubmit={() => void send()}
            onStop={() => void t.stop()}
            streaming={t.active}
            chips={uploads.chips}
            onFiles={uploads.add}
            onRemoveChip={uploads.remove}
            uploading={uploads.busy}
            textareaRef={textareaRef}
            placeholder={t.messages.length ? "Ask for changes, or a new version…" : undefined}
          />
          <p className="mt-1.5 text-center text-[11px] text-[oklch(0.7_0.03_290)]">
            {t.connection === "reconnecting" ? "Reconnecting to Ozzy…" : studioPriceLine(price)}
          </p>
        </div>
      </div>
    </StudioShell>
  );
}
