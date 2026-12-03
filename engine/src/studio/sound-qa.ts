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
  const listed = planned.length ? `the composition already lists its sound moments in window.__cues: write exactly these to ./audio/cues.json ({"version":1,"cues":[...]}): ${JSON.stringify(planned.slice(0, 40))}; then ` : "";
  return {
    kind: "sound-missing", level: "advisory", target: "the sound", times: bare.slice(0, 8), what,
    fix: listed + "add recorded effects on these moments in ./audio/cues.json (whoosh on whips/slides/wipes, impact on slams and hero landings, riser into reveals, sub-drop under the hero or logo, foley for the world in the shot), render them with kit/bin/score-synth.mjs and keep audio/sfx.wav as an <audio> element; never dry pitched blips",
  };
}

/** Cue times and whether an effects track is wired, for one composition folder (and the project root). */
export async function compositionCues(compDir: string, projectDir?: string): Promise<{ cues: number[]; hasSfxTrack: boolean }> {
  const dirs = [compDir, join(compDir, "audio"), ...(projectDir ? [join(projectDir, "audio")] : [])];
  const cues: number[] = [];
  for (const d of dirs) for (const f of ["cues.json", "score.json", "tempo-map.json"]) cues.push(...cueTimesFrom(await readFile(join(d, f), "utf8").catch(() => "")));
  const html = await readFile(join(compDir, "index.html"), "utf8").catch(() => "");
  const hasSfxTrack = /<audio\b[^>]*\bsrc\s*=\s*["'][^"']*(sfx|fx|effects)[^"']*\.(wav|mp3|m4a|ogg)["']/i.test(html);
  return { cues: [...new Set(cues.map((t) => Math.round(t * 100) / 100))].sort((a, b) => a - b), hasSfxTrack };
}
