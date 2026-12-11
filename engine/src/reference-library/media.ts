import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ReferenceMoment } from "../../../src/lib/reference-library/contracts";
import { AUDIO_BIN_MS, MAX_SCAN_WINDOWS, SCAN_HEIGHT, SCAN_WIDTH, measureMix, measurePicture, refinePictureBracket, scanWindows, spreadCandidates, type MixBin } from "./signals";

const run = promisify(execFile);
const demux = ["-protocol_whitelist", "file", "-enable_drefs", "0", "-f", "mov"];
const ffmpeg = (args: string[], signal: AbortSignal, maxBuffer = 220_000) => run("ffmpeg", ["-hide_banner", "-nostdin", "-filter_threads", "1", ...args], { signal, timeout: 18_000, maxBuffer, encoding: "buffer" });
// Read integer microsecond PTS rather than ffmpeg's rounded pts_time display.
const times = (data: Buffer) => [...data.toString().matchAll(/\bpts:\s*(-?\d+)\s+pts_time:/g)].map((m) => Number(m[1]) / 1000);
const seconds = (n: number) => (n / 1000).toFixed(6);

export interface TimedFrame { timestampMs: number; jpeg: Buffer }
export interface ClipInfo { durationMs: number; width: number; height: number; audioState: "track_present" | "no_track" }

async function probe(file: string, signal: AbortSignal): Promise<ClipInfo | null> {
  const { stdout } = await run("ffprobe", ["-v", "error", ...demux, "-show_entries", "stream=codec_type,width,height,duration,start_time:format=duration,start_time", "-of", "json", file], { signal, timeout: 5_000, maxBuffer: 40_000 });
  type Stream = { codec_type?: string; width?: number; height?: number; duration?: string; start_time?: string };
  const result = JSON.parse(stdout) as { streams?: Stream[]; format?: { duration?: string; start_time?: string } };
  const stream = result.streams?.find((s) => s.codec_type === "video");
  const streamDuration = Number(stream?.duration);
  const offset = Number(stream?.start_time ?? 0) - Number(result.format?.start_time ?? 0);
  const durationMs = Math.round((Number.isFinite(streamDuration) ? streamDuration + Math.max(0, offset || 0) : Number(result.format?.duration)) * 1000);
  const width = stream?.width ?? 0, height = stream?.height ?? 0;
  if (!Number.isFinite(durationMs) || durationMs < 1000 || durationMs > 7_200_000 || Math.min(width, height) < 176 || Math.max(width, height) > 4096) return null;
  return { durationMs, width, height, audioState: result.streams?.some((s) => s.codec_type === "audio") ? "track_present" : "no_track" };
}

export async function withClip<T>(video: Buffer, runClip: (file: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), "kmd-reference-"));
  try {
    const file = join(folder, "original.mp4");
    await writeFile(file, video, { mode: 0o600 });
    return await runClip(file);
  } finally { await rm(folder, { recursive: true, force: true }); }
}

export async function frameAt(file: string, atMs: number, signal: AbortSignal): Promise<TimedFrame | null> {
  const { stdout, stderr } = await ffmpeg(["-loglevel", "info", "-threads", "2", "-copyts", "-start_at_zero", "-ss", seconds(atMs), ...demux, "-i", file, "-map", "0:v:0", "-an", "-sn", "-frames:v", "1", "-vf", "scale=480:480:force_original_aspect_ratio=decrease:force_divisible_by=2,settb=1/1000000,showinfo=checksum=0", "-c:v", "mjpeg", "-threads", "1", "-q:v", "5", "-f", "image2pipe", "pipe:1"], signal);
  const timestampMs = Math.round(times(stderr)[0] ?? NaN);
  return timestampMs >= 0 && stdout[0] === 0xff && stdout[1] === 0xd8 ? { timestampMs, jpeg: stdout } : null;
}

type SampleWindow = ReturnType<typeof scanWindows>[number];
const windowInput = (file: string, { startMs, endMs }: SampleWindow) => ["-threads", "2", "-copyts", "-start_at_zero", "-ss", seconds(startMs), "-t", seconds(endMs - startMs), ...demux, "-i", file];

async function pictureWindow(file: string, window: SampleWindow, signal: AbortSignal, dense = false) {
  const sampling = dense ? "" : "select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,0.075),";
  const { stdout, stderr } = await ffmpeg(["-loglevel", "info", ...windowInput(file, window), "-map", "0:v:0", "-an", "-sn", "-vf", `${sampling}scale=${SCAN_WIDTH}:${SCAN_HEIGHT}:flags=area,format=rgb24,settb=1/1000000,showinfo=checksum=0`, "-fps_mode", "passthrough", "-threads", "1", "-f", "rawvideo", "pipe:1"], signal, dense ? 350_000 : 1_100_000);
  const stride = SCAN_WIDTH * SCAN_HEIGHT * 3;
  const stamps = times(stderr);
  if (stamps.length * stride !== stdout.length) throw new Error("reference_picture_timestamps_mismatch");
  return stamps.flatMap((stamp, i) => stamp >= window.startMs - 0.5 && stamp < window.endMs ? [{ timestampMs: Math.round(stamp), rgb: stdout.subarray(i * stride, (i + 1) * stride) }] : []);
}

async function audioWindow(file: string, window: SampleWindow, signal: AbortSignal) {
  // Decode only inside FFmpeg. No PCM, excerpt, or synthetic padding is written or returned.
  const { stdout } = await ffmpeg(["-loglevel", "error", ...windowInput(file, window), "-map", "0:a:0", "-vn", "-sn", "-af", "aresample=48000,asetnsamples=n=4800:p=0,aselect=gte(samples_n\\,4800),astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=RMS_level,asettb=1/1000000,ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=-", "-f", "null", "-"], signal, 40_000);
  const bins: MixBin[] = [];
  for (const m of stdout.toString().matchAll(/\bpts:\s*(-?\d+)\s+pts_time:[^\r\n]+\r?\nlavfi\.astats\.Overall\.RMS_level=([^\r\n]+)/g)) {
    const timestampMs = Math.round(Number(m[1]) / 1000);
    const dbfs = m[2] === "-inf" ? -120 : Number(m[2]);
    if (Number.isFinite(dbfs) && dbfs <= 24 && timestampMs >= window.startMs && timestampMs + AUDIO_BIN_MS <= window.endMs) bins.push({ timestampMs, dbfs: Math.max(-120, dbfs) });
  }
  return bins;
}

export const MAX_OVERVIEW_FRAMES = 40;
const MAX_MOMENTS = Math.floor((MAX_OVERVIEW_FRAMES - 13 - 6) / 3);
const sortedFrames = (frames: Iterable<TimedFrame>) => [...new Map([...frames].map((f) => [f.timestampMs, f])).values()].sort((a, b) => a.timestampMs - b.timestampMs);

async function decodeTargets(file: string, requested: readonly number[], signal: AbortSignal) {
  const results = new Map<number, TimedFrame>();
  // Batch two decoders per reference to leave production renderer capacity.
  for (let i = 0; i < requested.length; i += 2) {
    const decoded = await Promise.all(requested.slice(i, i + 2).map(async (t) => [t, await frameAt(file, t, signal)] as const));
    for (const [t, frame] of decoded) if (frame && Math.abs(t - frame.timestampMs) <= 200) results.set(t, frame);
  }
  return results;
}

/** Worker-only contract: never set waveform unless the publisher grant covers processing AND indexing. */
export async function inspectClip(video: Buffer, publisherMoments: readonly ReferenceMoment[], signal: AbortSignal, { waveform = false } = {}) {
  return withClip(video, async (file) => {
    const info = await probe(file, signal);
    if (!info) return { reason: "unusable_video" } as const;
    const momentIds = new Set(publisherMoments.map((m) => m.id));
    const windows = scanWindows(info.durationMs);
    const picture = [], sound: MixBin[] = [];
    for (const window of windows) picture.push(...await pictureWindow(file, window, signal));
    // Publisher notes alone cannot establish a visual technique on otherwise generic footage.
    const uniqueId = (m: ReferenceMoment) => {
      if (!momentIds.has(m.id)) return m;
      let i = 1;
      while (momentIds.has(`${m.id}-${i}`)) i++;
      return { ...m, id: `${m.id}-${i}` };
    };
    const measured = spreadCandidates(measurePicture(picture, info.durationMs), info.durationMs, MAX_SCAN_WINDOWS).map(uniqueId);
    if (!measured.length) return { reason: "no_specific_timed_technique" } as const;
    if (waveform && info.audioState === "track_present") {
      const audioSignal = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
      for (const window of windows) {
        if (audioSignal.aborted) break;
        try { sound.push(...await audioWindow(file, window, audioSignal)); }
        catch { signal.throwIfAborted(); } // Unreadable audio is not evidence of silence or a picture failure.
      }
    }
    const mix = spreadCandidates(measureMix(sound, info.durationMs), info.durationMs, 3).map(uniqueId);
    const notes = publisherMoments.filter((m) => m.endMs <= info.durationMs && (m.category !== "sound_design" || (info.audioState === "track_present" && m.layers.length > 0))).sort((a, b) => a.startMs - b.startMs);
    const moments = [...measured.slice(0, 4), ...mix.slice(0, 2), ...notes.slice(0, 1), ...measured.slice(4), ...mix.slice(2), ...notes.slice(1)].slice(0, MAX_MOMENTS);
    const precise = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
    for (let i = 0; i < moments.length && !precise.aborted; i++) {
      const moment = moments[i]!;
      const cue = moment.measurement;
      if (cue?.kind !== "picture_change" || cue.onset !== "abrupt") continue;
      try {
        const frames = await pictureWindow(file, { startMs: Math.max(0, cue.beforeMs - 30), endMs: Math.min(info.durationMs, cue.afterMs + 31) }, precise, true);
        moments[i] = refinePictureBracket(moment, frames);
      } catch { signal.throwIfAborted(); }
    }
    const targets = new Set<number>();
    for (let t = 0; t <= 3000 && t < info.durationMs; t += 250) targets.add(t);
    for (let i = 1; i <= 6; i++) targets.add(Math.round(i * Math.max(0, info.durationMs - 250) / 6));
    const evidenceTargets = moments.map((m) => {
      const onset = m.measurement?.kind === "picture_change" ? m.measurement : undefined;
      const before = onset ? Math.max(0, onset.beforeMs - 1) : Math.max(0, m.startMs - 250);
      const at = Math.max(0, m.startMs - 1);
      const after = onset ? m.endMs - 2 : m.startMs + Math.min(500, Math.floor((m.endMs - m.startMs) / 2));
      for (const t of [before, at, after]) targets.add(t);
      return { m, before, at, after };
    });
    const results = await decodeTargets(file, [...targets].sort((a, b) => a - b), signal);
    const frames = sortedFrames(results.values()).filter((f) => f.timestampMs < info.durationMs);
    const supported = evidenceTargets.flatMap(({ m, before, at, after }) => {
      const from = results.get(before), middle = results.get(at), to = results.get(after);
      if (!middle || middle.timestampMs >= info.durationMs) return [];
      if (m.measurement?.kind === "picture_change" && (!from || !to || from.timestampMs >= middle.timestampMs || middle.timestampMs >= to.timestampMs || to.timestampMs >= info.durationMs)) return [];
      return [m];
    });
    if (frames.length < 3 || !supported.some((m) => m.measurement?.kind === "picture_change")) return { reason: "technique_frames_unavailable" } as const;
    const pictureChanges = supported.filter((m) => m.measurement?.kind === "picture_change");
    const linked = supported.map((m) => {
      if (m.category !== "sound_design" || m.evidence !== "measured") return m;
      const hit = pictureChanges.find((p) => Math.min(Math.abs(p.startMs - m.startMs), Math.abs(p.startMs - m.endMs)) <= 250);
      return hit ? { ...m, pictureSync: `Measured picture change near ${hit.startMs} ms; time proximity only, not evidence of intended sync.` } : m;
    });
    return { reason: "timed_technique", info, coverage: { windows, pictureSamples: picture.length, audioBins: sound.length }, moments: linked.sort((a, b) => a.startMs - b.startMs), frames } as const;
  });
}

/** Pick the closest observed frame within 250 ms of each request, breaking ties earlier. */
export async function framesInRange(file: string, startMs: number, endMs: number, stepMs: number, durationMs: number, signal: AbortSignal) {
  const requests: number[] = [];
  if (stepMs < 33 || endMs < startMs || Math.floor((endMs - startMs) / stepMs) >= 8) return [];
  for (let t = startMs; t <= endMs && t < durationMs; t += stepMs) requests.push(t);
  const nearest = new Set<number>();
  // Keep each timestamp-only decode to <=4.5s even when the full requested range is longer.
  for (let i = 0; i < requests.length;) {
    const left = requests[i]!;
    let j = i + 1;
    while (j < requests.length && requests[j]! - left <= 4_000) j++;
    const window = { startMs: Math.max(0, left - 250), endMs: Math.min(durationMs, requests[j - 1]! + 251) };
    const { stderr } = await ffmpeg(["-loglevel", "info", ...windowInput(file, window), "-map", "0:v:0", "-an", "-sn", "-vf", "scale=32:18,settb=1/1000000,showinfo=checksum=0", "-fps_mode", "passthrough", "-f", "null", "-"], signal, 1_200_000);
    const stamps = times(stderr).filter((t) => t >= 0 && t < durationMs).sort((a, b) => a - b);
    for (const request of requests.slice(i, j)) {
      let best: number | undefined;
      for (const stamp of stamps) {
        const delta = Math.abs(stamp - request);
        if (delta <= 250 && (best === undefined || delta < Math.abs(best - request))) best = stamp;
      }
      if (best !== undefined) nearest.add(best);
    }
    i = j;
  }
  const results = await decodeTargets(file, [...nearest], signal);
  return sortedFrames([...results].filter(([target, frame]) => frame.timestampMs === Math.round(target) && frame.timestampMs < durationMs).map(([, frame]) => frame));
}

export async function excerptAt(file: string, startMs: number, endMs: number, signal: AbortSignal): Promise<Buffer | null> {
  const { stdout } = await ffmpeg(["-loglevel", "error", "-ss", seconds(startMs), ...demux, "-i", file, "-map", "0:a:0", "-vn", "-sn", "-t", seconds(endMs - startMs), "-c:a", "libmp3lame", "-b:a", "96k", "-f", "mp3", "pipe:1"], signal, 200_000);
  return stdout.length > 500 ? stdout : null;
}
