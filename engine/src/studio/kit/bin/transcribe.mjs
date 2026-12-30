#!/usr/bin/env node
// Word-level transcript of a clip, with fillers and long pauses flagged (whisper.cpp, offline).
//   node kit/bin/transcribe.mjs <media> [--out words.json] [--pause 0.35] [--fillers] [--model path/to/ggml-*.bin]
// Writes JSON: { source, duration, text, words: [{ text, start, end, dtw?, filler?, pauseAfter? }], fillers, pauses, keep }
//   start/end: seconds on the clip's timeline (where the word is spoken). dtw: the aligned moment inside the word.
//   keep: suggested spans with fillers and pauses removed: pass them to kit/bin/cut.mjs.
// Prints one JSON line: { ok, out, words, fillers, pauses, keep, seconds } (or { ok: false, error }).
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import { dtwPreset, findBinary, flagWords, modelCandidates, suggestKeep, wordsFromWhisper } from "./footage-lib.mjs";

const run = promisify(execFile);
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const media = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const fail = (error) => { console.log(JSON.stringify({ ok: false, error })); process.exit(1); };
if (!media) fail("usage: node kit/bin/transcribe.mjs <media> [--out words.json] [--pause 0.35] [--model ggml-*.bin]");
if (!existsSync(media)) fail(`${media} not found`);

const t0 = Date.now();
const ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH?.trim() || (await findBinary("ffmpeg"));
const whisper = process.env.WHISPER_CLI?.trim() || (await findBinary("whisper-cli"));
const model = modelCandidates(opt("--model")).find((p) => existsSync(p) && statSync(p).isFile());
if (!ffmpeg) fail("ffmpeg not found");
if (!whisper) fail("whisper-cli not found (set WHISPER_CLI)");
if (!model) fail("no whisper model found (set WHISPER_MODEL to a ggml-small.en*.bin file or its folder)");
const pauseSec = Number(opt("--pause") ?? 0.35);
const out = resolve(opt("--out") ?? `${media.replace(/\.[^./]+$/, "")}.words.json`);

const tmp = await mkdtemp(join(tmpdir(), "transcribe-"));
const ffprobe =
  process.env.HYPERFRAMES_FFPROBE_PATH?.trim() ||
  (/ffmpeg(\.exe)?$/.test(ffmpeg) ? ffmpeg.replace(/ffmpeg(\.exe)?$/, "ffprobe$1") : null) ||
  (await findBinary("ffprobe")) ||
  "ffprobe";
try {
  const wav = join(tmp, "a.wav");
  await run(ffmpeg, ["-v", "error", "-y", "-i", media, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav], { maxBuffer: 1 << 24, timeout: 5 * 60_000 });
  const { stdout: dur } = await run(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav], { timeout: 30_000 }).catch(() => ({ stdout: "" }));
  const duration = Number(dur.trim()) || null;
  const dtw = dtwPreset(model);
  // --fillers: a prompt that nudges whisper to write "um"/"uh" instead of dropping them. Off by default: it made word
  // times less exact on a real testimonial, and dropped fillers already show up as pauses (which keep cuts out).
  const wargs = ["-m", model, "-f", wav, "-ojf", "-of", join(tmp, "out"), "-np", "-l", "en", ...(args.includes("--fillers") ? ["--prompt", "Umm, so, uh, I was like, you know... Okay."] : [])];
  if (dtw) wargs.push("-dtw", dtw, "-nfa"); // DTW word alignment needs flash attention off
  await run(whisper, wargs, { maxBuffer: 1 << 26, timeout: 10 * 60_000 });
  const raw = JSON.parse(await readFile(join(tmp, "out.json"), "utf8"));
  const flagged = flagWords(wordsFromWhisper(raw), { pauseSec });
  const keep = suggestKeep(flagged.words, { pauseSec, duration: duration ?? Infinity });
  const doc = { source: basename(media), duration, model: basename(model), text: flagged.words.map((w) => w.text).join(" "), ...flagged, keep };
  await writeFile(out, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, out, words: flagged.words.length, fillers: flagged.fillers.length, pauses: flagged.pauses.length, keep, seconds: Math.round((Date.now() - t0) / 100) / 10 }));
} catch (e) {
  fail(String(e?.stderr || e?.message || e).slice(-600));
} finally {
  await rm(tmp, { recursive: true, force: true });
}
