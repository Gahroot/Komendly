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

import { autoSound, thinCues, withSfxTrack } from "../src/studio/sound-qa";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";

describe("automatic sound pass", () => {
  it("thins a cue list like a pro edit: one sound per punch-in series, heavy kinds win, ~9 per 10 s", () => {
    const c = [{ t: 0.72, sfx: "impact" }, { t: 1.15, sfx: "whoosh-short" }, { t: 1.49, sfx: "whoosh-short" }, { t: 1.83, sfx: "whoosh-short" }, { t: 2.46, sfx: "whoosh" }, { t: 2.5, sfx: "impact" }, { t: 12.9, sfx: "sub-drop" }];
    expect(thinCues(c, 15).map((x) => `${x.t}:${x.sfx}`)).toEqual(["0.72:impact", "2.5:impact", "12.9:sub-drop"]);
    const many = Array.from({ length: 40 }, (_, i) => ({ t: i * 0.3, sfx: "whoosh" }));
    expect(thinCues(many, 10).length).toBe(9);
  });
  it("adds the effects track after the music, else inside the root", () => {
    const a = withSfxTrack('<div id="root" data-composition-id="main" data-duration="15">\n  <audio id="music" src="m.mp3" data-start="0"></audio>\n</div>', "audio/sfx.wav", 15);
    expect(a).toMatch(/id="music"[^]*<\/audio>\n  <audio id="sfx" src="audio\/sfx.wav"/);
    const b = withSfxTrack('<div id="root" data-composition-id="main" data-duration="9"></div>', "audio/sfx.wav", 9);
    expect(b).toContain('data-composition-id="main" data-duration="9">\n  <audio id="sfx"');
  });
  it("scores the planned cues with the recorded library and wires the track; leaves an agent's own sound alone", async () => {
    const d = await mkdtemp(join(tmpdir(), "autosfx-"));
    const comp = join(d, "promo");
    await mkdir(join(d, "kit", "bin"), { recursive: true });
    await mkdir(comp, { recursive: true });
    const { copyFile, symlink } = await import("node:fs/promises");
    await copyFile(join(__dirname, "../src/modules/ezmotion/vendor/bin/score-synth.mjs"), join(d, "kit", "bin", "score-synth.mjs"));
    await symlink(join(__dirname, "../src/modules/ezmotion/vendor/sfx"), join(d, "kit", "sfx"));
    await writeFile(join(comp, "index.html"), '<div id="root" data-composition-id="main" data-start="0" data-duration="8">\n  <audio id="music" src="assets/music.mp3" data-start="0" data-duration="8"></audio>\n</div>');
    const run = (args: string[], cwd: string) => new Promise<{ code: number; stderr: string }>((res) => execFile(process.execPath, args, { cwd }, (e, _o, err) => res({ code: e ? 1 : 0, stderr: String(err) })));
    const r = await autoSound(comp, d, [{ t: 0.5, sfx: "impact" }, { t: 2, sfx: "whoosh" }, { t: 4, sfx: "whoosh" }, { t: 6.5, sfx: "sub-drop" }], run);
    expect(r).toEqual({ added: true, cues: 4 });
    const html = await readFile(join(comp, "index.html"), "utf8");
    expect(html).toContain('<audio id="sfx" src="audio/sfx.wav"');
    const map = JSON.parse(await readFile(join(comp, "audio", "tempo-map.json"), "utf8")) as { hits: { file?: string }[] };
    expect(map.hits.length).toBe(4);
    expect(map.hits.every((h) => h.file)).toBe(true);
    expect((await autoSound(comp, d, [{ t: 1, sfx: "impact" }, { t: 2, sfx: "impact" }, { t: 3, sfx: "impact" }], run)).reason).toBe("has its own sound design");
  });
});
