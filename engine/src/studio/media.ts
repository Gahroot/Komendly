// Ozzy Studio media helpers: probe, poster, ratio, watermark (sharp PNG + ffmpeg overlay; no drawtext needed).
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { STUDIO_WATERMARK } from "../../../src/lib/studio/contracts";
import { ffmpegPath, ffprobePath, run } from "../modules/ezmotion/runtime";

export interface MediaInfo {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  /** Codec / pixel format of the first video stream, codec of the first audio stream (when present). */
  vcodec?: string | null;
  pixFmt?: string | null;
  acodec?: string | null;
}

export async function probeMedia(file: string, signal?: AbortSignal): Promise<MediaInfo | null> {
  const fp = await ffprobePath();
  if (!fp) return null;
  const r = await run(fp, ["-v", "error", "-show_entries", "stream=codec_type,codec_name,pix_fmt,width,height:format=duration", "-of", "json", file], { signal, timeoutMs: 30_000 });
  if (r.code !== 0) return null;
  const j = JSON.parse(r.stdout) as { streams?: Array<{ codec_type?: string; codec_name?: string; pix_fmt?: string; width?: number; height?: number }>; format?: { duration?: string } };
  const v = j.streams?.find((s) => s.codec_type === "video");
  const a = j.streams?.find((s) => s.codec_type === "audio");
  const d = Number(j.format?.duration);
  return { durationSec: Number.isFinite(d) && d > 0 ? d : null, width: v?.width ?? null, height: v?.height ?? null, hasVideo: !!v, hasAudio: !!a, vcodec: v?.codec_name ?? null, pixFmt: v?.pix_fmt ?? null, acodec: a?.codec_name ?? null };
}

/** Nearest delivery ratio label for a frame size. */
export function ratioOf(width: number, height: number): string {
  const r = width / Math.max(1, height);
  const opts: Array<[string, number]> = [["9:16", 9 / 16], ["4:5", 4 / 5], ["1:1", 1], ["16:9", 16 / 9]];
  return opts.reduce((best, o) => (Math.abs(Math.log(o[1] / r)) < Math.abs(Math.log(best[1] / r)) ? o : best))[0];
}

/** Poster: first non-black frame among a few early timestamps. */
export async function posterFrame(video: string, out: string, durationSec: number | null, signal?: AbortSignal): Promise<boolean> {
  const ff = await ffmpegPath();
  if (!ff) return false;
  const d = durationSec ?? 1;
  for (const t of [Math.min(0.5, d / 4), d * 0.2, d * 0.5, 0]) {
    const r = await run(ff, ["-y", "-v", "error", "-ss", t.toFixed(2), "-i", video, "-frames:v", "1", "-vf", "scale='min(1080,iw)':-2", "-q:v", "3", out], { signal, timeoutMs: 30_000 });
    if (r.code !== 0) continue;
    const st = await sharp(out).stats().catch(() => null);
    const mean = st ? st.channels.slice(0, 3).reduce((a, c) => a + c.mean, 0) / 3 : 0;
    if (mean > 12 || t === 0) return true;
  }
  return false;
}

export interface WatermarkGeometry {
  /** Watermark PNG size. */
  width: number;
  height: number;
  /** Offset from the right/bottom edges (safe area). */
  marginX: number;
  marginY: number;
}

/** Small and bottom-right; tall frames keep clear of the Reels/TikTok bottom UI band. */
export function watermarkGeometry(videoW: number, videoH: number): WatermarkGeometry {
  const short = Math.min(videoW, videoH);
  const height = Math.max(18, Math.round(short * 0.038));
  const width = Math.round(height * 11);
  const tall = videoH / videoW > 1.5;
  return { width, height, marginX: Math.round(videoW * 0.04), marginY: Math.round(videoH * (tall ? 0.2 : 0.045)) };
}

export async function watermarkPng(g: WatermarkGeometry, out: string, text = STUDIO_WATERMARK): Promise<void> {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const fs = Math.round(g.height * 0.62);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${g.width}" height="${g.height}">
  <rect x="0" y="0" width="${g.width}" height="${g.height}" rx="${Math.round(g.height / 2)}" fill="#000" fill-opacity="0.45"/>
  <text x="${g.width / 2}" y="${g.height / 2}" dominant-baseline="central" text-anchor="middle" font-family="Helvetica, Arial, DejaVu Sans, sans-serif" font-weight="700" font-size="${fs}" fill="#fff" fill-opacity="0.92">${esc}</text>
</svg>`;
  await writeFile(out, await sharp(Buffer.from(svg)).png().toBuffer());
}

/**
 * The engine's own render is already H.264 yuv420p at CRF 18: with no watermark and no length cut, re-encoding it
 * only costs time and a generation of quality, so the delivery remuxes it (faststart) instead.
 */
export function canCopyVideo(info: Pick<MediaInfo, "vcodec" | "pixFmt" | "durationSec">, o: { watermark: boolean; maxSeconds: number }): boolean {
  return !o.watermark && info.vcodec === "h264" && info.pixFmt === "yuv420p" && info.durationSec !== null && info.durationSec !== undefined && info.durationSec <= o.maxSeconds;
}

/** ffmpeg args: overlay the watermark PNG bottom-right, cap the length, H.264/AAC faststart (or a plain remux). */
export function finalArgs(o: { input: string; output: string; maxSeconds: number; watermark?: { png: string; g: WatermarkGeometry }; hasAudio: boolean; copy?: { video: boolean; audio: boolean }; loudnorm?: string; /** Last resort: keep the audio stream as it is. */ copyAudioAsIs?: boolean }): string[] {
  const args = ["-y", "-v", "error", "-i", o.input];
  // loudnorm resamples to 192 kHz internally: bring it back to 48 kHz for AAC. The layout is pinned to stereo: a render's audio
  // can arrive with an unspecified channel layout, and some ffmpeg builds then fail with "Cannot select channel layout".
  const audio = o.copyAudioAsIs ? ["-c:a", "copy"] : o.loudnorm ? ["-af", `${o.loudnorm},aresample=96000,aformat=channel_layouts=stereo,alimiter=limit=0.72:attack=5:release=70:level=false:latency=true,aresample=48000,afade=t=in:st=0:d=0.030`, "-ac", "2", "-c:a", "aac", "-b:a", "192k"] : ["-ac", "2", "-c:a", "aac", "-b:a", "160k"];
  if (o.copy?.video && !o.watermark) {
    args.push("-t", String(o.maxSeconds), "-map", "0:v:0", "-c:v", "copy");
    if (o.hasAudio) args.push("-map", "0:a:0?", ...(o.copy.audio && !o.loudnorm ? ["-c:a", "copy"] : audio));
    args.push("-movflags", "+faststart", o.output);
    return args;
  }
  if (o.watermark) args.push("-i", o.watermark.png);
  args.push("-t", String(o.maxSeconds));
  if (o.watermark) {
    args.push("-filter_complex", `[0:v][1:v]overlay=x=W-w-${o.watermark.g.marginX}:y=H-h-${o.watermark.g.marginY}:format=auto,format=yuv420p[v]`, "-map", "[v]");
  } else {
    args.push("-map", "0:v:0", "-vf", "format=yuv420p");
  }
  if (o.hasAudio) args.push("-map", "0:a:0?", ...audio);
  args.push("-c:v", "libx264", "-preset", "medium", "-crf", "20", "-profile:v", "high", "-movflags", "+faststart", o.output);
  return args;
}

/** Delivery loudness (social feeds normalise to about -14 LUFS; quieter ads sound weak next to them). */
export const LOUDNESS = { I: -14, TP: -1.5, LRA: 11 } as const;

/** loudnorm's first-pass measurement. */
export interface Loudness { input_i: number; input_tp: number; input_lra: number; input_thresh: number; target_offset: number }

/** Pure: the JSON block loudnorm prints (print_format=json) at the end of a measuring pass; null when absent or silent. */
export function parseLoudnorm(stderr: string): Loudness | null {
  const m = /\{[^{}]*"input_i"[^{}]*\}/.exec(stderr);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as Record<string, string>;
    const out = { input_i: Number(j.input_i), input_tp: Number(j.input_tp), input_lra: Number(j.input_lra), input_thresh: Number(j.input_thresh), target_offset: Number(j.target_offset) };
    return Object.values(out).every(Number.isFinite) && out.input_i > -60 ? out : null;
  } catch {
    return null;
  }
}

/** Pure: does this audio need normalising (more than 1 LU off the target, or peaks over the ceiling)? */
export function needsLoudnorm(m: Loudness | null): boolean {
  return Boolean(m) && (Math.abs(m!.input_i - LOUDNESS.I) > 1 || m!.input_tp > LOUDNESS.TP + 0.5);
}

/** Pure: the second-pass (measured, linear) loudnorm filter for a first-pass measurement. */
export function loudnormFilter(m: Loudness): string {
  return `loudnorm=I=${LOUDNESS.I}:TP=${LOUDNESS.TP}:LRA=${LOUDNESS.LRA}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
}

/** First loudnorm pass over a file's audio (STUDIO_LOUDNORM=0 off). Null on failure or silence. */
export async function measureLoudness(file: string, maxSeconds: number, signal?: AbortSignal): Promise<Loudness | null> {
  if (process.env.STUDIO_LOUDNORM === "0") return null;
  const ff = await ffmpegPath();
  if (!ff) return null;
  const r = await run(ff, ["-hide_banner", "-nostats", "-t", String(maxSeconds), "-i", file, "-map", "0:a:0?", "-af", `loudnorm=I=${LOUDNESS.I}:TP=${LOUDNESS.TP}:LRA=${LOUDNESS.LRA}:print_format=json`, "-f", "null", "-"], { signal, timeoutMs: 5 * 60_000 }).catch(() => null);
  return r && r.code === 0 ? parseLoudnorm(r.stderr) : null;
}

/** Re-encode the delivered video (watermark + length cap), with its audio normalised to about -14 LUFS (two-pass loudnorm). */
export async function finalizeDelivery(o: { input: string; output: string; maxSeconds: number; watermark: boolean; width: number; height: number; hasAudio: boolean; pngPath: string; signal?: AbortSignal; info?: Pick<MediaInfo, "vcodec" | "pixFmt" | "durationSec" | "acodec"> }): Promise<{ ok: boolean; error?: string; copied?: boolean; loudness?: number | null }> {
  const ff = await ffmpegPath();
  if (!ff) return { ok: false, error: "ffmpeg missing" };
  const measured = o.hasAudio ? await measureLoudness(o.input, o.maxSeconds, o.signal) : null;
  const loudnorm = needsLoudnorm(measured) ? loudnormFilter(measured!) : undefined;
  let wm: { png: string; g: WatermarkGeometry } | undefined;
  if (o.watermark) {
    const g = watermarkGeometry(o.width, o.height);
    await watermarkPng(g, o.pngPath);
    wm = { png: o.pngPath, g };
  }
  const copied = !wm && Boolean(o.info) && canCopyVideo(o.info as MediaInfo, { watermark: o.watermark, maxSeconds: o.maxSeconds });
  const copy = copied ? { video: true, audio: o.info?.acodec === "aac" && !loudnorm } : undefined;
  const base = { input: o.input, output: o.output, maxSeconds: o.maxSeconds, watermark: wm, hasAudio: o.hasAudio };
  // A loudness or audio-format problem must never cost the user their video: loudnorm -> plain stereo AAC -> the audio untouched.
  const attempts: { label: string; args: string[]; loudness: number | null }[] = [
    { label: "loudnorm", args: finalArgs({ ...base, copy, ...(loudnorm ? { loudnorm } : {}) }), loudness: measured?.input_i ?? null },
    ...(loudnorm || copy?.audio ? [{ label: "plain", args: finalArgs({ ...base, copy: copy ? { ...copy, audio: false } : undefined }), loudness: null }] : []),
    ...(o.hasAudio ? [{ label: "audio-as-is", args: finalArgs({ ...base, copy, copyAudioAsIs: true }), loudness: null }] : []),
  ];
  let firstError = "";
  for (const at of attempts) {
    const r = await run(ff, at.args, { signal: o.signal, timeoutMs: 10 * 60_000 });
    if (r.code === 0) return { ok: true, copied, loudness: at.loudness, ...(firstError ? { error: `fallback ${at.label}: ${firstError.slice(0, 200)}` } : {}) };
    if (!firstError) firstError = r.stderr.slice(-400);
    if (o.signal?.aborted) break;
  }
  return { ok: false, error: firstError };
}
