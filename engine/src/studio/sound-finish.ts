import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { ffmpegPath, run } from "../modules/ezmotion/runtime";
import { probeMedia } from "./media";
import { planGestures, renderGestures, skipEffects } from "./sound-direction";
import { ensureMusic } from "./music-fallback";

// A pre-rendered file has no layer clock. Do not stack effects over an unknown finished mix.
// For silent exports, use actual picture changes and the same recorded kit as the composition path.
export async function finishExport(
  video: string,
  workDir: string,
  userText: string,
  salt: string,
  signal: AbortSignal,
) {
  const info = await probeMedia(video, signal);
  const durationSec = info?.durationSec;
  if (!durationSec || !info.hasVideo || durationSec > 180 || signal.aborted)
    return null;
  const ff = await ffmpegPath();
  if (!ff) return null;
  if (info.hasAudio) {
    const check = await run(
      ff,
      [
        "-hide_banner",
        "-nostats",
        "-i",
        video,
        "-vn",
        "-af",
        "volumedetect",
        "-f",
        "null",
        "-",
      ],
      { signal, timeoutMs: 30000 },
    );
    const peak = Number(check.stderr.match(/max_volume: ([-.\d]+) dB/)?.[1]);
    if (check.code || !Number.isFinite(peak) || peak > -75) return null;
  }
  const music =
    process.env.STUDIO_MUSIC_FALLBACK !== "0"
      ? await ensureMusic({
          video,
          workDir,
          userText,
          durationSec,
          salt,
          signal,
        })
      : null;
  if (skipEffects(userText) || process.env.STUDIO_AUTO_SFX === "0")
    return music;
  const scan = await run(
    ff,
    [
      "-hide_banner",
      "-nostats",
      "-i",
      video,
      "-an",
      "-vf",
      "scale=160:-2,select='gt(scene,0.35)',showinfo",
      "-f",
      "null",
      "-",
    ],
    { signal, timeoutMs: 30000 },
  );
  if (scan.code) return music;
  const cuts = Array.from(
    scan.stderr.matchAll(/pts_time:\s*([\d.]+)/g),
    (m) => ({ t: Number(m[1]), sfx: "cut" }),
  ).filter((c) => c.t < durationSec - 0.5);
  const duration = Math.round(durationSec * 1000);
  const plan = planGestures(cuts, duration, false);
  if (!plan.length) return music;
  const bytes = await renderGestures(plan, duration);
  if (!bytes) return music;
  const stem = join(workDir, "cut-sfx.wav"),
    file = join(workDir, "cut-sound.mp4");
  await writeFile(stem, bytes, { flag: "wx" });
  const mix = music
    ? [
        "-filter_complex",
        "[0:a][1:a]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.90:level=false:latency=true[out]",
        "-map",
        "[out]",
      ]
    : ["-map", "1:a:0"];
  const result = await run(
    ff,
    [
      "-n",
      "-v",
      "error",
      "-i",
      music?.file ?? video,
      "-i",
      stem,
      "-map",
      "0:v:0",
      ...mix,
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-movflags",
      "+faststart",
      file,
    ],
    { signal, timeoutMs: 60000 },
  );
  return result.code ? music : { ...music, file, style: "picture-cuts" };
}
