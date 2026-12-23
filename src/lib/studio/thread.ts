// Ozzy Studio chat thread: client-safe view types + the pure fold of StudioEvent rows into messages.
import type { OzzyEvent } from "@/components/ozzy/types";
import type { StudioPhase } from "./contracts";
import { applyCaptainEvent, type ThreadCaptain } from "./captain-thread";

export type MessageStatus = "queued" | "streaming" | "done" | "error" | "cancelled";

export interface QuestionOption { label: string; value: string; hint?: string; recommended?: boolean }
export interface StudioQuestion { question: string; options: QuestionOption[]; allowOther?: boolean }
export interface ThreadStep { label: string; detail?: string }
export interface ThreadProgress { pct: number; label: string; etaSec?: number }
/** A playable live preview of the work in progress (StudioEvent `live`). */
export interface ThreadLive { version: string; ratio: string; width: number; height: number }
export interface ThreadPreview { key: string; url?: string; caption?: string }

export interface UploadView {
  id: string;
  filename: string;
  mime: string;
  bytes: number;
  status: string;
  key: string;
  posterKey: string | null;
  durationSec: number | null;
}

export interface RenderView {
  id: string;
  version: number;
  ratio: string;
  seconds: number;
  watermarked: boolean;
  free: boolean;
  messageId: string | null;
  posterKey: string | null;
  shareToken: string | null;
  createdAt: string;
  /** "A - 9:16" when the turn delivered several videos (StudioMessage.attachments). */
  label?: string | null;
}

export interface ThreadMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: MessageStatus;
  createdAt: string;
  uploadIds: string[];
  steps: ThreadStep[];
  previews: ThreadPreview[];
  question: StudioQuestion | null;
  /** Every question of the current ask (ask_user can carry several); `question` = the last one (legacy). */
  questions?: StudioQuestion[];
  renderIds: string[];
  /** Newest live preview of this turn (replaced by the final video once it lands). */
  live?: ThreadLive | null;
  phase: StudioPhase | null;
  phaseLabel: string | null;
  /** Latest honest render/encode progress (cleared when the turn ends or a render lands). */
  progress?: ThreadProgress | null;
  error: string | null;
  /** Content came from the DB final write: text deltas must not be appended again. */
  final: boolean;
  /** Captain Ozzy's live steps, cards and suggestions (absent on video turns). */
  captain?: ThreadCaptain | null;
  /** Ozzy's own note to the video studio (engine makeVideo in this same chat), not something the owner typed: never shown. */
  handoff?: boolean;
  /** A message sent while Ozzy worked, read by the turn that wrote this reply: shown above that reply. status "queued" = not read yet. */
  steerFor?: string;
  /** Client only: the optimistic id this row was first shown under, kept as its React key once the server id lands (no remount). */
  clientKey?: string;
}

export interface ThreadEvent {
  id: string;
  messageId: string | null;
  type: string;
  data: Record<string, unknown>;
}

export interface StudioAccountView {
  balance: number;
  paid: boolean;
  plan: string;
  freeVideosLeft: number;
  /** Unlimited week pass end (ISO) while it is running, else null. */
  unlimitedUntil?: string | null;
  /** Unlimited plan or week pass: every video costs 0 credits. */
  unlimited?: boolean;
  /** A paid plan member may buy an Unlimited week now. */
  canBuyUnlimitedWeek?: boolean;
  /** Her saved brand (the engine loads it for every video); null = none yet, ask for the website once. */
  brand?: { name: string | null; site: string } | null;
  offer: { open: boolean; endsAt: string | null };
  /** Launch Quarter window open: shown INSTEAD of the Studio launch offer (one offer at a time). */
  launchQuarter?: { open: boolean; endsAt: string | null };
}

const PHASES: readonly string[] = ["thinking", "looking", "building", "rendering", "reviewing", "done", "error"];

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

export function parseQuestion(d: Record<string, unknown>): StudioQuestion | null {
  const question = str(d.question);
  if (!question) return null;
  const raw = Array.isArray(d.options) ? d.options : [];
  const options: QuestionOption[] = [];
  for (const o of raw) {
    if (!o || typeof o !== "object") continue;
    const r = o as Record<string, unknown>;
    const label = str(r.label);
    if (!label) continue;
    options.push({ label, value: str(r.value) ?? label, hint: str(r.hint), recommended: r.recommended === true });
  }
  return { question, options, allowOther: d.allowOther === true };
}

/** Which message an event belongs to: its messageId, else the latest assistant message. */
function targetIndex(messages: readonly ThreadMessage[], e: ThreadEvent): number {
  if (e.messageId) return messages.findIndex((m) => m.id === e.messageId);
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]?.role === "assistant") return i;
  return -1;
}

/**
 * Pure: the order the chat shows. A message he read mid-work sits right above the reply it changed (his progress and answer stay
 * last); messages he hasn't read yet are returned apart and shown under everything.
 */
export function threadOrder(messages: readonly ThreadMessage[]): { thread: ThreadMessage[]; waiting: ThreadMessage[] } {
  const waiting = messages.filter((m) => m.role === "user" && m.status === "queued");
  const ids = new Set(messages.map((m) => m.id));
  const steered = messages.filter((m) => m.role === "user" && m.status !== "queued" && m.steerFor && ids.has(m.steerFor));
  if (!waiting.length && !steered.length) return { thread: messages as ThreadMessage[], waiting };
  const moved = new Set([...waiting, ...steered]);
  return { thread: messages.filter((m) => !moved.has(m)).flatMap((m) => [...steered.filter((s) => s.steerFor === m.id), m]), waiting };
}

/** Pure: apply one stream event. Returns the same array when nothing changed. */
export function applyEvent(messages: readonly ThreadMessage[], e: ThreadEvent): ThreadMessage[] {
  const d = e.data;
  if (e.type === "steer") {
    const id = str(d.userMessageId);
    if (!id || !e.messageId || !messages.some((x) => x.id === id && x.status === "queued")) return messages as ThreadMessage[];
    return messages.map((x) => (x.id === id ? { ...x, status: "done", steerFor: e.messageId! } : x));
  }
  const i = targetIndex(messages, e);
  const m = messages[i];
  if (!m) return messages as ThreadMessage[];
  let next: ThreadMessage = m;
  const live: MessageStatus = m.status === "queued" ? "streaming" : m.status;
  switch (e.type) {
    case "status": {
      const phase = str(d.phase);
      next = { ...m, status: live, phase: phase && PHASES.includes(phase) ? (phase as StudioPhase) : m.phase, phaseLabel: str(d.label) ?? m.phaseLabel };
      break;
    }
    case "text_delta":
      if (m.final) return messages as ThreadMessage[];
      next = { ...m, status: live, content: m.content + (str(d.text) ?? "") };
      break;
    case "tool": {
      const label = str(d.label);
      if (!label) return messages as ThreadMessage[];
      next = { ...m, status: live, steps: [...m.steps, { label, detail: str(d.detail) }] };
      break;
    }
    case "preview": {
      const key = str(d.key);
      if (!key) return messages as ThreadMessage[];
      next = { ...m, status: live, previews: [...m.previews.filter((p) => p.key !== key), { key, url: str(d.url), caption: str(d.caption) }] };
      break;
    }
    case "progress": {
      const pct = typeof d.pct === "number" && Number.isFinite(d.pct) ? Math.max(0, Math.min(100, d.pct)) : null;
      if (pct === null) return messages as ThreadMessage[];
      const eta = typeof d.etaSec === "number" && Number.isFinite(d.etaSec) && d.etaSec >= 0 ? Math.round(d.etaSec) : undefined;
      next = { ...m, status: live, phase: "rendering", progress: { pct, label: str(d.label) ?? m.progress?.label ?? "Rendering", etaSec: eta } };
      break;
    }
    case "question": {
      const q = parseQuestion(d);
      if (!q) return messages as ThreadMessage[];
      const prev = m.questions ?? (m.question ? [m.question] : []);
      // Replays (reconnect) must not duplicate a question.
      if (prev.some((x) => x.question === q.question)) return messages as ThreadMessage[];
      next = { ...m, question: q, questions: [...prev, q] };
      break;
    }
    case "live": {
      const version = str(d.version);
      const num = (v: unknown, dflt: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : dflt);
      if (!version || !/^[A-Za-z0-9_-]{1,80}$/.test(version)) return messages as ThreadMessage[];
      next = { ...m, live: { version, ratio: str(d.ratio) ?? "9:16", width: num(d.width, 1080), height: num(d.height, 1920) } };
      break;
    }
    case "render": {
      const id = str(d.renderId);
      if (!id || m.renderIds.includes(id)) return messages as ThreadMessage[];
      next = { ...m, renderIds: [...m.renderIds, id], progress: null };
      break;
    }
    case "reset":
      // The worker restarted mid-turn and the turn runs again: never leave the dead attempt's "your ad is ready" or its preview standing.
      if (m.final) return messages as ThreadMessage[];
      next = { ...m, status: live, content: str(d.text) ?? "", steps: [], previews: [], question: null, questions: [], live: null, progress: null, phase: "thinking", phaseLabel: str(d.label) ?? "Starting again", ...(m.captain ? { captain: null } : {}) };
      break;
    case "captain_step":
    case "captain_blocks": {
      const c = applyCaptainEvent(m.captain, e.type, d);
      if (!c) return messages as ThreadMessage[];
      next = { ...m, status: live, captain: c };
      break;
    }
    case "error":
      next = finishedFrom({ ...m, status: str(d.code) === "cancelled" ? "cancelled" : "error", error: str(d.message) ?? "Something went wrong.", phase: "error", progress: null }, d.final);
      break;
    case "done":
      next = finishedFrom({ ...m, status: m.status === "error" || m.status === "cancelled" ? m.status : "done", phase: "done", progress: null }, d.final);
      break;
    default:
      return messages as ThreadMessage[];
  }
  const out = messages.slice();
  out[i] = next;
  return out;
}

/**
 * The stream attaches the finished message to its done/error event (`data.final`, a messageView): the answer, cards and
 * suggestions show the moment the turn ends, without waiting for a thread refetch. Older payloads without it: unchanged.
 */
function finishedFrom(m: ThreadMessage, raw: unknown): ThreadMessage {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return m;
  const f = raw as Partial<ThreadMessage>;
  if (f.id !== m.id || (f.status !== "done" && f.status !== "error" && f.status !== "cancelled")) return m;
  return {
    ...m,
    // The event already decided error/cancelled; a plain "done" takes the stored status (a reply can be written as an error).
    status: m.status === "done" ? f.status : m.status,
    content: typeof f.content === "string" && (f.content || !m.content) ? f.content : m.content,
    error: typeof f.error === "string" ? f.error : m.error,
    renderIds: Array.isArray(f.renderIds) ? [...new Set([...m.renderIds, ...f.renderIds.filter((x): x is string => typeof x === "string")])] : m.renderIds,
    final: true,
    ...(f.captain && typeof f.captain === "object" ? { captain: f.captain } : {}),
  };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const oa = a as Record<string, unknown>;
  const ob = b as Record<string, unknown>;
  let aCount = 0;
  for (const k in oa) {
    if (oa[k] === undefined || k === "clientKey") continue;
    aCount++;
    if (!deepEqual(oa[k], ob[k])) return false;
  }
  let bCount = 0;
  for (const k in ob) {
    if (ob[k] === undefined || k === "clientKey") continue;
    bCount++;
  }
  return aCount === bCount;
}

/** Same message, same rendering: used to keep row identity (and skip re-renders) when a refetch brings nothing new. */
function sameMessage(a: ThreadMessage, b: ThreadMessage): boolean {
  if (a === b) return true;
  if (a.id !== b.id || a.status !== b.status || a.content !== b.content || a.phase !== b.phase || a.error !== b.error) return false;
  return deepEqual(a, b);
}

/**
 * Fold a server snapshot (thread GET) into what the chat shows. The server wins for every message it has; unchanged
 * messages keep their object (memoized rows don't re-render); rows keep their client key (no remount, no replayed
 * entrance animation); optimistic rows the server doesn't have yet (a send still in flight) stay at the end.
 */
export function mergeServerThread(local: readonly ThreadMessage[], server: readonly ThreadMessage[]): ThreadMessage[] {
  const byId = new Map(local.map((m) => [m.id, m]));
  const out: ThreadMessage[] = server.map((s) => {
    const l = byId.get(s.id);
    if (!l) return s;
    const next = l.clientKey ? { ...s, clientKey: l.clientKey } : s;
    return sameMessage(l, next) ? l : next;
  });
  const have = new Set(server.map((m) => m.id));
  for (const m of local) if (isOptimisticId(m.id) && !have.has(m.id)) out.push(m);
  if (out.length === local.length && out.every((m, i) => m === local[i])) return local as ThreadMessage[];
  return out;
}

export const OPTIMISTIC_PREFIX = "tmp-";
export function isOptimisticId(id: string): boolean {
  return id.startsWith(OPTIMISTIC_PREFIX);
}

/** React key for a row: stable across the optimistic -> server id swap. */
export function messageKey(m: Pick<ThreadMessage, "id" | "clientKey">): string {
  return m.clientKey ?? m.id;
}

export function applyEvents(messages: readonly ThreadMessage[], events: readonly ThreadEvent[]): ThreadMessage[] {
  let out = messages as ThreadMessage[];
  for (const e of events) out = applyEvent(out, e);
  return out;
}

export function isActiveStatus(s: MessageStatus): boolean {
  return s === "queued" || s === "streaming";
}

/** Map a stream event to the Ozzy mascot event (his pose follows real events only) + his Studio line. */
export function ozzyEventFor(e: ThreadEvent): { event: OzzyEvent; line?: string } | null {
  if (e.type === "status") {
    const phase = str(e.data.phase);
    const label = str(e.data.label);
    if (phase === "thinking") return { event: { type: "analysis:start" }, line: label ?? "Having a think…" };
    if (phase === "looking") return { event: { type: "url:focus" }, line: label ?? "Taking a look…" };
    if (phase === "building") return { event: { type: "generation:start" }, line: label ?? "Building your scenes…" };
    if (phase === "rendering") return { event: { type: "edit:start" }, line: label ?? "Rendering…" };
    if (phase === "reviewing") return { event: { type: "review:editing" }, line: label ?? "Checking every frame…" };
    if (phase === "done") return { event: { type: "review:confirmed" } };
    if (phase === "error") return { event: { type: "error", kind: "generation" } };
    return null;
  }
  if (e.type === "progress") return { event: { type: "edit:start" } };
  if (e.type === "captain_step") return e.data.status === "running" && str(e.data.label) ? { event: { type: "analysis:start" }, line: str(e.data.label) } : null;
  if (e.type === "render") return { event: { type: "generation:done" }, line: "Ta-da! Your video's ready." };
  if (e.type === "live") return { event: { type: "generation:done" }, line: "Here's a live preview!" };
  if (e.type === "question") return { event: { type: "goal:select" }, line: "Quick question for you." };
  if (e.type === "error") return str(e.data.code) === "cancelled" ? null : { event: { type: "error", kind: "generation" }, line: "Hmm, that one tripped me up." };
  if (e.type === "done") return { event: { type: "review:confirmed" } };
  return null;
}

/** Short user-facing label for a render ratio's quick action. */
export const RATIO_ACTIONS = [
  { ratio: "9:16", label: "Make a 9:16 version", prompt: "Make a 9:16 vertical version of this video for Reels, TikTok and Stories." },
  { ratio: "1:1", label: "Make a 1:1 version", prompt: "Make a 1:1 square version of this video for the feed." },
  { ratio: "16:9", label: "Make a 16:9 version", prompt: "Make a 16:9 widescreen version of this video for YouTube." },
] as const;

/** One chat message answering every question of an ask: "Q1 → A1\nQ2 → A2" (a single question sends the bare answer). */
export function composeAnswers(questions: readonly StudioQuestion[], answers: Readonly<Record<number, string>>): string {
  if (questions.length === 1) return (answers[0] ?? "").trim();
  return questions
    .map((q, i) => ({ q: q.question, a: (answers[i] ?? "").trim() }))
    .filter((x) => x.a)
    .map((x) => `${x.q} → ${x.a}`)
    .join("\n");
}
