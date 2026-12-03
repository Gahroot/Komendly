import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const run = promisify(execFile);
const SYNTH = join(__dirname, "../src/modules/ezmotion/vendor/bin/score-synth.mjs");

/** 48 kHz mono 16-bit WAV of decaying noise (a stand-in for a recorded effect). */
function wav(seconds: number, seed: number): Buffer {
  const n = Math.round(seconds * 48000), data = Buffer.alloc(n * 2);
  let x = seed;
  for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; data.writeInt16LE(Math.round(((x / 0x7fffffff) * 2 - 1) * 20000 * Math.exp(-i / (n / 4))), i * 2); }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8); h.write("fmt ", 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(48000, 24); h.writeUInt32LE(96000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

async function library(dir: string) {
  const items: Array<Record<string, unknown>> = [];
  const add = async (family: string, k: number, seconds: number, extra: Record<string, unknown> = {}) => {
    await mkdir(join(dir, family), { recursive: true });
    for (let i = 1; i <= k; i++) { const file = `${family}/${family}-0${i}.wav`; await writeFile(join(dir, file), wav(seconds, i * 7 + family.length)); items.push({ file, family, seconds, ...extra }); }
  };
  await add("whoosh", 3, 0.6); await add("impact", 2, 0.5); await add("riser", 1, 2, { peakAt: 1.5 }); await add("click", 2, 0.1); await add("foley-fire", 1, 1);
  await writeFile(join(dir, "manifest.json"), JSON.stringify({ version: 1, items }));
}

describe("score-synth recorded samples", () => {
  it("plays recorded files per cue family, varies them, places a riser's peak on the cue, drops tonal and unsampled blips", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sfxlib-"));
    const lib = join(dir, "sfx");
    await library(lib);
    const out = join(dir, "audio");
    await writeFile(join(dir, "score.json"), JSON.stringify({ bpm: 100, duration: 8, seed: 5, music: false, hits: [
      { t: 0.5, sfx: "whoosh" }, { t: 1.5, sfx: "whoosh" }, { t: 2.5, sfx: "whoosh" }, { t: 3, sfx: "impact" }, { t: 5, sfx: "riser" },
      { t: 5.5, sfx: "click" }, { t: 6, sfx: "foley-fire" }, { t: 6.5, sfx: "chime" }, { t: 7, sfx: "typing" },
    ] }));
    const r = await run(process.execPath, [SYNTH, join(dir, "score.json"), out], { env: { ...process.env, SCORE_SFX_DIR: lib } });
    expect(r.stderr).toContain("chime@6.50");
    expect(r.stderr).toContain("typing@7.00");
    const map = JSON.parse(await readFile(join(out, "tempo-map.json"), "utf8")) as { hits: Array<{ t: number; sfx: string; file?: string }> };
    const files = map.hits.map((h) => h.file);
    expect(map.hits.map((h) => h.sfx)).toEqual(["whoosh", "whoosh", "whoosh", "impact", "riser", "click", "foley-fire"]);
    expect(files.every(Boolean)).toBe(true);
    expect(files[0]).not.toBe(files[1]);
    expect(files[1]).not.toBe(files[2]);
  });
  it("without a library, recorded-only families and blips are left out and air/weight sounds are synthesized", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sfxnone-"));
    await writeFile(join(dir, "score.json"), JSON.stringify({ bpm: 100, duration: 6, seed: 5, music: false, hits: [{ t: 1, sfx: "whoosh" }, { t: 2, sfx: "foley-fire" }, { t: 3, sfx: "click" }, { t: 4, sfx: "impact" }] }));
    const r = await run(process.execPath, [SYNTH, join(dir, "score.json"), join(dir, "audio")], { env: { ...process.env, SCORE_SFX_DIR: join(dir, "nothing") } });
    const map = JSON.parse(await readFile(join(dir, "audio", "tempo-map.json"), "utf8")) as { hits: Array<{ sfx: string; file?: string }> };
    expect(map.hits.map((h) => h.sfx)).toEqual(["whoosh", "impact"]);
    expect(map.hits.some((h) => h.file)).toBe(false);
    expect(r.stderr).toContain("foley-fire@2.00");
  });
});
