import type { ReferenceMoment } from "../../../src/lib/reference-library/contracts";

export const SCAN_WINDOW_MS = 10_000;
export const MAX_SCAN_WINDOWS = 6;
export const SCAN_WIDTH = 64, SCAN_HEIGHT = 36;
export const AUDIO_BIN_MS = 100;

export function scanWindows(durationMs: number) {
  const count = Math.min(MAX_SCAN_WINDOWS, Math.ceil(durationMs / SCAN_WINDOW_MS));
  const span = Math.min(durationMs, SCAN_WINDOW_MS);
  return Array.from({ length: count }, (_, i) => {
    const startMs = durationMs <= MAX_SCAN_WINDOWS * SCAN_WINDOW_MS ? i * SCAN_WINDOW_MS : Math.round(i * (durationMs - span) / (count - 1));
    return { startMs, endMs: Math.min(startMs + span, durationMs) };
  });
}

type Candidate = { moment: ReferenceMoment; strength: number };
export interface PictureSample { timestampMs: number; rgb: Buffer }
export interface MixBin { timestampMs: number; dbfs: number }

function distance(a: PictureSample, b: PictureSample) {
  let difference = 0, changedPixels = 0;
  for (let i = 0; i < a.rgb.length; i += 3) {
    const delta = Math.max(Math.abs(a.rgb[i]! - b.rgb[i]!), Math.abs(a.rgb[i + 1]! - b.rgb[i + 1]!), Math.abs(a.rgb[i + 2]! - b.rgb[i + 2]!));
    difference += delta;
    changedPixels += Number(delta >= 40);
  }
  const pixels = a.rgb.length / 3;
  return { mean: difference / pixels / 255, fraction: changedPixels / pixels };
}

/** Refine only a distinct source-frame transition. An ambiguous bracket stays an interval. */
export function refinePictureBracket(moment: ReferenceMoment, frames: readonly PictureSample[]): ReferenceMoment {
  const coarse = moment.measurement;
  if (coarse?.kind !== "picture_change" || coarse.onset !== "abrupt") return moment;
  const steps = frames.slice(1).flatMap((after, i) => {
    const before = frames[i]!;
    if (before.timestampMs < coarse.beforeMs || after.timestampMs > coarse.afterMs || after.timestampMs <= before.timestampMs) return [];
    return [{ before, after, ...distance(before, after) }];
  }).sort((a, b) => b.mean - a.mean);
  const step = steps[0];
  if (!step || step.mean < .13 || step.fraction < .25 || step.mean < (steps[1]?.mean ?? 0) * 1.6 + .01) return moment;
  const beforeMs = step.before.timestampMs, afterMs = step.after.timestampMs;
  const changedAreaPct = Math.round(step.fraction * 100);
  return { ...moment, startMs: afterMs, measurement: { ...coarse, beforeMs, afterMs, changedAreaPct, precision: "adjacent_decoded" },
    observation: `About ${changedAreaPct}% of reduced picture pixels changed sharply between consecutive decoded frames at ${beforeMs} and ${afterMs} ms. A cut is possible, not confirmed.` };
}

export function measurePicture(samples: readonly PictureSample[], durationMs: number): Candidate[] {
  const candidates: Candidate[] = [];
  for (let i = 3; i + 2 < samples.length; i++) {
    const [pre, _, before, after, next, post] = samples.slice(i - 3, i + 3) as [PictureSample, PictureSample, PictureSample, PictureSample, PictureSample, PictureSample];
    // No inference across sparse samples, a hole in the stream, or separate scan windows.
    const firstHold = before.timestampMs - pre.timestampMs, secondHold = post.timestampMs - after.timestampMs;
    if (firstHold < 145 || secondHold < 145 || firstHold > 450 || secondHold > 450 || after.timestampMs - before.timestampMs > 220) continue;
    const step = distance(before, after);
    if (step.fraction < 0.045 || step.mean < 0.022) continue;
    const held = distance(pre, post);
    if (held.mean < step.mean * 0.65 || held.fraction < step.fraction * 0.65) continue; // flash/return
    const background = Math.max(distance(pre, before).mean, distance(after, next).mean, distance(after, post).mean);
    if (step.mean < background * 2.5 + 0.012) continue; // ordinary movement without a distinct step
    const abrupt = step.mean >= 0.13 && step.fraction >= 0.25;
    const localized = step.fraction <= 0.30 && step.mean / step.fraction >= 0.28;
    if (!abrupt && !localized) continue;
    const startMs = after.timestampMs, endMs = Math.min(durationMs, post.timestampMs + 1);
    const changedAreaPct = Math.round(step.fraction * 100);
    candidates.push({ strength: step.mean - background, moment: {
      id: `scene-${startMs}`, category: "picture", evidence: "measured", layers: [], startMs, endMs,
      technique: abrupt ? "Abrupt sustained picture change" : "Localized sustained picture change",
      observation: `About ${changedAreaPct}% of reduced picture pixels changed sharply between ${before.timestampMs} and ${startMs} ms and the picture remained different in the following samples. ${abrupt ? "A cut is possible, not confirmed." : "Source of the local change is not identified."}`,
      measurement: { kind: "picture_change", onset: abrupt ? "abrupt" : "localized", changedAreaPct, beforeMs: before.timestampMs, afterMs: startMs },
    } });
  }
  return candidates;
}

const meanDb = (bins: readonly MixBin[]) => Math.round(10 * Math.log10(bins.reduce((sum, b) => sum + 10 ** (b.dbfs / 10), 0) / bins.length));
const contiguous = (bins: readonly MixBin[]) => bins.every((b, i) => i === 0 || Math.abs(b.timestampMs - bins[i - 1]!.timestampMs - AUDIO_BIN_MS) <= 4);
const settled = (bins: readonly MixBin[]) => Math.max(...bins.map((b) => b.dbfs)) - Math.min(...bins.map((b) => b.dbfs)) <= 5;
const QUIET_DBFS = -55;

export function measureMix(bins: readonly MixBin[], durationMs: number): Candidate[] {
  const candidates: Candidate[] = [];
  const gaps: { startMs: number; endMs: number }[] = [];
  for (let i = 0; i < bins.length; i++) {
    if (bins[i]!.dbfs > QUIET_DBFS) continue;
    const begin = i;
    while (i + 1 < bins.length && bins[i + 1]!.dbfs <= QUIET_DBFS && contiguous(bins.slice(i, i + 2))) i++;
    const before = bins.slice(Math.max(0, begin - 3), begin), after = bins.slice(i + 1, i + 4);
    if (i - begin < 2 || before.length !== 3 || after.length !== 3 || !contiguous(bins.slice(begin - 3, i + 4))) continue;
    const beforeDbfs = meanDb(before), afterDbfs = meanDb(after);
    if (beforeDbfs < -38 || afterDbfs < -38 || !settled(before) || !settled(after)) continue;
    const startMs = bins[begin]!.timestampMs, endMs = Math.min(durationMs, bins[i]!.timestampMs + AUDIO_BIN_MS);
    gaps.push({ startMs, endMs });
    candidates.push({ strength: 30 + Math.min(beforeDbfs, afterDbfs) - QUIET_DBFS, moment: {
      id: `mix-gap-${startMs}`, category: "sound_design", technique: "Near-silent gap in delivered mix", evidence: "measured", layers: [], startMs, endMs,
      observation: `The delivered mix stayed at or below ${QUIET_DBFS} dBFS RMS in 100 ms blocks, between higher-level audio (about ${beforeDbfs} and ${afterDbfs} dBFS RMS). This measures near-silence, not its cause or intent.`,
      measurement: { kind: "near_silent_gap", atMostDbfs: QUIET_DBFS, beforeDbfs, afterDbfs, windowMs: AUDIO_BIN_MS },
    } });
  }
  for (let i = 3; i + 2 < bins.length; i++) {
    const startMs = bins[i]!.timestampMs;
    if (gaps.some((gap) => gap.startMs <= startMs && startMs <= gap.endMs + AUDIO_BIN_MS)) continue;
    const before = bins.slice(i - 3, i), after = bins.slice(i, i + 3);
    if (!contiguous([...before, ...after]) || !settled(before) || !settled(after)) continue;
    const beforeDbfs = meanDb(before), afterDbfs = meanDb(after);
    const strength = Math.abs(beforeDbfs - afterDbfs);
    if (strength < 12 || Math.max(beforeDbfs, afterDbfs) < -36) continue;
    const endMs = Math.min(durationMs, after.at(-1)!.timestampMs + AUDIO_BIN_MS);
    candidates.push({ strength, moment: {
      id: `mix-${startMs}`, category: "sound_design", evidence: "measured", layers: [], startMs, endMs,
      technique: afterDbfs > beforeDbfs ? "Sustained rise in mix level" : "Sustained fall in mix level",
      observation: `Measured loud/quiet dynamics: block RMS moves from about ${beforeDbfs} to ${afterDbfs} dBFS in the delivered mix. This measures signal level, not a production choice.`,
      measurement: { kind: "mix_level_shift", beforeDbfs, afterDbfs, windowMs: AUDIO_BIN_MS },
    } });
  }
  return candidates;
}

/** Retain the strongest distinct event per part of the timeline before filling from the same part. */
export function spreadCandidates(candidates: readonly Candidate[], durationMs: number, slots: number) {
  const ranked = [...candidates].sort((a, b) => b.strength - a.strength || a.moment.startMs - b.moment.startMs);
  const distinct: Candidate[] = [];
  for (const c of ranked) {
    if (distinct.every(({ moment }) => Math.abs(moment.startMs - c.moment.startMs) >= 550)) distinct.push(c);
  }
  const buckets = new Set<number>();
  const spread = distinct.filter(({ moment }) => {
    const zone = Math.floor(moment.startMs * slots / durationMs);
    if (buckets.has(zone)) return false;
    buckets.add(zone);
    return true;
  });
  return [...spread, ...distinct.filter((c) => !spread.includes(c))].map((c) => c.moment);
}
