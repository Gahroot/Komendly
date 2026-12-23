"use client";
import { ArrowDown } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { messageKey, threadOrder } from "@/lib/studio/thread";
import { useStickToBottom } from "./use-stick-to-bottom";
import { useStudioThread } from "./use-studio-thread";
import { useUploads } from "./use-uploads";
import { GoogleConnectHost } from "./google-connect";
import { AwayStrip, CaptainBar, KnowsDrawer } from "./captain/captain-bar";
import { CaptainStarters } from "./captain/suggestions";
import { useCaptainState } from "./captain/use-captain-state";

export function StudioChat({ initial, sessions, captain }: { initial: ThreadData; sessions: SessionSummary[]; captain?: boolean }) {
  const [line, setLine] = useState<string | null>(null);
  const t = useStudioThread(initial, { onLine: setLine });
  const [value, setValue] = useState("");
  const [referenceDraft, setReferenceDraft] = useState<ReferenceDraft | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const uploads = useUploads({ sessionId: initial.session.id, onUploaded: (u) => t.addUploads([u]), onError: (m) => toast.error(m) });
  const { scrollRef, contentRef, atBottom, scrollToBottom, sync } = useStickToBottom();
  const sentPending = useRef(false);
  const draftKey = `studio-draft:${initial.session.id}`;
  // Captain Ozzy (owner + flag): goal/Meta/approvals bar, memory drawer, away strip. Re-read when a turn starts or ends.
  const cs = useCaptainState(!!captain, t.active);
  const captainOn = cs.result.status !== "off";
  // Once a video is made in this chat, the next message goes to the video director (and may use credits), not to Captain.
  const videoChat = t.renders.length > 0 || t.messages.some((m) => m.role === "assistant" && !m.captain && m.status !== "queued");
  const captainComposer = captainOn && !videoChat;
  const [drawer, setDrawer] = useState<{ open: boolean; focus?: "approvals" }>({ open: false });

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
      // Jump (not glide): the new message and Ozzy's placeholder are in view in the same frame they appear.
      scrollToBottom();
      const r = await t.send(text, ids);
      if (!r.ok && !r.paywall && !r.duplicate) toast.error(r.error);
      return r.ok || !!r.duplicate;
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
    if (!text.trim() || t.sending) return;
    const ids = uploads.readyIds;
    const citations = referenceDraft;
    setValue("");
    uploads.clear();
    if (await submit(text, ids)) setReferenceDraft((current) => current === citations ? null : current);
    else setValue(text);
  };
  // Stopped before he read them: the words go back in the box.
  const stop = async () => {
    const unread = await t.stop();
    if (unread.length) setValue((v) => [...unread, v].filter((x) => x.trim()).join("\n\n"));
  };
  const prefill = (text: string) => {
    setReferenceDraft(null);
    setValue(text);
    // Focus inside the click itself: iOS only opens the keyboard for a synchronous focus in a user gesture.
    textareaRef.current?.focus();
  };

  // Row callbacks that never change identity, so memoized rows only re-render when their own message changes.
  const latest = useRef({ submit, prefill, t });
  useEffect(() => {
    latest.current = { submit, prefill, t };
  });
  const rowActions = useMemo(() => ({
    onSend: (x: string) => void latest.current.submit(x),
    onPrefill: (x: string) => latest.current.prefill(x),
    onEdit: (x: string) => latest.current.prefill(x),
    onRegenerate: () => void latest.current.t.regenerate(),
    onRetry: () => void latest.current.t.makeAgain().then((r) => { if (!r.ok && !r.paywall && !r.duplicate) toast.error(r.error); }),
    onStartOver: () => void latest.current.t.startOver().then((r) => { if (!r.ok && !r.paywall && !r.duplicate) toast.error(r.error); }),
  }), []);

  // Keep the newest content in view in the same frame it renders (before paint), and once more after late layout.
  useLayoutEffect(() => {
    sync();
    const raf = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(raf);
  }, [t.messages, t.renders, t.paywall, sync]);

  const { thread, waiting } = useMemo(() => threadOrder(t.messages), [t.messages]);
  const lastIdx = thread.length - 1;
  let lastUserIdx = -1;
  for (let i = thread.length - 1; i >= 0; i--) {
    if (thread[i]?.role === "user" && !thread[i]?.handoff) {
      lastUserIdx = i;
      break;
    }
  }
  const price = studioNextPrice({ priorRenders: studioDeliveredTurns(t.renders), freeVideosLeft: t.account.freeVideosLeft, isPaidWorkspace: t.account.paid, unlimited: t.account.unlimited, autopilot: t.session.autopilot });
  const lastReply = thread[lastIdx];
  const failedLast = lastReply?.role === "assistant" && lastReply.status === "error";
  const regenLabel = `Make another version${price.free ? "" : ` (${price.credits} credit${price.credits === 1 ? "" : "s"})`}`;
  const watermarkedDelivered = t.renders.some((r) => r.free || r.watermarked);

  return (
    <StudioShell sessions={sessions} activeId={t.session.id} activeSession={t.session} title={t.session.title} account={t.account}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {captainOn && (
          <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pt-3">
            <CaptainBar result={cs.result} onOpen={(focus) => setDrawer({ open: true, focus })} onRetry={() => void cs.reload()} />
          </div>
        )}
        <div ref={scrollRef} className="studio-scroll flex-1 overflow-y-auto" role="log" aria-label="Conversation with Ozzy" aria-live="off">
          <div ref={contentRef} className="mx-auto w-full max-w-3xl space-y-8 px-4 pb-8 pt-6">
            {cs.result.status === "ready" && <AwayStrip away={cs.result.state.away} />}
            {t.renders.length > 0 && (
              <nav aria-label="Versions" className="flex gap-2 overflow-x-auto pb-1">
                {t.renders.map((r) => (
                  <a key={r.id} href={`#render-${r.id}`} className="studio-chip shrink-0 font-mono">v{r.version} · {r.ratio}</a>
                ))}
              </nav>
            )}
            {thread.length === 0 && (captainOn ? (
              <div className="space-y-5 pt-12 text-center" data-testid="captain-empty">
                <p className="font-display text-2xl text-[oklch(0.9_0.03_80)]">Ask Ozzy about your ads, or tell him what to make.</p>
                <p className="mx-auto max-w-md text-[15px] leading-6 text-[oklch(0.84_0.03_80)]">He reads your real results, makes new ads and videos, and plans your next month. Anything that spends money waits for your OK.</p>
                <CaptainStarters variant="chips" onPick={prefill} />
              </div>
            ) : (
              <p className="pt-16 text-center font-display text-2xl text-[oklch(0.9_0.03_80)]">Tell Ozzy what to make.</p>
            ))}
            {thread.map((m, i) => m.handoff ? null : (
              <div key={messageKey(m)} className="studio-msg-in" data-msg-role={m.role}>
                {m.role === "user" ? (
                  <UserMessage m={m} uploads={t.uploads} canEdit={i === lastUserIdx && !t.active} onEdit={rowActions.onEdit} />
                ) : (
                  <AssistantMessage m={m} sessionId={t.session.id} renders={t.renders} isLast={i === lastIdx} busy={t.active} onSend={rowActions.onSend} onPrefill={rowActions.onPrefill} onRegenerate={rowActions.onRegenerate} retryLabel={failedLast ? studioRetryLabel(price) : undefined} onRetry={rowActions.onRetry} regenLabel={regenLabel} waitLine={studioWaitLine(t.renders.length === 0 && ["building", "rendering", "reviewing"].includes(m.phase ?? ""))} stalled={t.stalled} onStartOver={rowActions.onStartOver} />
                )}
              </div>
            ))}
            {waiting.map((m) => (
              <div key={messageKey(m)} className="studio-msg-in" data-msg-role="user" data-waiting>
                <UserMessage m={m} uploads={t.uploads} canEdit={false} onEdit={rowActions.onEdit} />
              </div>
            ))}
            {watermarkedDelivered && !t.active && !t.paywall && <LaunchOfferCard account={t.account} placement="studio_chat" studioId={t.session.id} />}
            {t.paywall && <PaywallCard account={t.account} studioId={t.session.id} neededCredits={t.paywall.neededCredits} onClose={() => { try { localStorage.removeItem(draftKey); } catch { /* ignore */ } t.setPaywall(null); }} />}
          </div>
        </div>
        {!atBottom && (
          <button type="button" onClick={() => scrollToBottom(true)} className="absolute bottom-40 left-1/2 z-10 grid size-10 -translate-x-1/2 place-items-center rounded-full border border-white/15 bg-[oklch(0.22_0.08_295/0.95)] text-white shadow-lg hover:bg-[oklch(0.28_0.1_295)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-gold)]" aria-label="Scroll to latest">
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
            onStop={() => void stop()}
            streaming={t.active || t.sending}
            whileBusy
            disabled={t.sending}
            chips={uploads.chips}
            onFiles={uploads.add}
            onRemoveChip={uploads.remove}
            uploading={uploads.busy}
            textareaRef={textareaRef}
            placeholder={t.active ? "Add something while Ozzy works…" : captainComposer ? "Ask Ozzy about your ads, or for a new ad or video…" : t.messages.length ? "Ask for changes, or a new version…" : undefined}
          />
          <p className="mt-1.5 text-center text-[11px] text-[oklch(0.7_0.03_290)]">
            {t.connection === "reconnecting" ? "Reconnecting to Ozzy…" : t.active ? "Send a message any time. Ozzy works it in as he goes, no need to stop him." : captainComposer && !uploads.chips.length ? "Questions, plans and approvals are free. A video uses credits only when Ozzy makes one. Ad spend is separate." : studioPriceLine(price)}
          </p>
        </div>
      </div>
      <GoogleConnectHost
        onReady={() => { if (!value.trim()) prefill("My Google Ads account is ready. What should we do next?"); }}
        onLeave={() => { try { if (value.trim()) localStorage.setItem(draftKey, value); } catch { /* private mode */ } }}
      />
      {captainOn && (
        <KnowsDrawer
          open={drawer.open}
          focus={drawer.focus}
          onOpenChange={(open) => setDrawer((d) => ({ ...d, open }))}
          result={cs.result}
          sessionId={t.session.id}
          onForget={cs.forget}
          onAsk={prefill}
          onRetry={() => void cs.reload()}
        />
      )}
    </StudioShell>
  );
}
