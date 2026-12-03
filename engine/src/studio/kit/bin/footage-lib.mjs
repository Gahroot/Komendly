// Shared, pure helpers for kit/bin/transcribe.mjs and kit/bin/cut.mjs (word timings, fillers, pauses, cut plans).
// No imports of other kit files: the engine's unit tests load this straight from the source tree.
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** Words that are always filler in a testimonial ("um", "uh", ...). */
export const FILLERS = new Set(["um", "umm", "uh", "uhh", "uhm", "erm", "er", "ah", "ahh", "hmm", "hm", "mm", "mhm", "mmm"]);
/** Filler only when it stands alone between commas or pauses ("like", "you know", "I mean", "so", "basically"). */
const SOFT = new Set(["like", "basically", "literally", "so", "actually", "right"]);

const r2 = (n) => Math.round(n * 100) / 100;
const bare = (t) => t.toLowerCase().replace(/[^a-z0-9$%']/g, "");

/**
 * whisper-cli -ojf JSON -> words [{ text, start, end, dtw? }] (seconds). Tokens that start with a space begin a word,
 * others ("5", ",", "000") join the previous one so "$5,000" stays one word. `end` is where speech ends: trailing
 * punctuation tokens (whose span often covers the silence after a sentence) don't extend it.
 */
export function wordsFromWhisper(json) {
  const words = [];
  for (const seg of json?.transcription ?? []) {
    for (const t of seg.tokens ?? []) {
      const raw = String(t.text ?? "");
      if (!raw.trim() || /^\s*\[_?[A-Z_0-9]+\]?\s*$/.test(raw) || /^\[_/.test(raw.trim())) continue;
      const from = (t.offsets?.from ?? 0) / 1000;
      const to = (t.offsets?.to ?? 0) / 1000;
      const punct = /^[\s.,!?;:"')\]-]+$/.test(raw);
      const dtw = typeof t.t_dtw === "number" && t.t_dtw >= 0 ? t.t_dtw / 100 : null;
      const last = words[words.length - 1];
      if (raw.startsWith(" ") || !last) {
        if (punct && last) { last.text += raw.trim(); continue; }
        words.push({ text: raw.trim(), start: r2(from), end: r2(to), ...(dtw !== null ? { dtw: r2(dtw) } : {}) });
      } else {
        last.text += raw;
        if (!punct) last.end = r2(Math.max(last.end, to));
      }
    }
  }
  // Drop bracketed non-speech ("[Music]", "(laughs)") and keep times monotonic.
  return words.filter((w) => !/^[[(].*[\])]$/.test(w.text)).map((w) => ({ ...w, end: Math.max(w.end, w.start) }));
}

/**
 * Flag fillers and long pauses. Adds `filler: true` to filler words and `pauseAfter` (s) to words followed by a gap
 * of at least `pauseSec`. Returns { words, fillers: [index], pauses: [{ after, start, end, seconds }] }.
 */
export function flagWords(words, { pauseSec = 0.35 } = {}) {
  const out = words.map((w) => ({ text: w.text, start: w.start, end: w.end, ...(w.dtw !== undefined ? { dtw: w.dtw } : {}) }));
  const fillers = [];
  const pauses = [];
  out.forEach((w, i) => {
    const b = bare(w.text);
    const prev = out[i - 1];
    const next = out[i + 1];
    const alone = (!prev || /[,.!?]$/.test(prev.text) || w.start - prev.end >= 0.25) && (/[,]$/.test(w.text) || !next || next.start - w.end >= 0.25);
    if (FILLERS.has(b) || (SOFT.has(b) && alone && /,$/.test(w.text))) { w.filler = true; fillers.push(i); }
    if (next && next.start - w.end >= pauseSec) {
      w.pauseAfter = r2(next.start - w.end);
      pauses.push({ after: i, start: w.end, end: next.start, seconds: w.pauseAfter });
    }
  });
  return { words: out, fillers, pauses };
}

/** Spans to keep: every non-filler word, padded by `pad`, joined across gaps shorter than `pauseSec`. */
export function suggestKeep(words, { pad = 0.08, pauseSec = 0.35, duration = Infinity } = {}) {
  const spans = [];
  for (const w of words) {
    if (w.filler) continue;
    const s = Math.max(0, w.start - pad);
    const e = Math.min(duration, w.end + pad);
    const last = spans[spans.length - 1];
    if (last && s - last[1] < pauseSec - 2 * pad) last[1] = Math.max(last[1], e);
    else spans.push([s, e]);
  }
  return normalizeSpans(spans.map(([s, e]) => [r2(s), r2(e)]), duration);
}

/** "0-3.2, 4.1-9" or [[0,3.2],[4.1,9]] or [{start,end}] -> [[start,end]] in the given order. */
export function parseSpans(input) {
  let list = input;
  if (typeof input === "string") {
    const s = input.trim();
    list = s.startsWith("[") ? JSON.parse(s) : s.split(/[,\s]+/).filter(Boolean).map((p) => p.split(/[-:]/).map(Number));
  }
  if (!Array.isArray(list)) throw new Error("spans must be a list");
  return list.map((x) => (Array.isArray(x) ? [Number(x[0]), Number(x[1])] : [Number(x.start), Number(x.end)]));
}

/** Clamp to the clip, drop empty spans and merge a span into the previous one when they touch. Order is kept, so a
 * cut can start mid-story and jump back ("6.8-11.1, 0-4.5"). */
export function normalizeSpans(spans, duration = Infinity) {
  const ok = spans
    .map(([s, e]) => [Math.max(0, s), Math.min(duration, e)])
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e - s >= 0.04);
  const out = [];
  for (const [s, e] of ok) {
    const last = out[out.length - 1];
    if (last && s >= last[0] && s <= last[1] + 0.001) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/** Words inside the kept spans with times on the new clip's timeline (a word cut through is clamped to its span). */
export function remapWords(words, spans) {
  const out = [];
  let offset = 0;
  for (const [s, e] of spans) {
    for (const w of words) {
      const mid = (w.start + w.end) / 2;
      if (mid < s || mid >= e) continue;
      const m = { ...w, start: r2(Math.max(w.start, s) - s + offset), end: r2(Math.min(w.end, e) - s + offset) };
      if (w.dtw !== undefined) m.dtw = r2(Math.min(Math.max(w.dtw, s), e) - s + offset);
      delete m.pauseAfter;
      out.push(m);
    }
    offset += e - s;
  }
  return out;
}

/**
 * ffmpeg -filter_complex for a cut: video segments joined with hard cuts; audio segments overlap by `xfade` seconds
 * (each inner edge reads xfade/2 extra source audio) and join with acrossfade, so audio length = video length.
 */
export function cutFilter(spans, { xfade = 0.04, duration = Infinity, audio = true } = {}) {
  const h = xfade / 2;
  const n = spans.length;
  const parts = [];
  spans.forEach(([s, e], i) => parts.push(`[0:v]trim=start=${s.toFixed(3)}:end=${e.toFixed(3)},setpts=PTS-STARTPTS[v${i}]`));
  parts.push(`${spans.map((_, i) => `[v${i}]`).join("")}concat=n=${n}:v=1:a=0[v]`);
  if (audio) {
    spans.forEach(([s, e], i) => {
      const as = i > 0 && n > 1 ? Math.max(0, s - h) : s;
      const ae = i < n - 1 ? Math.min(duration, e + h) : e;
      parts.push(`[0:a]atrim=start=${as.toFixed(3)}:end=${ae.toFixed(3)},asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo[a${i}]`);
    });
    if (n === 1) parts.push("[a0]anull[a]");
    else {
      let prev = "a0";
      for (let i = 1; i < n; i++) {
        const out = i === n - 1 ? "a" : `x${i}`;
        parts.push(`[${prev}][a${i}]acrossfade=d=${xfade.toFixed(3)}:c1=tri:c2=tri[${out}]`);
        prev = out;
      }
    }
  }
  return parts.join(";");
}

/** First executable named `name` in `extra` folders, PATH or the usual install folders; null when missing. */
export async function findBinary(name, extra = []) {
  for (const dir of [...extra, ...(process.env.PATH ?? "").split(delimiter).filter(Boolean), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]) {
    const p = join(dir, name);
    try { await access(p, constants.X_OK); return p; } catch { /* next */ }
  }
  return null;
}

/**
 * Candidate whisper.cpp models, best first: --model, WHISPER_MODEL (a model file, or a folder holding one), the engine
 * image's /opt/whisper, local caches. Pick the first that exists as a file.
 */
export function modelCandidates(explicit, env = process.env.WHISPER_MODEL) {
  const names = ["ggml-small.en-q5_1.bin", "ggml-small.en.bin", "ggml-base.en-q5_1.bin", "ggml-base.en.bin"];
  const dirs = ["/opt/whisper", join(homedir(), ".cache", "whisper.cpp"), join(homedir(), ".cache", "whisper"), "/opt/homebrew/share/whisper-cpp", "/usr/local/share/whisper-cpp"];
  const fromEnv = env ? [env, ...names.map((n) => join(env, n))] : [];
  return [explicit, ...fromEnv, ...dirs.flatMap((d) => names.map((n) => join(d, n)))].filter(Boolean);
}

/** The DTW alignment preset for a model file name (word timings), or null. */
export function dtwPreset(modelPath) {
  const m = /ggml-(tiny|base|small|medium)(\.en)?/.exec(modelPath ?? "");
  return m ? `${m[1]}${m[2] ?? ""}` : null;
}
