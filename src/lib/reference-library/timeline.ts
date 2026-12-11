import { z } from "zod";
import { FRAME_API_LIMIT, readEvidence, type ReferenceMoment } from "./contracts";

const timelineTime = z.number().int().min(0).max(7_200_000);
export const timelineInput = z.object({ id: readEvidence.shape.id, momentId: readEvidence.shape.id.optional(), startMs: timelineTime.optional(), endMs: timelineTime.optional(), limit: readEvidence.shape.limit }).strict().refine(
  ({ startMs, endMs, momentId }) => momentId ? startMs === undefined && endMs === undefined : endMs === undefined || (endMs > (startMs ?? 0) && endMs - (startMs ?? 0) <= 12_000),
  "Specify a moment or an explicit range up to 12 seconds",
);

export function sourceTimelineWindow(input: z.output<typeof timelineInput>, moments: ReferenceMoment[], durationMs: number | null) {
  const moment = input.momentId ? moments.find(m => m.id === input.momentId) : undefined;
  if (input.momentId && !moment) return null;
  const duration = durationMs ?? 7_200_000;
  const cue = moment?.measurement?.kind === "picture_change" ? moment.measurement : null;
  // Timed picture moments typically start at the changed frame. Retain the previous frame when
  // inspecting by ID, or the agent only receives the after state of the edit.
  const startMs = moment ? Math.min(moment.startMs, cue?.beforeMs ?? moment.startMs) : input.startMs ?? 0;
  const endMs = Math.min(duration, input.endMs ?? (moment ? Math.min(moment.endMs, startMs + 12_000) : startMs + 3000));
  return endMs > startMs ? { startMs, endMs } : null;
}

const soundLane = (layer: ReferenceMoment["layers"][number]["layer"]) => layer === "silence" ? "dynamics" as const : layer;
const overlaps = (start: number, end: number, range: { startMs: number; endMs: number }) => start <= range.endMs && end >= range.startMs;

type Frame = { timestampMs: number; path: string };
type TimelineRef = {
  id: string; durationMs: number | null; availability: string; moments: ReferenceMoment[]; frames: Frame[];
  audio: { playback: string; analysis: string; track: string };
};

/** Show observations on the source clock, not invented stems or alignment. Publisher notes, measured
 * boundaries, and possible listener effects are separate. A role inherited from a moment does not
 * establish the exact start, end, or overlap of that sound. */
export function assembleReferenceTimeline(ref: TimelineRef, range: { startMs: number; endMs: number }, limit = FRAME_API_LIMIT) {
  const { startMs, endMs } = range;
  const pictureAvailable = ref.availability === "inspectable";
  const frames = pictureAvailable ? ref.frames.filter(f => overlaps(f.timestampMs, f.timestampMs, range)).sort((a, b) => a.timestampMs - b.timestampMs).slice(0, limit) : [];
  const rows = pictureAvailable ? ref.moments.filter(m => overlaps(m.startMs, m.endMs, range)).slice(0, 48).flatMap(m => {
    const claim = m.measurement;
    const pictureCue = m.category === "picture" && m.evidence === "measured" && claim?.kind === "picture_change" ? claim : null;
    const time = { startMs: pictureCue?.beforeMs ?? m.startMs, endMs: pictureCue?.afterMs ?? m.endMs };
    const pictureFrames = frames.filter(f => overlaps(f.timestampMs, f.timestampMs, time)).map(f => f.timestampMs);
    const evidence = { referenceId: ref.id, momentId: m.id, frames: pictureFrames, audio: m.category === "sound_design" && ref.audio.playback === "permissioned_excerpt" ? "request_interval" : "unavailable" };
    const base = { ...time, observation: m.observation, technique: m.technique, evidence, interpretation: m.listenerEffect ?? null };
    if (m.category !== "sound_design") return [{ ...base, lane: m.category === "motion_graphics" ? "graphics" : m.category,
      timing: pictureCue ? pictureCue.precision === "adjacent_decoded" ? "measured_frame_bracket" : "sampled_interval" : "publisher_range", role: null as string | null, pointMs: pictureCue?.precision === "adjacent_decoded" && pictureCue.onset === "abrupt" ? pictureCue.afterMs : null }];
    const dynamics = m.evidence === "measured" && (claim?.kind === "mix_level_shift" || claim?.kind === "near_silent_gap");
    if (dynamics) return [{ ...base, lane: "dynamics", timing: "measured_mix_window", role: null, pointMs: null }];
    if (!m.layers.length) return [{ ...base, lane: "sound_unclassified", timing: "publisher_range", role: null, pointMs: null }];
    return m.layers.flatMap(({ layer, role, interval }) => {
      const cue = m.evidence === "publisher_observation" ? interval : undefined;
      if (cue && !overlaps(cue.startMs, cue.endMs, range)) return [];
      const linked = cue ? { ...evidence, frames: frames.filter(f => overlaps(f.timestampMs, f.timestampMs, cue)).map(f => f.timestampMs) } : evidence;
      return [{ ...base, ...cue, evidence: linked, lane: soundLane(layer), timing: cue ? "publisher_layer_interval" : "associated_moment_only", role, pointMs: null }];
    });
  }).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs) : [];
  return { clock: "source_ms" as const, range, referenceId: ref.id, frames, rows,
    trackClaims: "flattened_observations_only" as const,
    media: { picture: !pictureAvailable ? "unavailable" : frames.length ? "indexed_frames" : "request_interval", audio: pictureAvailable ? ref.audio : { playback: "unavailable", analysis: "unavailable", track: "unavailable" } } };
}
