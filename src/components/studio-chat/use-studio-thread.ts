"use client";
// The chat engine of Ozzy Studio: optimistic sends, SSE tail with Last-Event-ID resume, stop, regenerate.
// Ordering rules (each one fixed a blank or vanishing reply):
//  - The tail opens only once the send has landed. Opened earlier, the server still saw the chat idle, ended the stream,
//    and the refetch that followed wiped the optimistic rows: the new turn vanished until a later resync.
//  - A refetch never overwrites a newer local state: it is merged (mergeServerThread), dropped if a send started while
//    it was in flight, and deferred while a send is pending.
//  - Stream events are applied in one batch per frame, not one React update per event.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ozzy } from "@/components/ozzy";
import { STUDIO_STALL_MS } from "@/lib/studio/contracts";
import { applyEvents, isActiveStatus, mergeServerThread, OPTIMISTIC_PREFIX, ozzyEventFor, type RenderView, type ThreadEvent, type ThreadMessage, type UploadView } from "@/lib/studio/thread";
import { api } from "./api";
import type { Paywall, SessionSummary, ThreadData } from "./types";

export type SendResult = { ok: true } | { ok: false; error: string; paywall?: boolean; duplicate?: boolean };

let tmpSeq = 0;
const tmpId = (kind: "u" | "a") => `${OPTIMISTIC_PREFIX}${kind}-${Date.now()}-${++tmpSeq}`;

function blankMessage(id: string, role: "user" | "assistant", content: string, uploadIds: string[] = []): ThreadMessage {
  return {
    id, role, content, status: role === "user" ? "done" : "queued", createdAt: new Date().toISOString(), uploadIds, steps: [], previews: [],
    question: null, renderIds: [], phase: role === "assistant" ? "thinking" : null, phaseLabel: null, error: null, final: role === "user",
  };
}

function renderFromEvent(e: ThreadEvent): RenderView | null {
  const d = e.data;
  if (typeof d.renderId !== "string") return null;
  return {
    id: d.renderId,
    version: typeof d.version === "number" ? d.version : 1,
    ratio: typeof d.ratio === "string" ? d.ratio : "9:16",
    seconds: typeof d.seconds === "number" ? d.seconds : 0,
    watermarked: d.watermarked === true,
    free: d.free === true || d.watermarked === true,
    messageId: e.messageId,
    posterKey: typeof d.posterKey === "string" ? d.posterKey : null,
    shareToken: null,
    createdAt: new Date().toISOString(),
    ...(typeof d.label === "string" && d.label ? { label: d.label } : {}),
  };
}

export function useStudioThread(initial: ThreadData, opts: { onLine?: (line: string | null) => void } = {}) {
  const sessionId = initial.session.id;
  const [session, setSession] = useState<SessionSummary>(initial.session);
  const [messages, setMessages] = useState<ThreadMessage[]>(() => applyEvents(initial.messages, initial.events));
  const [renders, setRenders] = useState<RenderView[]>(initial.renders);
  const [uploads, setUploads] = useState<Record<string, UploadView>>(() => Object.fromEntries(initial.uploads.map((u) => [u.id, u])));
  const [account, setAccount] = useState(initial.account);
  const [paywall, setPaywall] = useState<Paywall | null>(null);
  const [connection, setConnection] = useState<"idle" | "live" | "reconnecting">("idle");
  // Last sign of life from the engine (an event on the stream, or the newest one stored before this page loaded): 20 min of silence = "taking longer than usual".
  const [lastProgressAt, setLastProgressAt] = useState(() => {
    const newestReply = [...initial.messages].reverse().find((m) => m.role === "assistant");
    return Math.max(Date.parse(initial.lastEventAt ?? "") || 0, newestReply ? Date.parse(newestReply.createdAt) || 0 : 0) || Date.now();
  });
  const [clock, setClock] = useState(() => Date.now());
  const lastEventId = useRef(initial.lastEventId);
  const [streamGen, setStreamGen] = useState(0);
  const es = useRef<EventSource | null>(null);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attempts = useRef(0);
  // The reconnect timer calls the latest `connect` through this ref (connect can't reference itself while being declared).
  const connectRef = useRef<() => void>(() => undefined);
  const knownIds = useRef(new Set<string>());
  const resyncing = useRef(false);
  // Sends in flight (state: the tail waits for it; ref: synchronous guards). `localGen` bumps on every local change a
  // refetch must not undo; a refetch started before the bump is dropped.
  const [sending, setSending] = useState(0);
  const sendingRef = useRef(0);
  const localGen = useRef(0);
  const refreshAfterSend = useRef(false);
  // Stream events waiting for the next frame.
  const queue = useRef<ThreadEvent[]>([]);
  const flushHandle = useRef<{ raf: number; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const onLine = useRef(opts.onLine);
  // Latest values for the stream handlers, synced after each commit (not during render).
  useLayoutEffect(() => {
    knownIds.current = new Set(messages.map((m) => m.id));
  }, [messages]);
  useLayoutEffect(() => {
    onLine.current = opts.onLine;
  });

  const flush = useCallback(() => {
    const h = flushHandle.current;
    if (h) {
      cancelAnimationFrame(h.raf);
      if (h.timer) clearTimeout(h.timer);
    }
    flushHandle.current = null;
    const batch = queue.current;
    if (!batch.length) return;
    queue.current = [];
    setMessages((prev) => applyEvents(prev, batch));
  }, []);
  /** Apply on the next frame; a hidden tab gets no frames, so a timer backs it up (the reply is there when she comes back). */
  const schedule = useCallback(() => {
    if (flushHandle.current) return;
    flushHandle.current = { raf: requestAnimationFrame(flush), timer: setTimeout(flush, 100) };
  }, [flush]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!mountedRef.current) return;
      if (sendingRef.current > 0) {
        refreshAfterSend.current = true;
        return;
      }
      const gen = localGen.current;
      const r = await api<ThreadData>(`/api/studio/sessions/${sessionId}`);
      if (!mountedRef.current || !r.ok) return;
      // Something changed locally while it was in flight (a send, a stop): this snapshot is older. Fetch again.
      if (gen !== localGen.current || sendingRef.current > 0) continue;
      flush();
      lastEventId.current = r.data.lastEventId;
      setSession(r.data.session);
      setMessages((prev) => mergeServerThread(prev, applyEvents(r.data.messages, r.data.events)));
      setRenders(r.data.renders);
      setUploads(Object.fromEntries(r.data.uploads.map((u) => [u.id, u])));
      setAccount(r.data.account);
      return;
    }
  }, [sessionId, flush]);

  const close = useCallback(() => {
    flush();
    es.current?.close();
    es.current = null;
    if (retry.current) clearTimeout(retry.current);
    retry.current = null;
    if (endTimer.current) clearTimeout(endTimer.current);
    endTimer.current = null;
    setConnection("idle");
  }, [flush]);

  const connect = useCallback(() => {
    if (es.current || !mountedRef.current) return;
    const source = new EventSource(`/api/studio/sessions/${sessionId}/stream?after=${encodeURIComponent(lastEventId.current)}`);
    es.current = source;
    source.onopen = () => {
      attempts.current = 0;
      setConnection("live");
    };
    source.onmessage = (msg) => {
      let e: ThreadEvent;
      try {
        e = JSON.parse(msg.data) as ThreadEvent;
      } catch {
        return;
      }
      // An event for a message we don't have (e.g. the chat mounted from a snapshot taken before the handoff send
      // landed, or a steer event arrived before the optimistic send returned its real id): re-sync and resume.
      const unknownSteerUser = e.type === "steer" && typeof e.data.userMessageId === "string" && !knownIds.current.has(e.data.userMessageId);
      if ((e.messageId && !knownIds.current.has(e.messageId)) || unknownSteerUser) {
        if (!resyncing.current) {
          resyncing.current = true;
          close();
          void refresh().finally(() => {
            resyncing.current = false;
            if (mountedRef.current) setStreamGen((g) => g + 1);
          });
        }
        return;
      }
      if (msg.lastEventId) lastEventId.current = msg.lastEventId;
      setLastProgressAt(Date.now());
      queue.current.push(e);
      // The end of a turn shows at once (and unlocks the composer without waiting for the refetch); progress shares a frame.
      if (e.type === "done" || e.type === "error") {
        flush();
        setSession((s) => (s.status === "queued" || s.status === "working" ? { ...s, status: "idle" } : s));
      } else schedule();
      if (e.type === "render") {
        const r = renderFromEvent(e);
        if (r) setRenders((prev) => (prev.some((x) => x.id === r.id) ? prev : [...prev, r].sort((a, b) => a.version - b.version)));
      }
      if (e.type === "charge") {
        const d = e.data;
        setAccount((a) => ({ ...a, balance: typeof d.balanceAfter === "number" ? d.balanceAfter : a.balance, freeVideosLeft: typeof d.freeVideosLeft === "number" ? d.freeVideosLeft : a.freeVideosLeft }));
      }
      const oz = ozzyEventFor(e);
      if (oz) {
        ozzy.emit(oz.event);
        onLine.current?.(oz.line ?? null);
      }
      if (e.type === "status" && (e.data.phase === "thinking" || e.data.phase === "building")) setSession((s) => ({ ...s, status: "working" }));
    };
    source.addEventListener("end", () => {
      close();
      // The stream can end before our own send lands (session still idle): re-sync, then the tail effect reconnects if needed.
      void refresh().then(() => {
        if (!mountedRef.current) return;
        if (endTimer.current) clearTimeout(endTimer.current);
        endTimer.current = setTimeout(() => {
          endTimer.current = null;
          if (mountedRef.current) setStreamGen((g) => g + 1);
        }, 400);
      });
    });
    source.onerror = () => {
      // Browser auto-reconnects (with Last-Event-ID) while CONNECTING; if it gave up, back off and retry ourselves.
      setConnection("reconnecting");
      if (source.readyState === EventSource.CLOSED) {
        es.current = null;
        const wait = Math.min(15_000, 1000 * 2 ** attempts.current++);
        retry.current = setTimeout(() => connectRef.current(), wait);
      }
    };
  }, [sessionId, close, refresh, flush, schedule]);
  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  const active = messages.some((m) => m.role === "assistant" && isActiveStatus(m.status)) || session.status === "queued" || session.status === "working";

  // Tick once a minute while a turn is in flight so the stall check can fire without any new event.
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setClock(Date.now()), 60_000);
    return () => clearInterval(t);
  }, [active]);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  // Sent while he worked but not read before he finished: the server starts it by itself within seconds. Watch for it.
  const unread = messages.some((m) => m.role === "user" && m.status === "queued");
  useEffect(() => {
    if (active || !unread || sending > 0) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 2_000);
    return () => clearInterval(t);
  }, [active, unread, sending, refresh]);
  const stalled = active && clock - lastProgressAt > STUDIO_STALL_MS;

  // Tail while a turn is in flight (also after a reload mid-turn), once our own send has landed.
  useEffect(() => {
    if (active && sending === 0) connect();
  }, [active, sending, connect, streamGen]);
  useEffect(() => close, [close]);

  // Back on the tab or network: reconnect now (not after the backoff) and re-sync.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || es.current) return;
      if (retry.current) clearTimeout(retry.current);
      retry.current = null;
      attempts.current = 0;
      void refresh().then(() => {
        if (mountedRef.current) setStreamGen((g) => g + 1);
      });
    };
    window.addEventListener("online", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const activeRef = useRef(false);
  /** Start/finish a send: the tail waits for it, refetches are deferred, and a refetch that was skipped runs after. */
  const beginSend = useCallback(() => {
    sendingRef.current++;
    localGen.current++;
    setSending((n) => n + 1);
  }, []);
  const endSend = useCallback(() => {
    sendingRef.current = Math.max(0, sendingRef.current - 1);
    setSending((n) => Math.max(0, n - 1));
    if (sendingRef.current === 0 && refreshAfterSend.current) {
      refreshAfterSend.current = false;
      void refresh();
    }
  }, [refresh]);

  const send = useCallback(
    async (content: string, uploadIds: string[] = []): Promise<SendResult> => {
      const text = content.trim();
      if (!text) return { ok: false, error: "Type a message first." };
      // A second Enter/tap while the first send is in flight: already on its way, nothing to do.
      if (sendingRef.current > 0) return { ok: false, error: "", duplicate: true };
      const tmpUser = tmpId("u");
      // Ozzy is busy: it goes to him as he works, no need to stop him first.
      if (activeRef.current) {
        beginSend();
        setMessages((prev) => [...prev, { ...blankMessage(tmpUser, "user", text, uploadIds), status: "queued" }]);
        const q = await api<{ userMessage: ThreadMessage; assistantMessage?: ThreadMessage; session: SessionSummary }>(`/api/studio/sessions/${sessionId}/messages`, { body: { content: text, uploadIds, whileBusy: true } });
        localGen.current++;
        if (!q.ok) {
          setMessages((prev) => prev.filter((m) => m.id !== tmpUser));
          endSend();
          if (q.status === 402) setPaywall({ code: q.code, neededCredits: typeof q.body.neededCredits === "number" ? q.body.neededCredits : 5 });
          return { ok: false, error: q.error, ...(q.status === 402 ? { paywall: true } : {}) };
        }
        const { userMessage, assistantMessage, session: s } = q.data;
        setMessages((prev) => [
          ...prev.filter((m) => m.id !== userMessage.id).map((m) => (m.id === tmpUser ? { ...userMessage, clientKey: tmpUser } : m)),
          ...(assistantMessage && !prev.some((m) => m.id === assistantMessage.id) ? [{ ...assistantMessage, phase: "thinking" as const }] : []),
        ]);
        setSession(s);
        endSend();
        return { ok: true };
      }
      const tmpAsst = tmpId("a");
      beginSend();
      setPaywall(null);
      setLastProgressAt(Date.now());
      setMessages((prev) => [...prev, blankMessage(tmpUser, "user", text, uploadIds), blankMessage(tmpAsst, "assistant", "")]);
      ozzy.emit({ type: "url:submit" });
      onLine.current?.("On it!");
      const r = await api<{ userMessage: ThreadMessage; assistantMessage: ThreadMessage; session: SessionSummary }>(`/api/studio/sessions/${sessionId}/messages`, {
        body: { content: text, uploadIds },
      });
      if (!r.ok) {
        endSend();
        setMessages((prev) => prev.filter((m) => m.id !== tmpUser && m.id !== tmpAsst));
        if (r.status === 402) {
          setPaywall({ code: r.code, neededCredits: typeof r.body.neededCredits === "number" ? r.body.neededCredits : 5 });
          ozzy.emit({ type: "upsell:shown" });
          onLine.current?.("We'll need a few credits for that one.");
          return { ok: false, error: r.error, paywall: true };
        }
        ozzy.emit({ type: "error", kind: r.code === "network" ? "network" : "validation" });
        onLine.current?.(null);
        return { ok: false, error: r.error };
      }
      const ok = r.data;
      localGen.current++;
      setMessages((prev) => prev.map((m) => (m.id === tmpUser ? { ...ok.userMessage, clientKey: tmpUser } : m.id === tmpAsst ? { ...ok.assistantMessage, phase: "thinking", clientKey: tmpAsst } : m)));
      setSession(ok.session);
      endSend();
      return { ok: true };
    },
    [sessionId, beginSend, endSend],
  );

  const stop = useCallback(async () => {
    localGen.current++;
    setMessages((prev) => prev.map((m) => (m.role === "assistant" && isActiveStatus(m.status) ? { ...m, status: "cancelled", phase: null } : m)));
    onLine.current?.("No worries, stopped.");
    ozzy.emit({ type: "review:confirmed" });
    const r = await api<{ unread?: string[] }>(`/api/studio/sessions/${sessionId}/cancel`, { body: {} });
    close();
    await refresh();
    return r.ok ? (r.data.unread ?? []) : [];
  }, [sessionId, close, refresh]);

  const lastUser = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === "user" && !messages[i]?.handoff) return messages[i]; // the owner's words, never Ozzy's own note
    }
    return undefined;
  }, [messages]);
  const regenerate = useCallback(async () => {
    if (lastUser) return send(lastUser.content, lastUser.uploadIds);
    return { ok: false as const, error: "Nothing to regenerate." };
  }, [lastUser, send]);

  /** "Make it again": the server redoes the ORIGINAL request after a failed or stopped try. No second copy of the user's message. */
  const makeAgain = useCallback(async (): Promise<SendResult> => {
    if (sendingRef.current > 0) return { ok: false, error: "", duplicate: true };
    const tmpAsst = tmpId("a");
    beginSend();
    setPaywall(null);
    setLastProgressAt(Date.now());
    setMessages((prev) => [...prev, blankMessage(tmpAsst, "assistant", "")]);
    ozzy.emit({ type: "url:submit" });
    onLine.current?.("On it!");
    const r = await api<{ userMessage: ThreadMessage; assistantMessage: ThreadMessage; session: SessionSummary }>(`/api/studio/sessions/${sessionId}/messages`, { body: { retry: true } }).finally(endSend);
    if (!r.ok) {
      setMessages((prev) => prev.filter((m) => m.id !== tmpAsst));
      if (r.status === 402) {
        setPaywall({ code: r.code, neededCredits: typeof r.body.neededCredits === "number" ? r.body.neededCredits : 5 });
        ozzy.emit({ type: "upsell:shown" });
        return { ok: false, error: r.error, paywall: true };
      }
      onLine.current?.(null);
      return { ok: false, error: r.error };
    }
    localGen.current++;
    setMessages((prev) => prev.map((m) => (m.id === tmpAsst ? { ...r.data.assistantMessage, phase: "thinking", clientKey: tmpAsst } : m.id === r.data.userMessage.id ? { ...r.data.userMessage, ...(m.clientKey ? { clientKey: m.clientKey } : {}) } : m)));
    setSession(r.data.session);
    return { ok: true };
  }, [sessionId, beginSend, endSend]);

  /** Stuck for 20 minutes: stop it, then make it again from the original request. */
  const startOver = useCallback(async () => {
    await stop();
    return makeAgain();
  }, [stop, makeAgain]);

  const addUploads = useCallback((list: UploadView[]) => setUploads((prev) => ({ ...prev, ...Object.fromEntries(list.map((u) => [u.id, u])) })), []);

  return { sending: sending > 0, session, setSession, messages, renders, uploads, addUploads, account, paywall, setPaywall, connection, active, stalled, send, stop, regenerate, makeAgain, startOver, refresh, lastUser };
}
