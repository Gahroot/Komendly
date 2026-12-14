// Ozzy Studio director (STUDIO_DIRECTOR=1): before the builder starts, a director looks at the business's real photos and the
// owner's reference edits and writes a short creative brief the way a human director briefs an editor: one entertaining idea
// (a gag, a device, a story), a hook, timed scenes, sound design and the end card. Owner 4 Dec 2026: briefs written like this
// ("POV: the insurance company calls you", "four seasons, one yard") beat plain asks; the builder then builds THAT.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { AIProvider, UsageMeter } from "../providers/types";
import { COLOUR_PRIORITY, STORY_DIRECTION } from "./look-rules";

export const DIRECTOR_SYSTEM = `You are the director of a short-form ad studio whose edits stop the scroll. A skilled motion editor will build your brief as a vertical motion-graphics video from the business's real photos, logo, kinetic type, designed UI and effects, music and recorded sound effects. Your job is the IDEA and the direction, not the layout.

Write ONE brief, plain text, 170-260 words, in this shape:
Make a <length>-second vertical ad for <business> (<site>). Use their real photos and logo.

Concept: "<a short title>." <one line: the idea and the tone, e.g. funny and relatable, cinematic and moody, satisfying like a before/after TikTok, hype like a car-meet edit>.
- 0-<2 or 3>s HOOK: <what we see and hear in the first seconds that stops the scroll: a question, a POV, a gag, a device (a phone call, a loading bar, a flicker), a surprising visual>. Big text: "<exact words>".
- <a>-<b>s: <the scene: which photo (by number), what happens to it, the device or gag, the motion (whip, speed ramp, punch-in, wipe, morph), the exact words on screen>.
- ... (3-5 timed beats in all, the pace picking up; one beat can be a quick montage of 3-4 shots)
- <c>-<end>s: end card: logo, "<call to action from their site>", website or phone.
Tone: <...>. Music: <genre and energy, where it drops>. Sound: <specific sounds for specific moments: whooshes on whips, an impact on the hero word, a record scratch, splashes, electric zaps, typing, a riser into the reveal>.

Rules: ${STORY_DIRECTION} ${COLOUR_PRIORITY} One idea carried all the way through, not a list of services. Entertaining first: a gag, a twist, a satisfying transformation, a relatable POV or a cinematic mood. Built from what is really in their photos (look at them). Only facts from their site or the request (never invent prices, reviews or claims). The length and aspect the request asked for. Ends with "Ensure all scene changes are clean."`;

export const DIRECTOR_EXAMPLES = `Two briefs this studio liked (other businesses: never reuse their ideas, only the level of direction):

Make a 20-second vertical TikTok-style ad for an injury law firm. Concept: "POV: the insurance company calls you." A meme-style skit told with on-screen UI. 0-3s HOOK: a full-screen incoming-call screen, caller "Insurance Adjuster", the phone buzzes and shakes; caption "POV: you just got rear-ended". 3-8s: fake text messages pop in one by one from the adjuster: "We'd like to settle today", "$500 sounds fair?", each with a pop; caption "...they're not on your side." 8-12s: a thumb taps "Decline"; hard cut with a bass drop to their attorney photo, huge text slamming in word by word: "Just. Call. Moe." 12-17s: three proof lines from their site kick in on the beat over their photos. 17-20s: end card. Tone: funny, relatable, confident. Music: trap beat.

Make a 20-second vertical ad for a landscaper. Concept: "Four seasons, one yard." The yard stays, the world around it changes. 0-3s HOOK: their best project photo, slow push-in, "Your backyard..." typed in a clean serif. 3-14s: the same photo cycles through the seasons with a wipe on each beat: petals drifting, a golden sun flare, orange leaves blowing through, snow falling with a cool grade; one word each. Then a quick montage of 3 more projects. 14-17s: "...built for all of them." with a parallax depth effect. 17-20s: end card. Sound: wind, birds, crunching leaves, soft whooshes on the season wipes.`;

export interface DirectorInput {
  userText: string;
  brand: { name?: string | null; url?: string | null; colors?: string[] } | null;
  /** ./brand/photos files in brief order (graphics with words marked). */
  photos: Array<{ file: string; words?: boolean }>;
}

/** Pure: the director's request text. */
export function directorPrompt(o: DirectorInput): string {
  const b = o.brand;
  return [
    `The request:\n${o.userText.trim().slice(0, 1500)}`,
    b ? `The business: ${b.name ?? "unnamed"}${b.url ? ` (${b.url})` : ""}${b.colors?.length ? `; brand colours ${b.colors.join(", ")}` : ""}.` : "No brand on file.",
    o.photos.length ? `Their real photos follow as images, numbered in order: ${o.photos.map((p, i) => `${i + 1}=${p.file}${p.words ? " (a graphic with words: show whole or skip)" : ""}`).join(", ")}. Refer to them as "photo N".` : "No photos: direct it with type, designed UI and generated or abstract imagery.",
    "",
    DIRECTOR_EXAMPLES,
    "",
    "Write the brief for THIS business now.",
  ].join("\n");
}

/** Writes the creative brief, or null on any failure (the turn goes on the usual way). */
export async function writeDirection(provider: AIProvider, project: string, o: DirectorInput, usage: UsageMeter[], signal?: AbortSignal): Promise<string | null> {
  try {
    const images = (await Promise.all(o.photos.slice(0, 8).map((p) => sharp(join(project, "brand", "photos", p.file), { failOn: "none" }).rotate().resize(512, 512, { fit: "inside" }).jpeg({ quality: 72 }).toBuffer().catch(() => null))))
      .flatMap((b) => (b ? [{ mediaType: "image/jpeg" as const, base64: b.toString("base64") }] : []));
    const r = await provider.text({ system: DIRECTOR_SYSTEM, prompt: directorPrompt({ ...o, photos: o.photos.slice(0, images.length) }), ...(images.length ? { images } : {}), reasoning: "high", ...(signal ? { signal } : {}) });
    usage.push(r.usage);
    const text = r.text.trim();
    return text.length > 300 ? text.slice(0, 4000) : null;
  } catch {
    return null;
  }
}

export async function readDirection(project: string): Promise<string | null> {
  return readFile(join(project, "direction.md"), "utf8").catch(() => null);
}
