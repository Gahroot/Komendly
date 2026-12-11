import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { audioAllowed, momentSchema, publisherGrant, waveformAllowed } from "../../src/lib/reference-library/contracts";
import { framesInRange, inspectClip, MAX_OVERVIEW_FRAMES, withClip } from "../src/reference-library/media";
import { measureMix, scanWindows } from "../src/reference-library/signals";

let dir: string;
let lateEdit: Buffer, mix: Buffer, generic: Buffer;
const signal = () => AbortSignal.timeout(35_000);
const fixture = (name: string, args: string[]) => {
  const file = join(dir, `${name}.mov`);
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", ...args, "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", file]);
  return readFileSync(file);
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kmd-reference-signals-"));
  lateEdit = fixture("late", [
    "-f", "lavfi", "-i", "color=c=0x252525:s=320x240:r=12:d=82,drawgrid=w=32:h=24:t=1:c=gray,drawbox=x=96:y=72:w=120:h=70:c=yellow:t=fill:enable='gte(t,75.2)'",
    "-itsoffset", "74", "-f", "lavfi", "-i", "aevalsrc=0.3*sin(2*PI*440*t)*'if(between(t,0.6,1.1),0,1)':d=3:s=48000",
    "-map", "0:v:0", "-map", "1:a:0", "-c:a", "pcm_s16le",
  ]);
  mix = fixture("mix", [
    "-f", "lavfi", "-i", "color=c=black:s=320x240:r=24:d=5,drawbox=c=blue:x=0:y=0:w=iw:h=ih:t=fill:enable='gte(t,2.1)'",
    "-f", "lavfi", "-i", "aevalsrc=0.3*sin(2*PI*440*t)*'if(lt(t,1.2),1,if(lt(t,2.1),0,if(lt(t,3.5),1,0.15)))':d=5:s=48000",
    "-map", "0:v:0", "-map", "1:a:0", "-c:a", "pcm_s16le",
  ]);
  generic = fixture("generic", [
    "-f", "lavfi", "-i", "color=c=0x303040:s=320x240:r=24:d=4,drawgrid=w=32:h=24:t=1:c=0x454550",
    "-f", "lavfi", "-i", "color=c=0x904030:s=80x60:r=24:d=4",
    "-filter_complex", "[0][1]overlay=x='20+t*30':y=80,drawbox=c=white:x=0:y=0:w=iw:h=ih:t=fill:enable='between(t,1,1.04)'",
    "-an",
  ]);
}, 30_000);
afterAll(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

it("finds a localized change well beyond the old 25s prefix, with evidence on both sides and ordered overview anchors", async () => {
  expect(scanWindows(82_000)).toEqual([0, 14_400, 28_800, 43_200, 57_600, 72_000].map((startMs) => ({ startMs, endMs: startMs + 10_000 })));
  const result = await inspectClip(lateEdit, [], signal(), { waveform: true });
  if (result.reason !== "timed_technique") throw new Error(result.reason);
  expect(result.info.audioState).toBe("track_present");
  expect(result.coverage.audioBins).toBe(30);
  expect(result.moments.find((m) => m.measurement?.kind === "near_silent_gap")).toMatchObject({ startMs: 74_600, endMs: 75_100 });
  expect(result.coverage.pictureSamples).toBeGreaterThan(680);
  expect(result.coverage.pictureSamples).toBeLessThanOrEqual(804);
  const shot = result.moments.find((m) => m.measurement?.kind === "picture_change");
  expect(shot).toMatchObject({ evidence: "measured", measurement: { onset: "localized" } });
  expect(shot!.startMs).toBeGreaterThan(75_000);
  expect(shot!.startMs).toBeLessThan(75_400);
  const stamps = result.frames.map((f) => f.timestampMs);
  expect(stamps.length).toBeLessThanOrEqual(MAX_OVERVIEW_FRAMES);
  expect(stamps).toEqual([...new Set(stamps)].sort((a, b) => a - b));
  expect(stamps.some((t) => t < shot!.startMs && t >= shot!.startMs - 150)).toBe(true);
  expect(stamps.some((t) => t > shot!.startMs && t < shot!.endMs)).toBe(true);
  expect(stamps.at(-1)).toBeGreaterThan(81_500);
  const range = await withClip(lateEdit, (file) => framesInRange(file, 75_076, 75_406, 66, 82_000, signal()));
  expect(range.map((f) => f.timestampMs)).toEqual([75_083, 75_167, 75_250, 75_333, 75_417]);
  const unsampled = await withClip(lateEdit, (file) => framesInRange(file, 69_719, 69_719, 250, 82_000, signal()));
  expect(unsampled.map((f) => f.timestampMs)).toEqual([69_750]);
}, 40_000);

it("rejects smooth generic motion with a one-frame flash even with an unsupported publisher note", async () => {
  const note = momentSchema.parse({ id: "weak", evidence: "publisher_observation", category: "picture", technique: "Amazing camera move", startMs: 400, endMs: 700, observation: "This footage looks polished." });
  expect(await inspectClip(generic, [note], signal())).toEqual({ reason: "no_specific_timed_technique" });
});

it("indexes measured mix contrast and a near-silent gap only when waveform processing is enabled", async () => {
  const disabled = await inspectClip(mix, [], signal());
  const enabled = await inspectClip(mix, [], signal(), { waveform: true });
  if (disabled.reason !== "timed_technique" || enabled.reason !== "timed_technique") throw new Error(`${disabled.reason},${enabled.reason}`);
  expect(disabled.info.audioState).toBe("track_present");
  expect(disabled.coverage.audioBins).toBe(0);
  expect(disabled.moments.some((m) => m.category === "sound_design")).toBe(false);
  expect(enabled.coverage.audioBins).toBe(50);
  const moments = enabled.moments.map((m) => momentSchema.parse(m)).filter((m) => m.category === "sound_design");
  expect(moments).toHaveLength(2);
  const gap = moments.find((m) => m.measurement?.kind === "near_silent_gap");
  expect(gap).toMatchObject({ startMs: 1200, endMs: 2100, evidence: "measured", layers: [], pictureSync: expect.stringContaining("time proximity only"), measurement: { beforeDbfs: -13, afterDbfs: -13, atMostDbfs: -55 } });
  expect(moments.find((m) => m.measurement?.kind === "mix_level_shift")).toMatchObject({ startMs: 3500, evidence: "measured", layers: [], measurement: { beforeDbfs: -13, afterDbfs: -30 } });
  expect(moments.every((m) => !m.listenerEffect)).toBe(true);
}, 35_000);

it("does not interpret silence-only tracks, constant mixes, or missing timestamps as quiet gaps", () => {
  expect(measureMix(Array.from({ length: 20 }, (_, i) => ({ timestampMs: i * 100, dbfs: -120 })), 2000)).toEqual([]);
  expect(measureMix(Array.from({ length: 20 }, (_, i) => ({ timestampMs: i * 100, dbfs: -18 })), 2000)).toEqual([]);
  expect(measureMix(Array.from({ length: 9 }, (_, i) => ({ timestampMs: i * 100 + (i > 4 ? 400 : 0), dbfs: i < 3 || i >= 6 ? -18 : -120 })), 2000)).toEqual([]);
});

it("keeps waveform processing opt-in, separate from excerpt rights, and gated by indexing permission", () => {
  const operations = { discover: true, fetchMedia: true, extractFrames: true, storeFrames: true, displayFrames: true, indexSoundNotes: true };
  const grant = (overrides: object) => publisherGrant.parse({ id: "test", feedUrl: "https://example.com/feed", mediaOrigins: [], classes: ["organic_edit"], credit: "Synthetic", basis: "Self-authored", expiresAt: "2050-01-01T00:00:00Z", operations: { ...operations, ...overrides } });
  const excerpts = grant({ extractAudio: true, storeAudio: true, displayAudio: true });
  expect(audioAllowed(excerpts)).toBe(true);
  expect(waveformAllowed(excerpts)).toBe(false);
  const processing = grant({ processAudioWaveform: true });
  expect(audioAllowed(processing)).toBe(false);
  expect(waveformAllowed(processing)).toBe(true);
  expect(waveformAllowed(grant({ processAudioWaveform: true, indexSoundNotes: false }))).toBe(false);
  expect(waveformAllowed(grant({ processAudioWaveform: true, fetchMedia: false }))).toBe(false);
});
