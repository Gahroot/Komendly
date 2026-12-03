import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { brandExtraLines, brandExtrasFor, extraFiles, hostOf, installBrandExtras } from "../src/studio/brand-extras";
import { manifestEntry } from "../src/studio/brand-photos";
import { studioBrief } from "../src/studio/brief";
import { KIT_DIR, installStudioKit } from "../src/studio/kit-install";
import { bedFilter, compositionMusicSpans, ensureMusic, parseSilences, planMusicBed, wantsMusic } from "../src/studio/music-fallback";

type Word = { text: string; start: number; end: number; dtw?: number; filler?: boolean; pauseAfter?: number };
// The kit's bin files are plain .mjs (copied into projects); load them untyped.
const LIB_PATH = join(KIT_DIR, "bin", "footage-lib.mjs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lib: any = await import(LIB_PATH);

const tok = (text: string, from: number, to: number, dtw = -1) => ({ text, offsets: { from, to }, t_dtw: dtw });
const WHISPER = { transcription: [
  { tokens: [tok("[_BEG_]", 0, 0), tok(" Um", 0, 300), tok(",", 300, 350), tok(" we", 900, 1000, 95), tok(" closed", 1000, 1400), tok(" in", 1400, 1500), tok(" 24", 1500, 1900, 180), tok(" hours", 1900, 2300), tok(".", 2300, 3100), tok("[_TT_150]", 3100, 3100)] },
  { tokens: [tok(" $", 3200, 3250), tok("5", 3250, 3400), tok(",", 3400, 3500), tok("000", 3500, 3900), tok(" worth", 3900, 4200), tok(".", 4200, 4300)] },
] };

describe("footage-lib: words from whisper", () => {
  it("joins sub-word tokens, skips specials, keeps speech end before trailing punctuation", () => {
    const w: Word[] = lib.wordsFromWhisper(WHISPER);
    expect(w.map((x) => x.text)).toEqual(["Um,", "we", "closed", "in", "24", "hours.", "$5,000", "worth."]);
    expect(w[5]).toMatchObject({ start: 1.9, end: 2.3 });
    expect(w[6]).toMatchObject({ text: "$5,000", start: 3.2, end: 3.9 });
    expect(w[4]).toMatchObject({ start: 1.5, dtw: 1.8 });
  });
  it("flags fillers and long pauses, and suggests keep spans without them", () => {
    const f = lib.flagWords(lib.wordsFromWhisper(WHISPER), { pauseSec: 0.35 });
    expect(f.fillers).toEqual([0]);
    expect(f.words[0].filler).toBe(true);
    expect(f.pauses).toEqual([{ after: 0, start: 0.3, end: 0.9, seconds: 0.6 }, { after: 5, start: 2.3, end: 3.2, seconds: 0.9 }]);
    expect(lib.suggestKeep(f.words, { pad: 0.08, pauseSec: 0.35, duration: 4.5 })).toEqual([[0.82, 2.38], [3.12, 4.28]]);
  });
  it("does not flag 'like' mid-sentence", () => {
    const words = [{ text: "I", start: 0, end: 0.1 }, { text: "like", start: 0.1, end: 0.3 }, { text: "it", start: 0.3, end: 0.4 }];
    expect(lib.flagWords(words).fillers).toEqual([]);
  });
});

describe("footage-lib: spans, remap, cut filter", () => {
  it("parses span strings and JSON, keeps order, clamps and merges touching spans", () => {
    expect(lib.parseSpans("0-1.5, 2-3")).toEqual([[0, 1.5], [2, 3]]);
    expect(lib.parseSpans([{ start: 1, end: 2 }])).toEqual([[1, 2]]);
    expect(lib.normalizeSpans([[6, 9], [0, 2], [1.5, 3], [-1, 0.01]], 8)).toEqual([[6, 8], [0, 3]]);
  });
  it("remaps kept words onto the new timeline (reordered spans too)", () => {
    const words = [{ text: "a", start: 0.2, end: 0.5 }, { text: "b", start: 1.2, end: 1.6, dtw: 1.5 }, { text: "c", start: 3.1, end: 3.4 }];
    expect(lib.remapWords(words, [[3, 3.5], [1, 2]])).toEqual([{ text: "c", start: 0.1, end: 0.4 }, { text: "b", start: 0.7, end: 1.1, dtw: 1 }]);
  });
  it("builds a cut filter whose audio overlaps by the crossfade so A/V stay the same length", () => {
    const f: string = lib.cutFilter([[0, 1], [2, 3], [4, 5]], { xfade: 0.04, duration: 6 });
    expect(f).toContain("concat=n=3:v=1:a=0[v]");
    expect(f).toContain("[0:a]atrim=start=0.000:end=1.020");
    expect(f).toContain("[0:a]atrim=start=1.980:end=3.020");
    expect(f).toContain("[0:a]atrim=start=3.980:end=5.000");
    expect(f.match(/acrossfade=d=0.040/g)?.length).toBe(2);
    expect(lib.dtwPreset("/opt/whisper/ggml-small.en-q5_1.bin")).toBe("small.en");
    expect(lib.modelCandidates(undefined, "/m").slice(0, 2)).toEqual(["/m", "/m/ggml-small.en-q5_1.bin"]);
  });
  it("cut.mjs cuts a real clip with sound and writes remapped words", () => {
    const dir = mkdtempSync(join(tmpdir(), "cut-"));
    const src = join(dir, "in.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=30:duration=6", "-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", src]);
    writeFileSync(join(dir, "w.json"), JSON.stringify({ words: [{ text: "one", start: 0.5, end: 0.9 }, { text: "two", start: 4.2, end: 4.6 }] }));
    const res = JSON.parse(execFileSync(process.execPath, [join(KIT_DIR, "bin", "cut.mjs"), src, "--keep", "4-5.5,0-1.5", "--words", join(dir, "w.json"), "--out", join(dir, "out.mp4")], { encoding: "utf8" }));
    expect(res.ok).toBe(true);
    expect(res.seconds).toBe(3);
    const durs = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=duration", "-of", "csv=p=0", join(dir, "out.mp4")], { encoding: "utf8" }).trim().split("\n").map(Number);
    for (const d of durs) expect(Math.abs(d - 3)).toBeLessThan(0.08);
    const w = JSON.parse(readFileSync(res.words, "utf8")).words;
    expect(w).toEqual([{ text: "two", start: 0.2, end: 0.6 }, { text: "one", start: 2, end: 2.4 }]);
  });
});

describe("music bed: dead air detection", () => {
  it("parses silencedetect output (an open silence runs to the end)", () => {
    const err = "[silencedetect @ 0x1] silence_start: 2.5\n[silencedetect @ 0x1] silence_end: 4.75 | silence_duration: 2.25\n[silencedetect @ 0x1] silence_start: 12.02\n";
    expect(parseSilences(err, 20)).toEqual([{ start: 2.5, end: 4.75 }, { start: 12.02, end: 20 }]);
  });
  it("reads music tracks from a composition, skipping voice and sfx", () => {
    const html = `<audio id="voice" src="assets/voice-b.wav" data-start="0" data-duration="8.7"></audio>
      <audio id="music" src="assets/music-b.wav" data-start="0" data-duration="12"></audio>
      <audio src="audio/sfx.wav" data-start="0"></audio><audio class="bed" src='kit/music/x.mp3' data-start=3></audio>`;
    expect(compositionMusicSpans(html, 20)).toEqual([{ start: 0, end: 12 }, { start: 3, end: 20 }]);
  });
  it("plans a bed from the first long silence (the prod case: silent from 12 s on)", () => {
    expect(planMusicBed({ durationSec: 25, userText: "turn this into an ad", silences: [{ start: 12, end: 25 }], musicSpans: null })).toEqual({ from: 12, reason: "dead-air" });
    expect(planMusicBed({ durationSec: 25, userText: "ad", silences: [{ start: 5, end: 6 }], musicSpans: null })).toBeNull();
    expect(planMusicBed({ durationSec: 25, userText: "ad", silences: [{ start: 23.8, end: 25 }], musicSpans: null })).toBeNull();
    expect(planMusicBed({ durationSec: 25, userText: "ad", silences: [{ start: 23.3, end: 25 }], musicSpans: null })?.reason).toBe("dead-air");
  });
  it("plans a bed when music was asked for and is missing or ends early", () => {
    const text = "add nice, fun music that's exciting and commercial free";
    expect(wantsMusic(text)).toBe(true);
    expect(planMusicBed({ durationSec: 24, userText: text, silences: [], musicSpans: [] })).toEqual({ from: 0, reason: "no-music-track" });
    expect(planMusicBed({ durationSec: 24, userText: text, silences: [], musicSpans: [{ start: 0, end: 14 }] })).toEqual({ from: 13.5, reason: "music-short" });
    expect(planMusicBed({ durationSec: 24, userText: text, silences: [], musicSpans: [{ start: 0, end: 24 }] })).toBeNull();
    expect(planMusicBed({ durationSec: 24, userText: "no music please", silences: [{ start: 0, end: 24 }], musicSpans: [] })).toBeNull();
  });
  it("ducks the bed under the voice with a sidechain and fades it in where the gap starts", () => {
    const f = bedFilter({ from: 12, durationSec: 25 });
    expect(f).toContain("adelay=12000|12000");
    expect(f).toContain("sidechaincompress");
    expect(f).toContain("afade=t=in:st=0:d=0.800");
  });
  it("fills a real render's dead air with a ducked bed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bed-"));
    const src = join(dir, "in.mp4");
    // 3 s of "voice" then 7 s of silence (the prod failure shape).
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=black:size=320x240:rate=30:duration=10", "-f", "lavfi", "-i", "sine=frequency=300:duration=3", "-filter_complex", "[1:a]apad=whole_dur=10[a]", "-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-t", "10", src]);
    const r = await ensureMusic({ video: src, workDir: dir, userText: "testimonial ad for a roofer", durationSec: 10, salt: "t" });
    expect(r?.style).toMatch(/^bed:dead-air:/);
    const err = execFileSync("ffmpeg", ["-hide_banner", "-nostats", "-i", r!.file, "-af", "silencedetect=noise=-45dB:d=1.5", "-f", "null", "-"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(parseSilences(err, 10)).toEqual([]);
  }, 60_000);
});

describe("brand extras (Komendly's Ozzy + mark)", () => {
  it("matches komendly.com by host or by name in the request, nothing else", () => {
    expect(hostOf("https://www.komendly.com/free-ads")).toBe("komendly.com");
    expect(brandExtrasFor("https://komendly.com")).toHaveLength(1);
    expect(brandExtrasFor("app.komendly.com")).toHaveLength(1);
    expect(brandExtrasFor("https://maxteriorslighting.com", "use local project /komendly ozzy branding")).toHaveLength(1);
    expect(brandExtrasFor("https://maxteriorslighting.com", "a roofing ad")).toHaveLength(0);
    expect(brandExtrasFor("https://notkomendly.com")).toHaveLength(0);
  });
  it("installs the Ozzy PNGs and mark into ./brand/extras and lists them in the brief", async () => {
    const files = extraFiles(brandExtrasFor("komendly.com")[0]!);
    expect(files).toContain("ozzy-classic-happy.png");
    expect(files).toContain("komendly-mark.svg");
    expect(files.some((f) => f.endsWith(".gif") || f.startsWith("icon-"))).toBe(false);
    const p = mkdtempSync(join(tmpdir(), "bx-"));
    expect(await installBrandExtras(p, "https://komendly.com")).toEqual(files);
    expect(existsSync(join(p, "brand", "extras", "ozzy-classic-happy.png"))).toBe(true);
    expect(brandExtraLines("https://komendly.com").join("\n")).toContain("ozzy-joyful-happy.png");
    const brief = studioBrief({ brand: { name: "Komendly", url: "https://komendly.com", colors: [], fonts: [], logoFile: null }, uploads: [], paid: true, userText: "ad" });
    expect(brief).toContain("./brand/extras");
    expect(brief).toContain("kit/bin/transcribe.mjs");
    expect(brief).toContain("kit/bin/cut.mjs");
    expect(studioBrief({ brand: { name: "Acme", url: "https://acme.com", colors: [], fonts: [], logoFile: null }, uploads: [], paid: true, userText: "ad" })).not.toContain("./brand/extras");
  });
  it("installStudioKit ships the footage tools and the brand's extras", async () => {
    const p = mkdtempSync(join(tmpdir(), "kx-"));
    await installStudioKit(p, { colors: [], fonts: [], url: "https://komendly.com" });
    for (const f of ["transcribe.mjs", "cut.mjs", "footage-lib.mjs"]) expect(existsSync(join(p, "kit", "bin", f))).toBe(true);
    expect(existsSync(join(p, "brand", "extras", "komendly-mark.svg"))).toBe(true);
    expect(readFileSync(join(p, "kit", "patterns.md"), "utf8")).toContain("transcribe.mjs");
  }, 60_000);
});

describe("photo manifest", () => {
  it("gives aspect, focal object-position, max display size, and centres on a face when known", () => {
    const m = manifestEntry({ file: "photo-1.jpg", kind: "photo", width: 1200, height: 800, hasFace: false, faceBox: null, focal: { x: 0.31, y: 0.62 } });
    expect(m).toMatchObject({ aspect: 1.5, objectPosition: "31% 62%", maxDisplay: { width: 2400, height: 1600 } });
    const f = manifestEntry({ file: "p.jpg", kind: "photo", width: 800, height: 1000, hasFace: true, faceBox: { x: 0.4, y: 0.1, width: 0.2, height: 0.2 }, focal: { x: 0.5, y: 0.8 } });
    expect(f.objectPosition).toBe("50% 20%");
  });
});
