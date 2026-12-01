// Free voice typing: the browser's own Web Speech API (Safari: Apple's on-device/system engine; Chrome and Edge: theirs).
// No audio ever reaches Komendly's server and no paid transcription API is involved: the page only receives text.
// This file is framework-free (no React, no DOM types needed) so the logic is tested with a fake SpeechRecognition class.
// The React wrapper is src/hooks/use-speech-input.ts.

/** The privacy line shown under every box that offers the mic. Keep it honest: some browsers send the audio to their provider. */
export const SPEECH_PRIVACY_LINE = "Voice typing uses your browser's built-in speech recognition. Your browser may send the audio to its provider.";

/** Listening stops by itself after this long. */
export const SPEECH_MAX_MS = 30_000;

interface SpeechAlternativeLike { transcript: string }
interface SpeechResultLike { isFinal: boolean; length: number; [index: number]: SpeechAlternativeLike | undefined }
export interface SpeechResultsLike { length: number; [index: number]: SpeechResultLike | undefined }
export interface SpeechResultEventLike { results: SpeechResultsLike; resultIndex?: number }
export interface SpeechErrorEventLike { error?: string; message?: string }

/** The slice of SpeechRecognition we use. */
export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: ((ev?: unknown) => void) | null;
  onend: ((ev?: unknown) => void) | null;
  onerror: ((ev: SpeechErrorEventLike) => void) | null;
  onresult: ((ev: SpeechResultEventLike) => void) | null;
}
export type SpeechCtor = new () => SpeechRecognitionLike;

/** window.SpeechRecognition || window.webkitSpeechRecognition, or null (Firefox, old browsers, server rendering). */
export function getSpeechCtor(w: unknown = typeof window === "undefined" ? undefined : window): SpeechCtor | null {
  if (!w || typeof w !== "object") return null;
  const g = w as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  const ctor = g.SpeechRecognition || g.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as SpeechCtor) : null;
}

/** Recognition language from the browser (navigator.language), with an English fallback. */
export function speechLang(nav: { language?: string; languages?: readonly string[] } | undefined = typeof navigator === "undefined" ? undefined : navigator): string {
  const l = nav?.language || nav?.languages?.[0];
  return l && /^[A-Za-z]{2,3}([-_][A-Za-z0-9]+)*$/.test(l) ? l.replace("_", "-") : "en-US";
}

/** Plain-words message for a SpeechRecognition error code. null = say nothing (the customer stopped it, or nothing went wrong). */
export function speechErrorMessage(code: string | undefined): string | null {
  switch (code) {
    case "aborted":
      return null;
    case "no-speech":
      return "I didn't hear anything. Tap the mic and try again, or type it.";
    case "not-allowed":
    case "service-not-allowed":
      return "The microphone is blocked. Allow it for this site in your browser settings, or type your change instead.";
    case "audio-capture":
      return "No microphone was found. Type your change instead.";
    case "network":
      return "Voice typing couldn't reach your browser's speech service. Type your change instead.";
    case "language-not-supported":
      return "Voice typing doesn't support your language in this browser. Type your change instead.";
    default:
      return "Voice typing stopped. Tap the mic to try again, or type your change.";
  }
}
export const SPEECH_UNSUPPORTED_MESSAGE = "Voice typing isn't available in this browser. Type your change instead.";

/** What was said so far in one recognition session: every result in order, and whether the last one is final. */
export function transcriptOf(results: SpeechResultsLike): { text: string; final: boolean } {
  let text = "";
  let final = results.length > 0;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (!r) continue;
    text += r[0]?.transcript ?? "";
    if (!r.isFinal) final = false;
  }
  return { text: text.replace(/\s+/g, " ").trim(), final };
}

/** Dictated words go after what was already in the box, with one space between. */
export function joinDictation(base: string, said: string): string {
  const b = base.replace(/\s+$/, "");
  const s = said.trim();
  if (!s) return base;
  return b ? `${b} ${s}` : s;
}

export type SpeechStatus = "idle" | "listening";
export interface SpeechState { status: SpeechStatus; error: string | null }

export interface SpeechControllerOptions {
  ctor: SpeechCtor;
  lang?: string;
  maxMs?: number;
  /** The text the box should now show (base + interim or final words). Called on every result. */
  onText: (text: string, info: { final: boolean }) => void;
  onState: (state: SpeechState) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

/**
 * One dictation at a time. A fresh SpeechRecognition is made for every start (Safari can't restart an ended one).
 * Not continuous: it ends after a pause in speech; the customer can also tap again to stop at once, or tap the mic
 * again to add more. Interim words stream into the box and the final words replace them.
 */
export class SpeechController {
  private rec: SpeechRecognitionLike | null = null;
  private base = "";
  private heard = false;
  private userStopped = false;
  private errored = false;
  private timer: unknown = null;
  private state: SpeechState = { status: "idle", error: null };

  constructor(private readonly o: SpeechControllerOptions) {}

  get listening(): boolean {
    return this.state.status === "listening";
  }

  /** `base` is what the box holds now; dictated words are added after it. */
  start(base: string): void {
    if (this.rec) {
      if (this.listening) return;
      // An ended-with-error session whose "end" hasn't arrived yet: drop it and start clean.
      const old = this.rec;
      this.cleanup();
      try { old.abort(); } catch { /* ignore */ }
    }
    this.base = base;
    this.heard = false;
    this.userStopped = false;
    this.errored = false;
    let rec: SpeechRecognitionLike;
    try {
      rec = new this.o.ctor();
      rec.lang = this.o.lang ?? "en-US";
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onstart = () => this.set({ status: "listening", error: null });
      rec.onresult = (ev) => this.onResult(ev);
      rec.onerror = (ev) => this.onError(ev);
      rec.onend = () => this.onEnd(rec);
      this.rec = rec;
      this.set({ status: "listening", error: null });
      rec.start();
    } catch (e) {
      // start() throws when the mic is refused synchronously, or "already started".
      this.cleanup();
      const code = e instanceof Error && /not.?allowed|permission|security/i.test(`${e.name} ${e.message}`) ? "not-allowed" : "error";
      this.set({ status: "idle", error: speechErrorMessage(code) });
      return;
    }
    const setTimer = this.o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    // Auto-stop. Not stop(): a silent 30 seconds should still say "I didn't hear anything".
    this.timer = setTimer(() => {
      try { this.rec?.stop(); } catch { /* already stopped */ }
    }, this.o.maxMs ?? SPEECH_MAX_MS);
  }

  /** Ask the engine to finish: it still delivers what it heard so far as the final text. */
  stop(): void {
    if (!this.rec) return;
    this.userStopped = true;
    try { this.rec.stop(); } catch { /* already stopped */ }
  }

  /** Drop everything (unmounting, sending): no more callbacks after this. */
  dispose(): void {
    const rec = this.rec;
    this.cleanup();
    if (rec) { try { rec.abort(); } catch { /* ignore */ } }
    this.state = { status: "idle", error: null };
  }

  private set(next: SpeechState): void {
    if (next.status === this.state.status && next.error === this.state.error) return;
    this.state = next;
    this.o.onState(next);
  }

  private onResult(ev: SpeechResultEventLike): void {
    if (!this.rec) return;
    const { text, final } = transcriptOf(ev.results);
    if (!text) return;
    this.heard = true;
    this.o.onText(joinDictation(this.base, text), { final });
  }

  private onError(ev: SpeechErrorEventLike): void {
    this.errored = true;
    const message = this.userStopped && ev.error === "no-speech" ? null : speechErrorMessage(ev.error);
    this.set({ status: "idle", error: message });
  }

  private onEnd(rec: SpeechRecognitionLike): void {
    if (this.rec !== rec) return;
    const silent = !this.heard && !this.errored && !this.userStopped;
    this.cleanup();
    // Ended with nothing said and no error code (Safari does this): tell the customer plainly.
    this.set({ status: "idle", error: this.errored ? this.state.error : silent ? speechErrorMessage("no-speech") : null });
  }

  private cleanup(): void {
    if (this.timer !== null) (this.o.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = null;
    const rec = this.rec;
    this.rec = null;
    if (rec) { rec.onstart = null; rec.onend = null; rec.onerror = null; rec.onresult = null; }
  }
}
