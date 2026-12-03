import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bigEvents, compositionCues, cueTimesFrom, soundFinding } from "../src/studio/sound-qa";

describe("sound QA", () => {
  it("reads cue times from cues/score/tempo-map shapes", () => {
    expect(cueTimesFrom('{"version":1,"cues":[{"t":1.2,"sfx":"whoosh"},{"t":3}]}')).toEqual([1.2, 3]);
    expect(cueTimesFrom('{"hits":[{"t":0.5,"sfx":"impact"}]}')).toEqual([0.5]);
    expect(cueTimesFrom('[{"t":2}]')).toEqual([2]);
    expect(cueTimesFrom("nope")).toEqual([]);
  });
  it("big events = scene boundaries + big frame changes, de-duplicated, not the last half second", () => {
    const qa = { duration: 10, boundaries: [2, 5.1], motion: { step: 0.25, changes: [0.01, 0.3, 0.02, 0.02, 0.02, 0.02, 0.02, 0.25, 0.4, 0.01], median: 0.02, movingShare: 1, still: [] } };
    expect(bigEvents(qa)).toEqual([0.5, 2, 2.25 + 0, 5.1].filter((t, i, a) => i === 0 || t - a[i - 1]! > 0.3));
  });
  it("flags a video with no sound design, and one where most moments are bare; passes good coverage", () => {
    const ev = [1, 2.5, 4, 6, 8];
    expect(soundFinding(ev, [], false)?.what).toContain("no sound design");
    expect(soundFinding(ev, [1.05], true)?.times).toEqual([2.5, 4, 6, 8]);
    expect(soundFinding(ev, [1, 2.4, 4.1, 7], true)).toBeNull();
    expect(soundFinding([1, 2], [], false)).toBeNull();
  });
  it("finds the cues and the effects track of a composition", async () => {
    const d = await mkdtemp(join(tmpdir(), "sqa-"));
    await mkdir(join(d, "audio"));
    await writeFile(join(d, "audio", "cues.json"), '{"version":1,"cues":[{"t":1,"sfx":"whoosh"},{"t":2.5,"sfx":"impact"}]}');
    await writeFile(join(d, "index.html"), '<audio src="assets/music.mp3"></audio><audio src="audio/sfx.wav" data-start="0"></audio>');
    expect(await compositionCues(d)).toEqual({ cues: [1, 2.5], hasSfxTrack: true });
  });
});

describe("sound QA with the composition's own cue list", () => {
  it("hands the planned cues to the agent when they are not wired yet", () => {
    const f = soundFinding([1, 2, 3, 4], [], false, [{ t: 1, sfx: "whoosh" }, { t: 3, sfx: "impact", name: "hero" }]);
    expect(f?.fix).toContain('"sfx":"impact"');
    expect(f?.fix).toContain("audio/cues.json");
  });
});
