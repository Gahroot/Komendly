import { describe, expect, it, vi } from "vitest";
import {
  getSpeechCtor, joinDictation, SPEECH_MAX_MS, SPEECH_PRIVACY_LINE, speechErrorMessage, SpeechController, speechLang, transcriptOf,
  type SpeechErrorEventLike, type SpeechRecognitionLike, type SpeechResultEventLike, type SpeechState,
} from "../speech-input";

/** A fake SpeechRecognition: the test plays the browser by calling the handlers the controller installed. */
class FakeRecognition implements SpeechRecognitionLike {
  static instances: FakeRecognition[] = [];
  static startError: Error | null = null;
  lang = "";
  continuous = true;
  interimResults = false;
  maxAlternatives?: number;
  onstart: SpeechRecognitionLike["onstart"] = null;
  onend: SpeechRecognitionLike["onend"] = null;
  onerror: SpeechRecognitionLike["onerror"] = null;
  onresult: SpeechRecognitionLike["onresult"] = null;
  started = 0;
  stopped = 0;
  aborted = 0;
  constructor() { FakeRecognition.instances.push(this); }
  start() { if (FakeRecognition.startError) throw FakeRecognition.startError; this.started++; this.onstart?.(); }
  stop() { this.stopped++; }
  abort() { this.aborted++; }
  say(parts: Array<[string, boolean]>) {
    const results = parts.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal, length: 1 }));
    this.onresult?.({ results: Object.assign(results, { length: results.length }) } as unknown as SpeechResultEventLike);
  }
  fail(error: string) { this.onerror?.({ error } as SpeechErrorEventLike); }
  end() { this.onend?.(); }
}

function setup(opts: { maxMs?: number } = {}) {
  FakeRecognition.instances = [];
  FakeRecognition.startError = null;
  const texts: Array<[string, boolean]> = [];
  const states: SpeechState[] = [];
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
  const c = new SpeechController({
    ctor: FakeRecognition,
    lang: "en-GB",
    maxMs: opts.maxMs,
    onText: (t, i) => texts.push([t, i.final]),
    onState: (s) => states.push(s),
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimer: (id) => { (id as { cleared: boolean }).cleared = true; },
  });
  return { c, texts, states, timers, rec: () => FakeRecognition.instances.at(-1)! };
}

describe("support detection", () => {
  it("standard and webkit-prefixed constructors; none = unsupported (Firefox, server)", () => {
    class A {}
    class B {}
    expect(getSpeechCtor({ SpeechRecognition: A, webkitSpeechRecognition: B })).toBe(A);
    expect(getSpeechCtor({ webkitSpeechRecognition: B })).toBe(B);
    expect(getSpeechCtor({})).toBeNull();
    expect(getSpeechCtor(undefined)).toBeNull();
    expect(getSpeechCtor({ SpeechRecognition: "nope" })).toBeNull();
  });
  it("language comes from navigator.language, with a safe English fallback", () => {
    expect(speechLang({ language: "fr-CA" })).toBe("fr-CA");
    expect(speechLang({ language: "en_GB" })).toBe("en-GB");
    expect(speechLang({ languages: ["de-DE", "en"] })).toBe("de-DE");
    expect(speechLang({ language: "" })).toBe("en-US");
    expect(speechLang({ language: "not a language!" })).toBe("en-US");
    expect(speechLang(undefined)).toBe("en-US");
  });
  it("the privacy line is the honest one", () => {
    expect(SPEECH_PRIVACY_LINE).toBe("Voice typing uses your browser's built-in speech recognition. Your browser may send the audio to its provider.");
  });
});

describe("plain error messages", () => {
  it("mic blocked, nothing heard, no mic, unsupported language, network", () => {
    expect(speechErrorMessage("not-allowed")).toMatch(/microphone is blocked/i);
    expect(speechErrorMessage("service-not-allowed")).toMatch(/microphone is blocked/i);
    expect(speechErrorMessage("no-speech")).toMatch(/didn't hear anything/i);
    expect(speechErrorMessage("audio-capture")).toMatch(/No microphone/);
    expect(speechErrorMessage("language-not-supported")).toMatch(/language/);
    expect(speechErrorMessage("network")).toMatch(/speech service/);
    expect(speechErrorMessage("weird")).toMatch(/stopped/);
  });
  it("aborted (the customer stopped it) is silent", () => expect(speechErrorMessage("aborted")).toBeNull());
  it("every message tells the customer what to do and is short", () => {
    for (const code of ["not-allowed", "no-speech", "audio-capture", "network", "language-not-supported", "other"]) {
      const m = speechErrorMessage(code)!;
      expect(m, code).toMatch(/type/i);
      expect(m.length, code).toBeLessThan(140);
    }
  });
});

describe("transcript helpers", () => {
  it("joins every result of the session, collapses spaces, and knows when all are final", () => {
    const r = (t: string, f: boolean) => Object.assign([{ transcript: t }], { isFinal: f, length: 1 });
    const results = (list: Array<ReturnType<typeof r>>) => Object.assign(list, { length: list.length });
    expect(transcriptOf(results([r("make it", true), r(" dark ", false)]))).toEqual({ text: "make it dark", final: false });
    expect(transcriptOf(results([r("make it dark", true)]))).toEqual({ text: "make it dark", final: true });
    expect(transcriptOf(results([]))).toEqual({ text: "", final: false });
  });
  it("dictation is added after what was typed, one space between", () => {
    expect(joinDictation("", "make it dark")).toBe("make it dark");
    expect(joinDictation("hello", "world")).toBe("hello world");
    expect(joinDictation("hello  ", " world ")).toBe("hello world");
    expect(joinDictation("keep me", "  ")).toBe("keep me");
  });
});

describe("SpeechController", () => {
  it("tap to start: fresh recognition, browser language, interim results on", () => {
    const { c, states, timers, rec } = setup();
    c.start("");
    expect(rec()).toMatchObject({ lang: "en-GB", interimResults: true, continuous: false, started: 1 });
    expect(c.listening).toBe(true);
    expect(states.at(-1)).toEqual({ status: "listening", error: null });
    expect(timers[0]!.ms).toBe(SPEECH_MAX_MS);
    expect(SPEECH_MAX_MS).toBe(30_000);
  });
  it("interim words stream into the box and the final words replace them", () => {
    const { c, texts, rec } = setup();
    c.start("");
    rec().say([["make it", false]]);
    rec().say([["make it dark", false]]);
    rec().say([["make it dark with a blue accent", true]]);
    expect(texts).toEqual([["make it", false], ["make it dark", false], ["make it dark with a blue accent", true]]);
  });
  it("words already typed in the box are kept and the dictation follows them", () => {
    const { c, texts, rec } = setup();
    c.start("remove the logo and");
    rec().say([["make it dark", true]]);
    expect(texts.at(-1)).toEqual(["remove the logo and make it dark", true]);
  });
  it("tap to stop asks the engine to finish; the final text still arrives; no error", () => {
    const { c, texts, states, rec } = setup();
    c.start("");
    rec().say([["hide the logo", false]]);
    c.stop();
    expect(rec().stopped).toBe(1);
    rec().say([["hide the logo", true]]);
    rec().end();
    expect(texts.at(-1)).toEqual(["hide the logo", true]);
    expect(c.listening).toBe(false);
    expect(states.at(-1)).toEqual({ status: "idle", error: null });
  });
  it("stopping before saying anything is not an error", () => {
    const { c, states, rec } = setup();
    c.start("");
    c.stop();
    rec().end();
    expect(states.at(-1)).toEqual({ status: "idle", error: null });
  });
  it("auto-stops after 30 seconds, and says so plainly if nothing was heard", () => {
    const { c, states, timers, rec } = setup();
    c.start("");
    timers[0]!.fn();
    expect(rec().stopped).toBe(1);
    rec().end();
    expect(states.at(-1)).toEqual({ status: "idle", error: speechErrorMessage("no-speech") });
    expect(timers[0]!.cleared).toBe(true);
  });
  it("auto-stop after speaking ends quietly with the words kept", () => {
    const { c, states, texts, timers, rec } = setup();
    c.start("");
    rec().say([["book now", true]]);
    timers[0]!.fn();
    rec().end();
    expect(texts.at(-1)).toEqual(["book now", true]);
    expect(states.at(-1)).toEqual({ status: "idle", error: null });
  });
  it("the timer is cancelled when the session ends early", () => {
    const { c, timers, rec } = setup();
    c.start("");
    rec().say([["hi", true]]);
    rec().end();
    expect(timers[0]!.cleared).toBe(true);
    expect(c.listening).toBe(false);
  });
  it.each([
    ["not-allowed", /microphone is blocked/i],
    ["no-speech", /didn't hear anything/i],
    ["audio-capture", /No microphone/],
    ["network", /speech service/],
  ])("error %s becomes a plain message and survives the 'end' event", (code, re) => {
    const { c, states, rec } = setup();
    c.start("");
    rec().fail(code);
    expect(states.at(-1)!.error).toMatch(re);
    rec().end();
    expect(states.at(-1)).toMatchObject({ status: "idle", error: expect.stringMatching(re) });
    expect(c.listening).toBe(false);
  });
  it("'aborted' shows no error", () => {
    const { c, states, rec } = setup();
    c.start("");
    rec().fail("aborted");
    rec().end();
    expect(states.at(-1)).toEqual({ status: "idle", error: null });
  });
  it("an engine that ends with nothing heard and no error code (Safari) still says 'didn't hear anything'", () => {
    const { c, states, rec } = setup();
    c.start("");
    rec().end();
    expect(states.at(-1)).toEqual({ status: "idle", error: speechErrorMessage("no-speech") });
  });
  it("start() throwing (mic refused at once) reports mic blocked and never listens", () => {
    const { c, states } = setup();
    FakeRecognition.startError = Object.assign(new Error("Permission denied"), { name: "NotAllowedError" });
    c.start("");
    expect(c.listening).toBe(false);
    expect(states.at(-1)).toEqual({ status: "idle", error: speechErrorMessage("not-allowed") });
  });
  it("another kind of start() failure is the generic plain message", () => {
    const { c, states } = setup();
    FakeRecognition.startError = new Error("boom");
    c.start("");
    expect(states.at(-1)!.error).toBe(speechErrorMessage("other"));
  });
  it("a second tap while listening does not open a second recognition", () => {
    const { c } = setup();
    c.start("");
    c.start("");
    expect(FakeRecognition.instances).toHaveLength(1);
  });
  it("every start makes a fresh recognition (Safari can't restart an ended one), and a clean error slate", () => {
    const { c, states, rec } = setup();
    c.start("");
    rec().fail("no-speech");
    rec().end();
    c.start("again");
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(states.at(-1)).toEqual({ status: "listening", error: null });
  });
  it("starting again right after an error, before its 'end' arrives, works and drops the old session", () => {
    const { c } = setup();
    c.start("");
    const first = FakeRecognition.instances[0]!;
    first.fail("network");
    c.start("");
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(first.aborted).toBe(1);
    first.end(); // the old session's late end must not touch the new one
    expect(c.listening).toBe(true);
  });
  it("dispose (unmount or send) aborts and silences every later event", () => {
    const { c, texts, states, rec } = setup();
    c.start("");
    const r = rec();
    c.dispose();
    expect(r.aborted).toBe(1);
    const before = [texts.length, states.length];
    r.say([["late words", true]]);
    r.fail("network");
    r.end();
    expect([texts.length, states.length]).toEqual(before);
    expect(c.listening).toBe(false);
  });
  it("uses the real timer when none is injected (default 30 s)", () => {
    vi.useFakeTimers();
    try {
      FakeRecognition.instances = [];
      const c = new SpeechController({ ctor: FakeRecognition, onText: () => undefined, onState: () => undefined });
      c.start("");
      const r = FakeRecognition.instances[0]!;
      vi.advanceTimersByTime(SPEECH_MAX_MS - 1);
      expect(r.stopped).toBe(0);
      vi.advanceTimersByTime(1);
      expect(r.stopped).toBe(1);
      expect(r.lang).toBe("en-US");
    } finally {
      vi.useRealTimers();
    }
  });
});
