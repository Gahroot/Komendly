import { RIG_NOTE } from "./rig-note";
// Ozzy Studio, lean brief (STUDIO_BRIEF=lean): for a strong model (gpt-6.2-sol). The long standards in studio.md were
// written while production ran on a weaker model; a strong model does better with the job, the tools, the few real bugs
// and the owner's reference edits to look at (./kit/references) than with hundreds of lines of style rules.
import { COLOUR_PRIORITY, STORY_DIRECTION, SOUND_DIRECTION, CLEAN_SCENES, WORDS_IN_PICTURES_RULE, TIMED_PLAN_RULE } from "./look-rules";

/** Sections of the full studio.md a strong model doesn't need (style standards, not mechanics or bugs). */
const DROP = ["Building blocks", "Motion technique library", "Motion design standard", "Design standard", "Design pass", "Look rules", "Atmosphere", "Motion system", "Make it move", "Craft rules", "Recipe:"];

export const LEAN_BAR = [
  "## The bar: real edits (./kit/references)",
  "- ./kit/references holds contact sheets of professional edits the owner picked, and README.md says what each one is. They are the standard you're judged against. Open the ones that match this video before you design, and compare a contact sheet of yours with them before you finish: where is yours slower, smaller, flatter or emptier? Fix that. Never copy their footage, words, logos or people.",
  "- How you get there is up to you. ./kit has a lot to build with (starters, kit/moves/moves.md, `node kit/bin/library.mjs search <words>`, kit/punch.js, icons, kit/bin/new-video.mjs, kit/bin/transcribe.mjs and cut.mjs for footage); use what helps.",
];

export const LEAN_BUGS = [
  "## Bugs (the only hard rules; the frame check and the director look for them)",
  `- ${CLEAN_SCENES} No leftovers from the last scene, no blank or half-built frame, no jump back.`,
  "- Text is readable: solid, high-contrast, inside the safe area (~6% in from every edge) at every moment, never cut off or overlapping other text.",
  `- Nothing parks over a face or the subject of a photo; their photos keep their real colours (never greyscale). ${COLOUR_PRIORITY}`,
  WORDS_IN_PICTURES_RULE,
  TIMED_PLAN_RULE,
  "- Copy: say the offer exactly as they said it; never invent prices, dates, claims or reviews.",
  "- Sound: a real track from the library (`node kit/bin/music.mjs search <mood words> --seconds <len>`, then `use <id> <folder>`), unless asked otherwise. Never synthesized blips or pings.",
  "- Write files with your file tools, never echo or an unquoted heredoc (the shell eats $ and digits).",
];

/** Pure: turns the full studio.md into the lean one (keeps mechanics, files, brand and any recipe-free job sections). */
export function leanStudioMd(full: string): string {
  const parts = full.split(/\n(?=## )/);
  const kept = parts.filter((p) => !DROP.some((d) => p.startsWith(`## ${d}`)));
  const i = kept.findIndex((p) => p.startsWith("## Rules for this studio"));
  const extra = [LEAN_BAR.join("\n"), LEAN_BUGS.join("\n")];
  kept.splice(i >= 0 ? i + 1 : kept.length, 0, ...extra);
  return kept.join("\n\n").replace(/\n{3,}/g, "\n\n");
}

/** The lean promo section: the carrier is a head start, not a spec. */
export function leanPromoBrief(): string {
  return [
    "",
    "## This is a photo-led promo",
    "- Do NOT ask the user anything: decide it yourself (9:16 unless they said otherwise, the length they gave, real music).",
    "- ./promo/index.html is already set up from kit/starters/service-promo.html with their photos and logo in promo/assets and placeholder copy in its DATA block: a fast, working head start (its scene builders are tuned; changing DATA, adding scenes or rebuilding parts is up to you). Every placeholder value must be replaced with theirs.",
    "- The look to beat is the still-object sheets in ./kit/references: a parked subject made to move.",
    "",
  ].join("\n");
}

/** What the agent receives this turn in lean mode: their words, the no-render note, where to look. */
export function leanTurnPrompt(o: { userText: string; firstTurn: boolean; attached: Array<{ file: string; reference?: boolean }>; extra?: string | null; describe?: (a: never) => string }): string {
  const note = ["Do NOT run hf render, motion-blur.mjs or reveal.mjs: build the composition, check stills, and stop; the studio renders the final video itself."];
  if (o.firstTurn) note.push(STORY_DIRECTION, RIG_NOTE);
  note.push(COLOUR_PRIORITY, SOUND_DIRECTION);
  if (o.extra) note.push(o.extra);
  if (o.firstTurn) note.push("Read ./studio.md first, then open the reference sheets that fit (./kit/references/README.md).");
  if (o.attached.length) note.push(`Attached with this message: ${o.attached.map((a) => `./uploads/${a.file}${a.reference ? " (a REFERENCE AD: study it, never use its footage)" : ""}`).join("; ")}.`);
  const text = o.userText.trim() || "(no text: see the attached files)";
  return `${text}\n\n[Studio note: ${note.join(" ")}]`;
}

/** The director's bar in lean mode: a real pro edit of the same kind, not one of our own renders. */
export function leanExemplar(o: { testimonial: boolean; promo: boolean }): string | null {
  if (o.testimonial) return null; // the owner's own testimonial edit stays the bar there
  return o.promo ? "../references/still-object-snowmobile.jpg" : "../references/explainer-2d-1.jpg";
}

