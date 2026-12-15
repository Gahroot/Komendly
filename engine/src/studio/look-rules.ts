// Ozzy Studio: the look rules and the motion standard every stage shares (concept, brand world, studio brief, turn
// prompt, taste check), so they never drift apart. The look rules are only the hard bugs (text off-frame or unreadable,
// messy scene changes, decoration parked on a face, foreign accent colours); everything else is the motion standard:
// the owner wants bold motion design (kinetic type, brand-built motion graphics, camera moves, designed transitions).

/** Said verbatim (the owner asked for this exact sentence). */
export const CLEAN_SCENES = "Ensure all scene changes are clean.";

export const COLOUR_PRIORITY = "Explicit colours in the request take precedence over the brand, examples and concept. Apply each to the named subject or surface; keep the brand palette elsewhere.";
export const STORY_DIRECTION = "Plan what the viewer notices first, what changes, and why the last image matters. Compose for this aspect ratio: lead the eye from action to consequence. Show a specific result worth noticing before the final words; don't substitute a logo or a camera move for the payoff. For a mood piece, the change can be a feeling. " +
  "When an object acts, stage it from the viewer's position. Who is it acting on? If it acts on us, aim it at us and show what we experience at the instant it acts, not just an effect on the prop. Sketch the familiar silhouette from memory, not from the shape of the canvas. Check in silhouette at thumbnail size: would you recognize it and its personality without the words? Keep its natural proportions. Plan the real mechanism before styling it: ready pose → trigger → visible consequence → rest. Name what moves, what stays fixed and when contact breaks. Track the same object through every handoff: constrain it to its guide until free, carry position, scale, direction and speed through release, and let changes happen on that object, not a replacement. Keep the viewpoint steady enough to follow it. Give it a character verb: how does it get ready, commit, then relax? Choose contrasting poses for that specific intention. Make a moment of finding its target before it acts. At release separate the motion paths. If it lands, show what slows or catches it and how its contact shadow changes. Once it rests, moving the former carrier must not drag it along. Compose for the end pose in advance so the result can stay put while the framing or lettering changes. Show changes the way this material actually changes over time (what appears first, what lingers), not a generic wipe. No constant twitching. Preserve its distinctive mark across shots and revisions; for an invented brand design one meaningful custom detail drawn from its name, legible on the object and in the final lettering. Check adjacent frames around contact and release, and tie sound to the physical event.";

export const LOOK_RULES = [
  "- Their photos and footage keep their real colours: never greyscale, desaturate, sepia or duotone them (a colourful brand shown in grey is the worst failure). The accent is the brand's most vivid colour (a yellow stays yellow); a muddy grey or taupe from their website is not a design colour: use a deep near-black or off-white ground instead.",
  `- ${COLOUR_PRIORITY}`,
  "- Colour: build the video from the brand's real palette, its tints and shades, and neutrals (white, black, greys, off-whites). Colour that is really in their photos or footage is fine. Don't add foreign accent hues the brand doesn't use (e.g. a violet or navy accent for a teal brand) for text, buttons, rules, glows, light, gradients or the grade. With no palette on file, choose one restrained accent and keep it.",
  "- Layering: bold motion graphics over and around photos are welcome (shapes and lines sweeping, masks, cards, type woven with the subject, words tucked behind a head, a light leak over everything). The one hard limit: decoration must never hide a face or the main subject of a photo or video when it settles, or make words harder to read. Passing across during a move is fine; parking on a face is not.",
  "- Text: designed text is solid and high-contrast (white, near-black or a brand colour that clearly reads on its background, with a scrim over busy photos). Never washed-out grey or see-through text over photos; a fade is only the moment of entering or leaving.",
  "- Safe area: text and animated words stay fully inside the frame's safe area (about 6% in from every edge) at every moment, including mid-animation (scale-ups, slams, overshoots, slides). Size each line to fit at its largest animated size.",
  `- ${CLEAN_SCENES} The outgoing scene's elements leave before or with the cut and the incoming ones enter with motion after it: never leftovers from the last scene or a pile-up of two scenes' elements. Designed transitions (whip, push, mask or shape wipe, zoom-through, match cut) are clean when the move carries the old scene off as the new one arrives.`,
];

/** One line for the per-turn prompt (the full rules live in ./studio.md). */
export const LOOK_RULES_SHORT = `Look rules: ${COLOUR_PRIORITY} Otherwise use the brand's own colours, their tints and neutrals only (no foreign accent hues); decoration never hides a face or the subject when it settles or makes words harder to read; text solid, high-contrast and inside the safe area even mid-animation. ${CLEAN_SCENES}`;

/** The positive motion-design standard (concept, brief, taste). Motion is what the studio is good at: lean into it. */
/**
 * Sound standard, measured on 14 pro edits the owner chose (reference study, 3 Dec 2026): dense, RECORDED, noise-based sound
 * design on 50-80% of the big visual events; almost no dry pitched blips; music as the bed. Used by the brief, the promo
 * path and the specialist crew so every route says the same thing.
 */
export const SOUND_DIRECTION = 'Sound is part of every edit without asking. Except for silence, existing mixes or user overrides, choose one musical arc and mark meaningful visual landings in window.__cues = [{t:1.2,sfx:"tap",name:"button"},{t:3.6,sfx:"reveal",name:"hero"}] (seconds, examples only; use actual picture times). Studio scores tap, typing, cards, lock, metal, shutter, countdown, reveal, transition and logo automatically. Put a clean music-only track in <audio id="music">; do not premix effects or place extra effect tracks on top of those cues. Derive actions from the object without asking: note the start of motors (focus, eject), peak of light (exposure), individual catches (metal) and the final stop (lock). Name the material and part. A watch or compass has friction and small dry detents, never UI tones. Check every visible cause has its own audible consequence or a deliberate rest. For a countdown, mark each digit, not just the first. Use sfx:"hold" when the final words settle. If supplying an intentional custom mix instead, set data-sound-design="authored" on its audio tag. Finish the editable composition; the studio renders and mixes the final MP4, so do not render a competing video. Retiming the picture means retiming cues.';
export const SOUND_STANDARD = [
  "- Sound is half of what makes an edit feel professional. Music first: a REAL track from the library (`node kit/bin/music.mjs search <mood and business words> --seconds <length> [--energy 1-5]`, then `node kit/bin/music.mjs use <id> <folder>`; a different track per video), added as the composition's audio; land cuts and big landings on its printed hit times and beats (scene changes on bar lines, the hero word on a downbeat).",
  SOUND_DIRECTION,
  "- Follow the real motion clock. One brush for a fan of cards. Let small dry ticks become rhythm, then open the low end on one payoff. Dip music alone just before a close detail; restore it after the contact. Let the last gesture decay into the held title. No hit quota, ping per word or restart on a hold. Give breaths and narration the foreground. Preserve authored mixes.",
  "- Prefer this automatic pass to building an effects WAV by hand. If the native ozzy_sound_find and ozzy_sound_apply tools are available, use them for custom moments. Wire their WAV at clip start, not at its landing. Use either a custom stem or the automatic pass, not both. Never reuse reference audio.",
  "- Never dry pitched blips (chime, plip, sting, synthesized ticks and pops on every word): they sound like a toy and the owner can't stand them; the tool drops them. Never the synthesized music bed when a library track fits.",
];

export const MOTION_STANDARD = [
  "- Moves land and settle: one decisive ease (expo/power out) to rest, then still or a slow straight drift. No bobbing, pulsing, wobbling or yoyo bounces, no overshooting back/elastic eases, no camera shake on every beat (the owner reads bounce and jitter as cheap and jagged; one shake on the single biggest impact at most).",
  "- Motion design is the point, not decoration on a slideshow. Every scene has a designed motion idea, chosen from:",
  "  - Subject action: the mechanism itself can carry the whole film in one unbroken shot. Let us see the intent, the work and the result; hold still where it helps.",
  "  - Kinetic typography: word-by-word or letter slams, masked line reveals, scale/blur/stagger entrances, word swaps, big words that interact with the photo (tucked behind the subject, wiping with a move, cut out of it, riding a camera push).",
  "  - Motion-graphic elements built from the brand: shapes and lines in brand colours that draw, sweep and frame; UI or product cards; counters; icons that draw on; map pins dropping; checklists ticking; before/after wipes; the logo mark building itself.",
  "  - Camera moves on photos: fast push-ins on the beat, parallax between 2-3 layers, split reveals, masked wipes, a pan across a strip of photos.",
  "  - Designed transitions between scenes: whip, slide/push, mask or shape wipe, zoom-through, match cut on a shape, colour or word. Never a plain crossfade or a fade through black.",
  "- For fast photo montages, cut on musical beats, varying framing and rhythm. For continuous action, time the gesture by what drives it and let the result register. No cut quota or ambient movement required.",
  "- Photos fill the frame or are designed elements: full-bleed with a camera move, or masked shapes (circle, arch, the logo's geometry), tiles, split panels or strips that slide and stack. Never a small static thumbnail floating in dead space. A soft or small photo still goes big (behind a duotone or scrim, in moving tiles, or moving fast).",
  "- Banned: the 'static photo + centred fading text' scene, and any scene that only fades, drifts or slowly zooms. That is a 2005 slideshow, not motion design.",
];

/** One line for the per-turn prompt. */
export const MOTION_SHORT = "Motion: design the movement that tells the story. A single continuous action can be the entire shot; let it settle. For photo montages use purposeful framing, kinetic type or designed transitions, never a static photo with centred fading text.";

/** The rework note when the director or the frame check finds the video plain/static/slideshow-like. */
export const MOTION_REWORK = "MOTION (the video reads as a plain slideshow): animate the subject doing the work. Make each cause and its result readable. For photo montages use purposeful reframing, masked reveals, kinetic type or match cuts. Don't break a continuous gesture or add idle motion to raise a metric.";

/** Hierarchy and restraint (concept, brief, taste): what separated the frontier edits from Sol's cluttered ones. Guidance,
 * not a layout: any design can follow it. Sizes are for a 1080-wide 9:16 frame (scale ~0.85 for 16:9). */
export const DESIGN_STANDARD = [
  "- Hierarchy: every frame has one hero and a clear reading order. Use a type scale of 3-4 tiers about 2x apart (9:16: hero 220-300 px for the ONE number or word that matters; headline 120-150 px; body and captions 88-100 px; labels 46-64 px, uppercase and tracked). Lines that all share one size read as a slideshow.",
  "- Emphasis: in each line pick the one word that carries the meaning (the result, the number, the offer) and give it one extra tier: the accent colour, italic, or a bigger size. Two emphasised words in one line cancel out.",
  "- Restraint: one hero per moment plus at most one supporting element (a label, a plate). A new element replaces something or waits for a clear frame. Elements the plan doesn't have (badges, chips, stat boxes, extra labels, extra mascots) compete with the hero; over talking footage the captions and pops ARE the design. When a moment feels empty, first move what's already there (a push-in, the next word landing, a pop) before adding something.",
];

/** One line for the per-turn prompt. */
export const DESIGN_SHORT = "Design: a 3-4 tier type scale (hero number or word, headline, body, label), one emphasised word per line, one hero per moment; subtract before you add.";

/** Where the moves library and the exemplars live in a project (./kit is installed into every project). */
export const MOVES_LINE = "- ./kit/moves/moves.md (sheet: kit/moves/preview.jpg): small proven moves to mix into any design: tiered headline, word captions with an active word, number pop, lower third, typing UI beat, card fan, wipe transition, one-word hero and end card, with the type scale they share. Options, not a template: restyle them for this brand or skip them.";

/** A user who wrote a timed plan ("0-3s: hook ...; 3-8s: ...") has already directed the edit: follow it. */
export const TIMED_PLAN_RULE = "- When the request gives a timed plan (\"0-3s: hook ...\", \"3-8s: ...\"), that plan is the edit: every beat lands at its time (within ~0.3 s) with their exact words and the visuals they named, in their order, and the video runs their total length. You still choose how each beat moves and looks (the carrier's and the kit's moves, transitions and sound), and you fill any gap they left; never drop or reorder one of their beats, and never swap their words for your own.";

/** Pictures with words in them (banners, flyers, finished ads, page captures): the frame check fails a crop of their words or text laid over them. */
export const WORDS_IN_PICTURES_RULE = "- A picture with words in it (a banner, flyer, finished ad or page capture; manifest rows with words: true) is shown whole: object-fit: contain in a box of its own aspect, no punch-in or tall strip that cuts its words, and none of your text on top of it (put your words beside it or on a clear panel). Real photos are the opposite: crop, punch in and write over them freely.";

/** gpt-6.3 Astra can watch video and hear its soundtrack through the read tool (@prestyj/ai >= 6.8): Ozzy reviews its own cut. */
export const WATCH_AND_LISTEN = [
  "## Watch and listen (you can perceive video and audio)",
  "- You can watch and hear a video file: the `read` tool on an .mp4 gives you its frames and its synchronized soundtrack (then ask for the frames and audio you want). Use it on your own work, the way an editor reviews a cut.",
  "- When the composition is built and the stills look right, render ONE small draft (this is the only render you may run, it overrides the \"do not render\" note; the studio makes the final): `mkdir -p scratch && hf render <composition folder> --output scratch/draft.mp4 --fps 12 --quality draft --workers 1`. If it is over 20 MB, shrink it: `ffmpeg -y -i scratch/draft.mp4 -vf scale=540:-2 -crf 30 scratch/draft-small.mp4`. Then `read` it: first a pass over the whole video, then look and listen closely at the hook, the biggest moments and the end.",
  "- Judge it as a viewer with the sound on: does the hook stop the scroll in the first second; do important gestures have a clear sonic shape without competing with speech, and is there no sound where nothing happens; does the music drop or hit land on the picture; can you follow each action through contact and release without jumps or jitter; do holds feel intentional; is every word readable long enough and never cut off; is any sound harsh, tonal or a ping; does the end card hold.",
  "- Fix the biggest problems you saw or heard (retime a cue, move or swap a sound, cut a dead beat, speed up a slow part), then check the changed moments with stills. One fix pass is enough. Delete ./scratch when you are done.",
  "",
];
