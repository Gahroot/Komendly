import { describe, expect, it } from "vitest";
import { momentSchema } from "../contracts";
import { assembleReferenceTimeline, sourceTimelineWindow, timelineInput } from "../timeline";

const moment = { startMs: 4800, endMs: 5201, technique: "Reveal", observation: "Incoming voice before picture", id: "edit" };
const picture = momentSchema.parse({ ...moment, category: "picture", evidence: "measured", measurement: { kind: "picture_change", onset: "abrupt", beforeMs: 5167, afterMs: 5200, changedAreaPct: 99, precision: "adjacent_decoded" } });
const audio = momentSchema.parse({ ...moment, id: "audio", category: "sound_design", evidence: "publisher_observation", listenerEffect: "Creates anticipation", layers: [{ layer: "dialogue", role: "Incoming voice" }, { layer: "ambience", role: "Room shifts" }] });
const graphics = momentSchema.parse({ ...moment, id: "graphic", category: "motion_graphics", evidence: "publisher_observation" });
const quiet = momentSchema.parse({ ...moment, id: "quiet", category: "sound_design", evidence: "measured", measurement: { kind: "near_silent_gap", beforeDbfs: -24, afterDbfs: -20, atMostDbfs: -59, windowMs: 100 } });
const ref = { id: "r1", durationMs: 10000, availability: "inspectable", moments: [picture, audio, graphics, quiet], frames: [4800, 5167, 5200, 5435].map(timestampMs => ({ timestampMs, path: `/frame/${timestampMs}` })), audio: { playback: "permissioned_excerpt", analysis: "publisher_observations", track: "track_present" } };

describe("source-clock timeline", () => {
  it("preserves decoded cut timestamps, labels graphics and does not infer sound offsets from shared annotations", () => {
    const view = assembleReferenceTimeline(ref, {startMs: 4800, endMs: 5201});
    expect(view.frames.map(f => f.timestampMs)).toEqual([4800, 5167, 5200]);
    expect(view.rows.find(r => r.lane === "picture")).toMatchObject({ pointMs: 5200, startMs: 5167, endMs: 5200, timing: "measured_frame_bracket", evidence: { frames: [5167, 5200] } });
    expect(view.rows.find(r => r.lane === "graphics")).toMatchObject({ pointMs: null, timing: "publisher_range" });
    expect(view.rows.find(r => r.lane === "dialogue")).toMatchObject({ pointMs: null, timing: "associated_moment_only", evidence: { referenceId: "r1", momentId: "audio", audio: "request_interval" }, interpretation: "Creates anticipation" });
    expect(view.rows.find(r => r.lane === "ambience")?.startMs).toBe(4800);
    expect(view.rows.find(r => r.lane === "dynamics")?.timing).toBe("measured_mix_window");
    expect(view.trackClaims).toBe("flattened_observations_only");
  });
  it("separates missing playback from observed quiet and suppresses timelines for link-only records", () => {
    const range = {startMs: 4800, endMs: 5201};
    const restricted = { ...ref, audio: { ...ref.audio, playback: "unavailable" } };
    expect(assembleReferenceTimeline(restricted, range).rows.find(r => r.lane === "dynamics")?.evidence.audio).toBe("unavailable");
    expect(assembleReferenceTimeline({ ...restricted, availability: "link_only" }, range)).toMatchObject({ frames: [], rows: [], media: { picture: "unavailable", audio: { track: "unavailable" } } });
  });
  it("shows specifically timed publisher claims for a split edit without claiming measured stems", () => {
    const layered = momentSchema.parse({ ...audio, layers: [
      { layer: "dialogue", role: "Incoming line", interval: { startMs: 4800, endMs: 5200 } },
      { layer: "foley", role: "Latch", interval: { startMs: 5100, endMs: 5201 } },
    ] });
    const view = assembleReferenceTimeline({ ...ref, moments: [picture, graphics, layered] }, { startMs: 4800, endMs: 5201 });
    const cut = view.rows.find(r => r.lane === "picture");
    const voice = view.rows.find(r => r.lane === "dialogue");
    expect(cut!.pointMs! - voice!.startMs).toBe(400);
    expect(voice).toMatchObject({ timing: "publisher_layer_interval", endMs: 5200, pointMs: null });
    expect(view.rows.find(r => r.lane === "foley")).toMatchObject({ startMs: 5100, endMs: 5201 });
    expect(view.trackClaims).toBe("flattened_observations_only");
    expect(momentSchema.safeParse({ ...layered, layers: [{ layer: "music", role: "Cue", interval: { startMs: 4790, endMs: 5000 } }] }).success).toBe(false);
  });
  it("does not present sampled source intervals as point-accurate edits", () => {
    const coarse = momentSchema.parse({ ...picture, measurement: { ...picture.measurement, precision: undefined } });
    const interval = assembleReferenceTimeline({ ...ref, moments: [coarse] }, { startMs: 4800, endMs: 5201 });
    expect(interval.rows[0]).toMatchObject({ timing: "sampled_interval", startMs: 5167, endMs: 5200, pointMs: null });
  });
  it("keeps the pre-change frame of a selected picture moment", () => {
    const selected = { ...picture, startMs: 5200, endMs: 5300 };
    expect(sourceTimelineWindow(timelineInput.parse({ id: "r1", momentId: selected.id }), [selected], ref.durationMs)).toEqual({ startMs: 5167, endMs: 5300 });
  });
  it("bounds focused windows", () => {
    expect(timelineInput.safeParse({ id: "clip", startMs: 400, endMs: 12400 }).success).toBe(true);
    expect(timelineInput.safeParse({ id: "clip", startMs: 400, endMs: 12401 }).success).toBe(false);
    expect(timelineInput.safeParse({ id: "clip", momentId: "cut", endMs: 5000 }).success).toBe(false);
  });
});
