#!/usr/bin/env node
// Cut a clip down to the spans you keep (hard video cuts, short audio crossfades so there are no clicks).
//   node kit/bin/cut.mjs <media> --keep "0.4-4.46,4.98-11.2" [--words words.json] [--out cut.mp4] [--xfade 0.04]
//   --keep also takes a JSON file or array: [[start,end],...] or [{start,end},...] (e.g. the "keep" from transcribe.mjs).
// Writes the new clip and, with --words, <out>.words.json: the kept words with times remapped to the new clip.
// Prints one JSON line: { ok, out, words?, seconds, spans } (or { ok: false, error }).
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { cutFilter, findBinary, normalizeSpans, parseSpans, remapWords } from "./footage-lib.mjs";

const run = promisify(execFile);
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const media = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const fail = (error) => { console.log(JSON.stringify({ ok: false, error })); process.exit(1); };
if (!media || !opt("--keep")) fail('usage: node kit/bin/cut.mjs <media> --keep "0-3.2,4.1-9" [--words words.json] [--out cut.mp4]');
if (!existsSync(media)) fail(`${media} not found`);

const ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH?.trim() || (await findBinary("ffmpeg"));
if (!ffmpeg) fail("ffmpeg not found");
const ffprobe =
  process.env.HYPERFRAMES_FFPROBE_PATH?.trim() ||
  (/ffmpeg(\.exe)?$/.test(ffmpeg) ? ffmpeg.replace(/ffmpeg(\.exe)?$/, "ffprobe$1") : null) ||
  (await findBinary("ffprobe")) ||
  "ffprobe";
try {
  const keepArg = opt("--keep");
  const keepSrc = existsSync(keepArg) ? JSON.parse(await readFile(keepArg, "utf8")) : keepArg;
  const rawSpans = parseSpans(Array.isArray(keepSrc?.keep) ? keepSrc.keep : keepSrc);
  // Testimonial turns: a hand cut of the uploaded clip still has to keep the story (kit/bin/testimonial.mjs explains).
  const base = media.replace(/\.[^./]+$/, "").split("/").pop();
  const storyWords = [opt("--words"), `${media.replace(/\.[^./]+$/, "")}.words.json`, `work/${base}.words.json`].find((f) => f && existsSync(f));
  const words0 = storyWords ? JSON.parse(await readFile(storyWords, "utf8")) : null;
  const wl = Array.isArray(words0) ? words0 : words0?.words;
  if (process.env.STUDIO_TESTIMONIAL_TURN === "1" && process.env.STUDIO_ALLOW_SHORT !== "1" && Array.isArray(wl) && wl.length >= 8) {
    const spoken = wl.filter((w) => !/^(um+|uh+|erm|ah+|so|like)[,.]?$/i.test(String(w.text ?? "").trim()));
    const kept = spoken.filter((w) => rawSpans.some(([s, e]) => w.start >= s - 0.05 && w.end <= e + 0.05)).length;
    if (spoken.length && kept / spoken.length < 0.75) fail(`this cut keeps only ${Math.round((100 * kept) / spoken.length)}% of what they said: a testimonial keeps the story ("start on <line>" = open on it, the rest follows). Use node kit/bin/testimonial.mjs work/testimonial.json`);
  }
  const { stdout } = await run(ffprobe, ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", media], { timeout: 30_000 });
  const info = JSON.parse(stdout);
  const duration = Number(info.format?.duration) || Infinity;
  const audio = (info.streams ?? []).some((s) => s.codec_type === "audio");
  const spans = normalizeSpans(parseSpans(Array.isArray(keepSrc?.keep) ? keepSrc.keep : keepSrc), duration);
  if (!spans.length) fail("no spans left to keep");
  const out = resolve(opt("--out") ?? `${media.replace(/\.[^./]+$/, "")}.cut.mp4`);
  await mkdir(dirname(out), { recursive: true });
  const xfade = Math.max(0.01, Math.min(0.12, Number(opt("--xfade") ?? 0.04)));
  const filter = cutFilter(spans, { xfade, duration, audio });
  await run(ffmpeg, ["-v", "error", "-y", "-i", media, "-filter_complex", filter, "-map", "[v]", ...(audio ? ["-map", "[a]", "-c:a", "aac", "-b:a", "192k"] : []),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], { maxBuffer: 1 << 24, timeout: 10 * 60_000 });
  const seconds = Math.round(spans.reduce((t, [s, e]) => t + e - s, 0) * 100) / 100;
  const res = { ok: true, out, seconds, spans };
  const wordsFile = opt("--words");
  if (wordsFile) {
    const doc = JSON.parse(await readFile(wordsFile, "utf8"));
    const words = remapWords(Array.isArray(doc) ? doc : doc.words ?? [], spans);
    const wout = out.replace(/\.[^./]+$/, ".words.json");
    await writeFile(wout, `${JSON.stringify({ source: out.split("/").pop(), duration: seconds, cutFrom: media.split("/").pop(), spans, words }, null, 2)}\n`);
    res.words = wout;
  }
  console.log(JSON.stringify(res));
} catch (e) {
  fail(String(e?.stderr || e?.message || e).slice(-600));
}
