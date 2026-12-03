import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The bundled recorded sound-effects library (vendor/sfx, installed as kit/sfx) that score-synth.mjs plays per cue family.
const VENDOR = join(__dirname, "../src/modules/ezmotion/vendor");
const SFX = join(VENDOR, "sfx");
const SYNTH = readFileSync(join(VENDOR, "bin/score-synth.mjs"), "utf8");

type Item = { file: string; family: string; seconds: number; peakAt?: number; source: string; sourceUrl: string | null; licence: string; derivedFrom?: unknown[]; classifier?: string; flatness?: number };
const manifest = JSON.parse(readFileSync(join(SFX, "manifest.json"), "utf8")) as { version: number; sources: unknown[]; items: Item[] };

/** Family names score-synth looks up: every name in the arrays of its FAMILIES map. */
function synthFamilies(): Set<string> {
  const block = SYNTH.match(/const FAMILIES = \{([\s\S]*?)\};/)?.[1] ?? "";
  return new Set([...block.matchAll(/\[([^\]]*)\]/g)].flatMap((m) => [...(m[1] ?? "").matchAll(/"([^"]+)"/g)].map((x) => x[1] ?? "")));
}
const recordedOnly = new Set([...(SYNTH.match(/const RECORDED_ONLY = new Set\(\[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? ""));

function wavFormat(path: string) {
  const b = readFileSync(path);
  expect(b.toString("ascii", 0, 4)).toBe("RIFF");
  expect(b.toString("ascii", 8, 12)).toBe("WAVE");
  for (let o = 12; o + 8 <= b.length; ) {
    const id = b.toString("ascii", o, o + 4), size = b.readUInt32LE(o + 4);
    if (id === "fmt ") return { format: b.readUInt16LE(o + 8), channels: b.readUInt16LE(o + 10), rate: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) };
    o += 8 + size + (size % 2);
  }
  throw new Error(`no fmt chunk: ${path}`);
}

describe("recorded sound-effects library (vendor/sfx)", () => {
  it("has a versioned manifest with sources and items", () => {
    expect(manifest.version).toBe(1);
    expect(manifest.sources.length).toBeGreaterThan(0);
    expect(manifest.items.length).toBeGreaterThan(20);
  });

  it("every file exists and is a 48 kHz mono 16-bit PCM WAV", () => {
    for (const it of manifest.items) {
      const path = join(SFX, it.file);
      expect(existsSync(path), it.file).toBe(true);
      expect(it.file.startsWith(`${it.family}/${it.family}-`), it.file).toBe(true);
      expect(wavFormat(path), it.file).toEqual({ format: 1, channels: 1, rate: 48000, bits: 16 });
    }
  });

  it("uses only family names score-synth knows, and covers its recorded-only families", () => {
    const known = synthFamilies();
    expect(known.size).toBeGreaterThan(20);
    const count = new Map<string, number>();
    for (const it of manifest.items) {
      expect(known.has(it.family), it.family).toBe(true);
      count.set(it.family, (count.get(it.family) ?? 0) + 1);
    }
    expect(recordedOnly.size).toBeGreaterThan(5);
    for (const fam of recordedOnly) if (count.has(fam)) expect(count.get(fam), fam).toBeGreaterThanOrEqual(1);
    for (const fam of ["whoosh", "impact", "riser"]) expect(count.get(fam) ?? 0, fam).toBeGreaterThanOrEqual(2);
  });

  it("risers and swells say where their peak is", () => {
    for (const it of manifest.items.filter((x) => x.family === "riser" || x.family === "swell")) {
      expect(typeof it.peakAt, it.file).toBe("number");
      expect(it.peakAt!).toBeGreaterThan(0);
      expect(it.peakAt!).toBeLessThanOrEqual(it.seconds);
    }
  });

  it("is licence-clean: CC0 from BigSoundBank/Kenney or derived from those", () => {
    for (const it of manifest.items) {
      expect(it.licence, it.file).toBe("CC0-1.0");
      expect(["bigsoundbank", "kenney", "derived"], it.file).toContain(it.source);
      if (it.source === "derived") expect(it.derivedFrom?.length, it.file).toBeGreaterThan(0);
      else expect(it.sourceUrl ?? "", it.file).toMatch(/^https:\/\/(bigsoundbank\.com|kenney\.nl)\//);
    }
  });

  it("totals at most 25 MB", () => {
    const bytes = manifest.items.reduce((n, it) => n + statSync(join(SFX, it.file)).size, 0);
    expect(bytes).toBeLessThanOrEqual(25 * 1024 * 1024);
  });
});
