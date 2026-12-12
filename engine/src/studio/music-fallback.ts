// Ozzy Studio safety net: a finished video with no sound gets an original music bed + sound effects picked for the
// business and mood (a licensed library track when one fits the words, else score-synth), unless the user asked for silence. The agent is told to
// score every video itself; this only catches the times it doesn't.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { VENDOR_DIR } from "../modules/ezmotion/fonts";
import { ffmpegPath, ffprobePath, muxAudio, run, synthScore } from "../modules/ezmotion/runtime";

export const MUSIC_DIR = join(VENDOR_DIR, "music");

export type LibraryTrack = { id: string; title: string; artist: string; file: string; seconds: number; bpm: number; moods: string[]; energy: number; goodFor: string[]; hits: number[]; licence: string; credit: string | null };

const WORD_TAGS: Array<[RegExp, string[]]> = [
  [/\b(lo-?fi|cozy|cosy|chill|calm|relax)/i, ["chill", "lofi"]],
  [/\b(cafe|café|coffee|bakery|pastr|tea|brunch|book|candle|florist)/i, ["cafe", "warm"]],
  [/\b(restaurant|pizza|taco|burger|food|kitchen|menu)/i, ["food"]],
  [/\b(gym|fitness|workout|sport|crossfit|yoga)/i, ["fitness"]],
  [/\b(saas|app|software|startup|dashboard|tech|ai\b|platform|api)/i, ["saas", "tech"]],
  [/\b(real estate|listing|home for sale|property|realtor)/i, ["real estate", "premium"]],
  [/\b(luxury|premium|jewel|elegant)/i, ["premium", "cinematic"]],
  [/\b(sale|black friday|cyber|% ?off|discount|deal|drop)/i, ["sale", "punchy"]],
  [/\b(launch|announce|new product|release)/i, ["launch", "upbeat"]],
  [/\b(travel|trip|hotel|vacation|tour)/i, ["travel", "vlog"]],
  [/\b(plumb|roof|hvac|electric|clean|repair|landscap|local)/i, ["local service"]],
  [/\b(spa|salon|beauty|skincare|serum|wellness)/i, ["beauty", "wellness"]],
  [/\b(wedding|emotional|story|cinematic|reveal)/i, ["cinematic", "emotional"]],
  [/\b(hype|bold|urgent|energetic|punchy)/i, ["punchy"]],
  [/\b(vlog|upbeat|happy|fun|neistat)/i, ["upbeat", "vlog"]],
  [/\b(playful|kids|toy|cute)/i, ["playful", "kids"]],
];

/** Pure: a library track for the words (tags matched), varied by salt among the near-best; null when nothing fits. */
export function pickLibraryTrack(tracks: LibraryTrack[], text: string, durationSec: number, salt: string): LibraryTrack | null {
  const want = WORD_TAGS.filter(([re]) => re.test(text)).flatMap(([, t]) => t);
  if (!want.length) return null;
  const scored = tracks
    .filter((t) => t.seconds >= durationSec)
    .map((t) => ({ t, s: want.filter((w) => t.moods.includes(w) || t.goodFor.includes(w)).length }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || (a.t.id < b.t.id ? -1 : 1));
  const best = scored[0]?.s ?? 0;
  const pool = scored.filter((x) => x.s >= best - (best > 1 ? 1 : 0)).slice(0, 6);
  return pool.length ? (pool[hash(`${salt}:${text}`) % pool.length]?.t ?? null) : null;
}

async function loadLibrary(dir: string): Promise<LibraryTrack[]> {
  try {
    return (JSON.parse(await readFile(join(dir, "tracks.json"), "utf8")) as { tracks: LibraryTrack[] }).tracks;
  } catch {
    return [];
  }
}

export type MusicStyle = "pulse" | "cinematic" | "minimal" | "lofi";

/** The user asked for a silent video. */
export function wantsSilence(text: string): boolean {
  return /\b(no|without|skip|mute[ds]?|silent|zero)\s+(background\s+)?(music|sound|audio)\b|\bsilent( video| ad)?\b|\bno soundtrack\b|\b(?:voice(?:over)?|speech|dialogue|sfx|effects|original audio) only\b|\b(?:keep|preserve|leave) (?:the )?(?:original |existing )?(?:audio|mix|soundtrack)\b/i.test(text);
}

const MOODS: Array<{ style: MusicStyle; bpm: [number, number]; re: RegExp }> = [
  { style: "lofi", bpm: [76, 90], re: /\b(lo-?fi|cafe|café|coffee|bakery|pastr|tea|cozy|cosy|chill|book|candle|pizza|brunch|florist|vintage|jazz)/i },
  { style: "cinematic", bpm: [68, 96], re: /\b(cinematic|luxury|premium|real estate|listing|home for sale|wedding|jewel|spa|before\/after|before and after|reveal|logo reveal|emotional|editorial|law|lawyer|injury|medical|dental|clinic)/i },
  { style: "minimal", bpm: [98, 112], re: /\b(saas|app|software|startup|feature|dashboard|tech|ai\b|invoice|api|platform|minimal|clean|skincare|serum|beauty)/i },
  { style: "pulse", bpm: [116, 140], re: /\b(sale|black friday|cyber|% ?off|discount|deal|drop|launch|gym|fitness|sneaker|streetwear|hype|bold|urgent|countdown|plumb|roof|hvac|electric|taco|burger|truck|energy|sport)/i },
];

const PROGRESSIONS = [["Am", "F", "C", "G"], ["Em", "C", "G", "D"], ["Dm", "Bb", "F", "C"], ["C", "G", "Am", "F"], ["F", "C", "Dm", "Bb"], ["Gm", "Eb", "Bb", "F"], ["D", "A", "Bm", "G"]];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Pure: a score fitted to the request (style + tempo from the words, chords/seed varied per session). */
export function pickScore(text: string, durationSec: number, salt: string): Record<string, unknown> {
  const mood = MOODS.find((m) => m.re.test(text)) ?? MOODS[3]!;
  const h = hash(`${salt}:${text}`);
  const bpm = mood.bpm[0] + (h % (mood.bpm[1] - mood.bpm[0] + 1));
  const duration = Math.max(3, Math.round(durationSec * 100) / 100);
  const beat = 60 / bpm;
  const bar = beat * 4;
  const hits: Array<Record<string, unknown>> = [{ t: 0, sfx: "impact", gain: 0.5 }];
  for (let t = bar * 2; t < duration - 1; t += bar * 2) hits.push({ t: Math.round(t * 100) / 100, sfx: mood.style === "pulse" ? "whoosh-short" : "whoosh", gain: 0.5 });
  const end = Math.max(0, duration - Math.min(3, duration / 4));
  hits.push({ t: Math.round(Math.max(0, end - bar) * 100) / 100, sfx: "riser", gain: 0.7 }, { t: Math.round(end * 100) / 100, sfx: "impact", gain: 0.8 });
  return {
    bpm,
    duration,
    seed: h % 1000,
    chords: PROGRESSIONS[h % PROGRESSIONS.length],
    style: mood.style,
    sections: [{ name: "intro", from: 0, energy: mood.style === "pulse" ? 0.6 : 0.4 }, { name: "lift", from: Math.round(duration * 0.45 * 100) / 100, energy: mood.style === "pulse" ? 0.9 : 0.7 }, { name: "end", from: Math.round(end * 100) / 100, energy: 0.8 }],
    hits,
    room: "room",
    duck: 0.6,
    ending: "resolve",
  };
}

async function hasAudioStream(file: string, signal?: AbortSignal): Promise<boolean | null> {
  const fp = await ffprobePath();
  if (!fp) return null;
  const r = await run(fp, ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", file], { signal });
  return r.code === 0 ? r.stdout.trim().length > 0 : null;
}

/** The user asked for music (or a song, beat, soundtrack) in so many words. */
export function wantsMusic(text: string): boolean {
  return !wantsSilence(text) && /\b(music|soundtrack|song|beat|tune|score|jingle|backing track)\b/i.test(text);
}

export type Span = { start: number; end: number };

/** Pure: silent stretches from ffmpeg silencedetect output (an unclosed one runs to `durationSec`). */
export function parseSilences(stderr: string, durationSec: number): Span[] {
  const out: Span[] = [];
  let open: number | null = null;
  for (const m of stderr.matchAll(/silence_(start|end):\s*(-?[\d.]+)/g)) {
    const t = Number(m[2]);
    if (m[1] === "start") open = Math.max(0, t);
    else if (open !== null) { out.push({ start: open, end: Math.min(durationSec, t) }); open = null; }
  }
  if (open !== null && durationSec > open) out.push({ start: open, end: durationSec });
  return out;
}

const attr = (tag: string, name: string): string | null => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((v) => v !== undefined) ?? null;

/**
 * Pure: the music tracks a HyperFrames composition plays (<audio> clips; voice-over clips are skipped), as time spans.
 * A clip with no data-duration counts as running to the end.
 */
export function compositionMusicSpans(html: string, durationSec: number): Span[] {
  const out: Span[] = [];
  for (const m of html.matchAll(/<audio\b[^>]*>/gi)) {
    const tag = m[0];
    const name = `${attr(tag, "id") ?? ""} ${attr(tag, "class") ?? ""} ${attr(tag, "src") ?? ""} ${attr(tag, "data-role") ?? ""}`;
    if (!attr(tag, "src") || (/\b(voice|vo|narrat\w*|speech|dialog\w*|dub|tts)\b|voice[-_]|[-_/]vo[-_.]/i.test(name) && !/music|bed|score|song/i.test(name))) continue;
    if (/\b(sfx|whoosh|impact|riser|pop|click|hit|stinger)\b|sfx/i.test(name) && !/music|bed|score|song/i.test(name)) continue;
    const start = Number(attr(tag, "data-start") ?? 0) || 0;
    const dur = Number(attr(tag, "data-duration"));
    out.push({ start, end: Number.isFinite(dur) && dur > 0 ? start + dur : durationSec });
  }
  return out;
}

/** Long dead air: any silence of at least 2 s, or 1.5 s running into the end. */
export const DEAD_AIR_SEC = 2;
const TAIL_DEAD_AIR_SEC = 1.5;

/**
 * Pure: where a ducked music bed must start so the video never has dead air, or null when no bed is needed.
 * - the mix is silent for a long stretch (any request except "no music") -> from that stretch;
 * - the user asked for music and the composition has no music track -> from 0;
 * - its music stops more than a second before the end -> from just before it stops.
 * `musicSpans` null = composition unknown (only the silence rule applies).
 */
export function planMusicBed(o: { durationSec: number; userText: string; silences: Span[]; musicSpans: Span[] | null }): { from: number; reason: "dead-air" | "no-music-track" | "music-short" } | null {
  const d = o.durationSec;
  if (!(d > 0) || wantsSilence(o.userText)) return null;
  const cands: Array<{ from: number; reason: "dead-air" | "no-music-track" | "music-short" }> = [];
  const dead = o.silences.find((s) => s.end - s.start >= DEAD_AIR_SEC || (s.end >= d - 0.1 && s.end - s.start >= TAIL_DEAD_AIR_SEC));
  if (dead) cands.push({ from: dead.start, reason: "dead-air" });
  if (o.musicSpans && wantsMusic(o.userText)) {
    if (!o.musicSpans.length) cands.push({ from: 0, reason: "no-music-track" });
    else {
      const end = Math.max(...o.musicSpans.map((m) => m.end));
      if (end < d - 1) cands.push({ from: Math.max(0, end - 0.5), reason: "music-short" });
    }
  }
  if (!cands.length) return null;
  const best = cands.reduce((a, b) => (b.from < a.from ? b : a));
  return { from: Math.round(Math.max(0, best.from < 0.5 ? 0 : best.from) * 100) / 100, reason: best.reason };
}

/**
 * Pure: ffmpeg filter that lays input 1 (music, looped) from `from` to the end under input 0's sound, faded in/out and
 * ducked under the voice with a sidechain compressor keyed by the original audio. Output label [a].
 */
export function bedFilter(o: { from: number; durationSec: number; gain?: number }): string {
  const d = o.durationSec;
  const len = Math.max(0.5, d - o.from);
  const fin = o.from > 0 ? Math.min(0.8, len / 4) : 0.05;
  const fout = Math.min(1.5, len / 4);
  const ms = Math.round(o.from * 1000);
  const f = (n: number) => n.toFixed(3);
  return [
    `[1:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:${f(len)},asetpts=PTS-STARTPTS,volume=${(o.gain ?? 0.5).toFixed(2)},afade=t=in:st=0:d=${f(fin)},afade=t=out:st=${f(len - fout)}:d=${f(fout)},adelay=${ms}|${ms},apad=whole_dur=${f(d)}[bed]`,
    `[0:a]aformat=sample_rates=48000:channel_layouts=stereo,apad=whole_dur=${f(d)},asplit=2[voice][key]`,
    "[bed][key]sidechaincompress=threshold=0.012:ratio=12:attack=10:release=450:makeup=1[duck]",
    `[voice][duck]amix=inputs=2:normalize=0:duration=first,atrim=0:${f(d)},alimiter=limit=0.9:level=false[a]`,
  ].join(";");
}

/** Silent stretches of a file's sound (silencedetect at -45 dB, 1.5 s+). */
async function silences(file: string, durationSec: number, signal?: AbortSignal): Promise<Span[] | null> {
  const ff = await ffmpegPath();
  if (!ff) return null;
  const r = await run(ff, ["-hide_banner", "-nostats", "-i", file, "-map", "0:a:0", "-af", "silencedetect=noise=-45dB:d=1.5", "-f", "null", "-"], { signal, timeoutMs: 120_000 });
  return r.code === 0 ? parseSilences(r.stderr, durationSec) : null;
}

/**
 * The video has sound but would ship with dead air (a long silent stretch, or no / too short a music track when the
 * user asked for music): lay a ducked music bed under it from where the gap starts. Null when nothing is needed.
 */
export async function ensureMusicBed(o: { video: string; workDir: string; userText: string; durationSec: number; salt: string; composition?: string | null; signal?: AbortSignal; libraryDir?: string }): Promise<{ file: string; style: string; trackId?: string; credit?: string | null } | null> {
  const ff = await ffmpegPath();
  if (!ff) return null;
  const quiet = (await silences(o.video, o.durationSec, o.signal)) ?? [];
  const html = o.composition ? await readFile(join(o.composition, "index.html"), "utf8").catch(() => null) : null;
  // Our effects stem counts as audio, not a musical bed. Start one continuous phrase at zero,
  // never restart the music on the intentionally quiet title or layer over embedded dialogue.
  const onlyFoley = html !== null && /data-ozzy-sound="1"/.test(html) && !/<video\b/i.test(html) && (html.match(/<audio\b/gi)?.length===1);
  const plan = planMusicBed({ durationSec: o.durationSec, userText: onlyFoley ? `${o.userText} music` : o.userText, silences: quiet, musicSpans: html === null ? null : compositionMusicSpans(html, o.durationSec) });
  if (!plan) return null;
  const lib = o.libraryDir ?? MUSIC_DIR;
  const tracks = await loadLibrary(lib);
  const len = o.durationSec - plan.from;
  // Words first ("cozy", "gym"...), else an upbeat commercial-free track varied per session, else synthesized music.
  const upbeat = tracks.filter((t) => t.energy >= 3 && t.seconds >= Math.min(len, 30) && (t.moods.includes("upbeat") || t.goodFor.includes("upbeat")));
  const track = pickLibraryTrack(tracks, o.userText, len, o.salt) ?? (upbeat.length ? upbeat[hash(`${o.salt}:bed`) % upbeat.length] ?? null : null);
  let music = track ? join(lib, track.file) : null;
  let style = track ? "library" : "synth";
  if (!music) {
    const s = await synthScore(pickScore(o.userText, len, o.salt), join(o.workDir, "bed-audio"), o.signal);
    if (!s.ok || !s.music) return null;
    music = s.music;
    style = "synth";
  }
  const out = join(o.workDir, "engine-render-bed.mp4");
  const r = await run(ff, ["-y", "-v", "error", "-i", o.video, "-stream_loop", "-1", "-i", music, "-filter_complex", bedFilter({ from: plan.from, durationSec: o.durationSec }), "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-t", o.durationSec.toFixed(3), "-movflags", "+faststart", out], { signal: o.signal, timeoutMs: 5 * 60_000 });
  if (r.code !== 0) return null;
  return { file: out, style: `bed:${plan.reason}:${style}`, ...(track ? { trackId: track.id, credit: track.credit } : {}) };
}

/**
 * If `video` has no sound and silence wasn't asked for, return a new file with a library track fitted to the words (trimmed + faded), else synthesized music + sfx.
 * If it has sound but would ship with dead air (see ensureMusicBed), a ducked bed is laid under it. Otherwise null.
 */
export async function ensureMusic(o: { video: string; workDir: string; userText: string; durationSec: number; salt: string; composition?: string | null; signal?: AbortSignal; libraryDir?: string }): Promise<{ file: string; style: string; trackId?: string; credit?: string | null } | null> {
  if (wantsSilence(o.userText) || !(o.durationSec > 0)) return null;
  const has = await hasAudioStream(o.video, o.signal);
  if (has === true) return ensureMusicBed(o);
  if (has !== false) return null;
  const lib = o.libraryDir ?? MUSIC_DIR;
  const track = pickLibraryTrack(await loadLibrary(lib), o.userText, o.durationSec, o.salt);
  const ff = track ? await ffmpegPath() : null;
  if (track && ff) {
    const out = join(o.workDir, "engine-render-music.mp4");
    const d = Math.round(o.durationSec * 100) / 100;
    const fade = Math.min(2, d / 4);
    const af = `atrim=0:${d},afade=t=out:st=${(d - fade).toFixed(2)}:d=${fade.toFixed(2)}`;
    const r = await run(ff, ["-y", "-v", "error", "-i", o.video, "-i", join(lib, track.file), "-filter:a", af, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest", "-movflags", "+faststart", out], { signal: o.signal });
    if (r.code === 0) return { file: out, style: "library", trackId: track.id, credit: track.credit };
  }
  const score = pickScore(o.userText, o.durationSec, o.salt);
  const dir = join(o.workDir, "fallback-audio");
  const s = await synthScore(score, dir, o.signal);
  if (!s.ok || !s.music || !s.sfx) return null;
  const out = join(o.workDir, "engine-render-music.mp4");
  const m = await muxAudio(o.video, s.music, s.sfx, out, o.signal);
  return m.ok ? { file: out, style: String(score.style) } : null;
}

/** Pure: "Music: ..." credit lines for library tracks a composition uses (CC-BY needs the credit shown to the user). */
export function creditsFor(tracks: LibraryTrack[], html: string): string[] {
  return tracks.filter((t) => t.credit && html.includes(t.file)).map((t) => t.credit as string);
}

/** Credit lines for the library tracks used in a composition's index.html. */
export async function compositionMusicCredits(html: string, libraryDir: string = MUSIC_DIR): Promise<string[]> {
  return html ? creditsFor(await loadLibrary(libraryDir), html) : [];
}

/** Pure: the reply with a music credit line appended (once). */
export function withMusicCredit(reply: string, credits: string[]): string {
  const add = [...new Set(credits)].filter((c) => !reply.includes(c));
  return add.length ? `${reply.trim()}\n\nMusic: ${add.join("; ")}`.trim() : reply;
}
