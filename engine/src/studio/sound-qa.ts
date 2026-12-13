// Ozzy Studio: does the sound follow the picture? The reference study (14 pro edits, 3 Dec 2026) found 50-80% of the big visual
// events (scene changes, whips, slams) marked by a recorded effect. The director can't hear, so this compares the composition's
// effect cues (audio/cues.json, audio/score.json hits) with the big events frame QA measured and lists the bare ones.
// Advisory only: a quiet, music-led piece can be a choice.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FrameQa, PlannedCue, QaFinding } from "./frame-qa";

/** A frame-to-frame change this big (share of cells) is a slam, whip, wipe or cut, not a drift. */
export const SOUND_QA = { bigChange: 0.2, window: 0.2, minEvents: 3, coverage: 0.4, dedupe: 0.3 };

/** Pure: cue times from a cues.json / score.json / tempo-map.json body (tolerant of shapes; [] when unreadable). */
export function cueTimesFrom(text: string): number[] {
  try {
    const j = JSON.parse(text) as unknown;
    const list = Array.isArray(j) ? j : (j as { cues?: unknown; hits?: unknown })?.cues ?? (j as { hits?: unknown })?.hits;
    return Array.isArray(list) ? list.flatMap((c) => (c && typeof c === "object" && typeof (c as { t?: unknown }).t === "number" ? [(c as { t: number }).t] : [])) : [];
  } catch { return []; }
}

/** Pure: the big visual events (scene boundaries + big frame changes), de-duplicated, without the last half second. */
export function bigEvents(qa: Pick<FrameQa, "boundaries" | "motion" | "duration">): number[] {
  const m = qa.motion;
  const fromMotion = m ? m.changes.flatMap((c, i) => (c >= SOUND_QA.bigChange ? [Math.round((i + 1) * m.step * 100) / 100] : [])) : [];
  const all = [...qa.boundaries, ...fromMotion].filter((t) => t > 0.05 && t < qa.duration - 0.5).sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of all) if (!out.length || t - out[out.length - 1]! > SOUND_QA.dedupe) out.push(t);
  return out;
}

/** Pure: an advisory finding when most big events have no effect near them (null when covered or too few events). */
export function soundFinding(events: number[], cues: number[], hasSfxTrack: boolean, planned: PlannedCue[] = []): QaFinding | null {
  if (events.length < SOUND_QA.minEvents) return null;
  const bare = events.filter((t) => !cues.some((c) => Math.abs(c - t) <= SOUND_QA.window));
  const covered = 1 - bare.length / events.length;
  if (covered >= SOUND_QA.coverage && hasSfxTrack) return null;
  const what = !cues.length || !hasSfxTrack
    ? `no sound design: ${events.length} big visual moments (scene changes, whips, slams) and no sound effects under them`
    : `only ${Math.round(covered * 100)}% of the ${events.length} big visual moments have a sound effect (pro edits mark 50-80%)`;
  const listed = planned.length ? `Already queued for the automatic pass: ${JSON.stringify(planned.slice(0,40))}. Do not add a second stem. ` : '';
  return {
    kind: "sound-missing", level: "advisory", target: "the sound", times: bare.slice(0, 8), what,
    fix: listed + 'Mark only meaningful gestures in window.__cues or audio/cues.json with seconds t and sfx (tap, cards, typing, lock, transition, reveal, logo). The automatic pass handles window.__cues. Keep holds and speech clear; never dry pitched blips.',
  };
}

/** Cue times and whether an effects track is wired, for one composition folder (and the project root). */
export async function compositionCues(compDir: string, projectDir?: string): Promise<{ cues: number[]; hasSfxTrack: boolean }> {
  const dirs = [compDir, join(compDir, "audio"), ...(projectDir ? [join(projectDir, "audio")] : [])];
  const cues: number[] = [];
  for (const d of dirs) for (const f of ["cues.json", "score.json", "tempo-map.json"]) cues.push(...cueTimesFrom(await readFile(join(d, f), "utf8").catch(() => "")));
  const html = await readFile(join(compDir, "index.html"), "utf8").catch(() => "");
  const generated = html.match(/src="audio\/(ozzy-sfx-[a-f0-9]{16})\.wav"/i)?.[1];
  if (generated) cues.push(...cueTimesFrom(await readFile(join(compDir,'audio',generated+'.json'),'utf8').catch(()=>'')));
  const hasSfxTrack = /<audio\b[^>]*\bsrc\s*=\s*["'][^"']*(sfx|fx|effects|foley-)[^"']*\.(wav|mp3|m4a|ogg)["']/i.test(html);
  return { cues: [...new Set(cues.map((t) => Math.round(t * 100) / 100))].sort((a, b) => a - b), hasSfxTrack };
}

// ---------- automatic sound pass ----------
// The owner's bar: a pro edit is sound-designed. When a composition reaches the render with no effects track but lists its own
// sound moments (window.__cues: the promo carrier's whips, slams, risers and logo landing), score them with the recorded library
// (kit/bin/score-synth.mjs + kit/sfx) and add the track. The agent's own sound design always wins: any effects track = skip.
// STUDIO_AUTO_SFX=0 turns it off.

/** Pure: thin a cue list to what pros mark (one sound per rapid series, at most ~9 per 10 s, the heaviest kinds first). */
export function thinCues(cues: { t: number; sfx: string; name?: string }[], duration: number): { t: number; sfx: string; name?: string }[] {
  const weight: Record<string, number> = { "sub-drop": 5, impact: 4, riser: 4, swell: 3, whoosh: 2, glitch: 2, scratch: 2, "whoosh-short": 1 };
  const sorted = [...cues].filter((c) => c.t >= 0 && c.t < duration).sort((a, b) => a.t - b.t);
  const out: typeof sorted = [];
  for (const c of sorted) {
    const near = out.find((o) => Math.abs(o.t - c.t) < (c.sfx === "whoosh-short" || o.sfx === "whoosh-short" ? 0.9 : 0.25));
    if (!near) out.push(c);
    else if ((weight[c.sfx] ?? 1) > (weight[near.sfx] ?? 1)) out[out.indexOf(near)] = c;
  }
  const cap = Math.max(3, Math.round((duration / 10) * 9));
  if (out.length <= cap) return out;
  return [...out].sort((a, b) => (weight[b.sfx] ?? 1) - (weight[a.sfx] ?? 1) || a.t - b.t).slice(0, cap).sort((a, b) => a.t - b.t);
}

/** Pure: the composition's HTML with an effects <audio> added inside its root (after the music when there is one). */
export function withSfxTrack(html: string, src: string, duration: number): string {
  const el = `<audio id="sfx" src="${src}" data-start="0" data-duration="${duration}" data-automation='{"version":1,"lanes":[{"target":"volume","points":[{"t":0,"v":0.85}]}]}'></audio>`;
  const music = /<audio\b[^>]*\bid\s*=\s*["']music["'][^>]*>\s*<\/audio>/i.exec(html);
  if (music) return html.slice(0, music.index + music[0].length) + `\n  ${el}` + html.slice(music.index + music[0].length);
  const root = /<[a-z][\w:-]*\b[^>]*\sdata-composition-id\s*=[^>]*>/i.exec(html);
  if (!root) return html;
  return html.slice(0, root.index + root[0].length) + `\n  ${el}` + html.slice(root.index + root[0].length);
}

export async function autoSound(compDir: string, projectDir: string, planned: { t: number; sfx: string; name?: string }[], run: (args: string[], cwd: string) => Promise<{ code: number; stderr: string }>): Promise<{ added: boolean; cues: number; reason?: string }> {
  if (process.env.STUDIO_AUTO_SFX === "0") return { added: false, cues: 0, reason: "off" };
  const html = await readFile(join(compDir, "index.html"), "utf8").catch(() => "");
  if (!html) return { added: false, cues: 0, reason: "no composition" };
  const { hasSfxTrack } = await compositionCues(compDir);
  if (hasSfxTrack) return { added: false, cues: 0, reason: "has its own sound design" };
  const duration = Number(/data-duration="([\d.]+)"/.exec(html)?.[1] ?? 0);
  if (!(duration > 0)) return { added: false, cues: 0, reason: "no duration" };
  const cues = thinCues(planned, duration);
  if (cues.length < 3) return { added: false, cues: cues.length, reason: "too few cues" };
  const { mkdir, writeFile } = await import("node:fs/promises");
  const dir = join(compDir, "audio");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "auto-cues.json"), JSON.stringify({ version: 1, cues }));
  await writeFile(join(dir, "auto-score.json"), JSON.stringify({ bpm: 100, duration, seed: Math.round(duration * 7), music: false, cues: "auto-cues.json", room: "room" }));
  const r = await run([join(projectDir, "kit", "bin", "score-synth.mjs"), join(dir, "auto-score.json"), dir], compDir);
  if (r.code !== 0) return { added: false, cues: cues.length, reason: `score-synth failed: ${r.stderr.slice(-200)}` };
  await writeFile(join(compDir, "index.html"), withSfxTrack(html, "audio/sfx.wav", duration));
  return { added: true, cues: cues.length };
}
