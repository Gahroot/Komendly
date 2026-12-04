// Ozzy Studio: a promo for a photo-rich business is built from the designed carrier kit/starters/service-promo.html
// (full-bleed hook with a letter-built hero word, photo tiles with a word swap, split counter, checklist card, map pin, iris
// into the end card), not from a concept that frames small photos in panels. Like the testimonial path, no concept or brand
// world is written for these turns: the brand's colours, fonts, photos and logo go into the carrier and the agent remixes it.
import { DESIGN_STANDARD, MOTION_STANDARD, SOUND_STANDARD, TIMED_PLAN_RULE, WORDS_IN_PICTURES_RULE } from "./look-rules";

const PROMO_WORDS = /\b(promo|promotional|ad|ads|advert|advertisement|commercial|video|reel|spot|teaser)\b/i;
// Software, apps, shops and launches have their own recipes: the carrier is for businesses shown by their photos.
const NOT_PHOTO_LED = /\b(app|apps|software|saas|platform|dashboard|api|plugin|extension|shopify|e-?commerce|online store|product launch|launch video|download|sign ?up|waitlist)\b/i;

export function promoStarterMode(env: Record<string, string | undefined> = process.env): boolean {
  // On by default (benchmark, 3 Dec 2026: the single agent on the carrier beat the concept-led agent and both crew set-ups on every promo judged).
  const v = (env.STUDIO_PROMO ?? "").toLowerCase();
  return !(v === "off" || v === "0" || v === "concept");
}

/** Pure: is this turn a photo-led business promo (their real photos are the material, no clip or reference ad attached)? */
export function isPromoStarterTurn(text: string, o: { photos: number; uploads: number; remix: boolean; launch: boolean }): boolean {
  if (o.remix || o.launch || o.uploads > 0) return false;
  if (o.photos < 4) return false;
  // Their quoted on-screen copy ("Permanent lighting. One app.") says nothing about what the business is.
  const unquoted = text.replace(/"[^"\n]{0,200}"|“[^”\n]{0,200}”/g, " ");
  return PROMO_WORDS.test(text) && !NOT_PHOTO_LED.test(unquoted);
}

/** Pure: the user wrote their own creative direction (a concept, a skit, a story, a detailed scene-by-scene brief). Then their idea
 * is the video: no designed carrier and no concept writer (owner 4 Dec: every brief came out as the same template). */
export function hasOwnConcept(text: string): boolean {
  const unquoted = text.replace(/"[^"\n]{0,200}"|“[^”\n]{0,200}”/g, " ");
  if (/\b(concept|POV|skit|storyline|story:|parody|spoof|like an? [\w -]{2,30}(commercial|edit|trailer|tiktok|ad|video|vlog))\b/i.test(unquoted)) return true;
  // A named style, story or ad framework is creative direction too (a story, a vlog, a sales letter, problem-agitate-solve...).
  if (/\b(in the style of|tells? a story|story ad|narrative|three[- ]act|3[- ]act|vlog|video sales letter|VSL|Hormozi|Neistat|StoryBrand|problem[- ]agitate|pain[- ]point|testimonial hook|listicle|\d+ mistakes|us vs\.? them|meme|unboxing|day in the life|behind the scenes|green ?screen)\b/i.test(unquoted)) return true;
  return unquoted.split(/\s+/).filter(Boolean).length > 170;
}

/** The section for a request that brings its own creative direction. */
export function ownConceptBrief(direction: string | null = null): string {
  return [
    "",
    ...(direction ? ["## Your director's brief for this video (build THIS; it is in ./direction.md too)", direction, ""] : ["## They wrote the creative direction: their idea IS the video"]),
    "- Build THE concept faithfully: its story, gags, devices (phone screens, messages, chapters, seasons, loading bars...), beats and tone. Make it as entertaining as they imagine it, then a notch more: that's the job.",
    "- Do NOT ask anything: the request is complete. Where they left a gap, decide it in the spirit of their idea.",
    "- Their real photos and logo are in ./brand. Use them where the idea calls for them (big, moving), and build everything else (UI, type, effects, worlds) as designed motion graphics.",
    "- kit/starters/service-promo.html has tuned camera helpers you may borrow (whip, speedRampPush, detailPunches, flashHit, lightSweep, lensWipe, cue for sound); its scene layout is not your template.",
    "",
  ].join("\n");
}

export function promoBrief(): string {
  return [
    "",
    "## This is a photo-led promo: build it from the designed carrier kit/starters/service-promo.html",
    "- Their real photos are the material. Do NOT frame small photos in panels or cards with a centred caption (that reads as a slideshow, the one thing the owner hates). The carrier fills the whole 9:16 frame: a full-bleed hook with a fast push-in and a huge letter-built hero word, photo tiles that slide in while a hero word swaps, a split counter, a checklist card over a photo, a map pin with area chips, an iris into the end card. Every scene has a designed transition and a beat every ~0.8 s.",
    "- Do NOT ask the user anything: the request is complete. Decide it yourself: vertical 9:16 for the length they gave, music yes (a real library track that fits the business), which of their real photos to use, the call to action from their site (a free quote / estimate / consultation / call). Start building straight away.",
    "- ./promo/index.html is ALREADY SET UP from the carrier (their photos and logo are in promo/assets, fonts in promo/kit, placeholder copy in DATA): build THIS file, do not start a new composition. Pick and order the photos in DATA (all their photos are in promo/assets (look at them and ./brand/photos/manifest.json: the sharpest and most striking for the hook and checklist, a different photo in every scene, focus \"x% y%\" on the subject). The logo is in DATA.brand.logo. Music: `node kit/bin/music.mjs search <mood and business words> --seconds 15` then `use <id> promo/assets` and point the <audio> at it.",
    "- Fill the DATA block and :root: their real name, services, offer and call to action; colours and fonts from ./brand (the brand's own palette only; --accent is its most vivid colour, --ink a deep near-black, never a muddy grey; their photos stay in full colour, never greyscale; keep the carrier's structure, not its sample colours). The end card's \"theme\" follows their website: \"dark\" when the site lives on black or a deep ink (most night-time trades, premium brands), \"light\" otherwise; its dur stays 2-2.5 s (a 4 s hold reads as dead air). Use only facts that are in their brand profile or website (a rating, review count, years or service areas only if real): drop the counter or map scene when you have no real numbers or places, never invent one. Remix freely through DATA: reorder, repeat or drop scenes, change each scene's \"in\" transition and its timing, add your own shapes, wipes and type moves. The scene builders in `const B = {...}` and the MOTION helpers are tuned (every rewrite so far came out flatter: slower punch-ins, flashes switched off, a slideshow): leave their camera values as they are. For a scene the carrier doesn't have, add a NEW builder (B.myScene = (sc, s, T, d) => {...}, built from the same helpers at the same strength) and use it in DATA. The bar is a professional motion designer's edit, not a template filled in.",
    "- Keep the carrier's camera at full strength: its push-ins (from ~1.45x), detail punch-ins (~1.45x, 2-3 tight crops), whips and speed ramps are the craft that makes still photos feel filmed. Never tone them down to keep a photo \"fully in frame\" or to hide softness: a big, moving, slightly soft photo beats a small static sharp one. Change WHERE they punch in (DATA photo \"details\" points on the subject), not how hard.",
    TIMED_PLAN_RULE + " The carrier's scene order and lengths give way to their plan.",
    WORDS_IN_PICTURES_RULE,
    "- Look before you finish: contact sheet of the whole video next to kit/exemplars/promo-9x16.jpg; fix anything that is smaller, flatter or slower than the exemplar, any empty band, any text near an edge.",
    `Sound standard:\n${SOUND_STANDARD.join("\n")}`,
    `Motion standard:\n${MOTION_STANDARD.join("\n")}`,
    `Design standard:\n${DESIGN_STANDARD.join("\n")}`,
    "",
  ].join("\n");
}

// ---------- staging ----------
// Sol tends to start a fresh composition and rebuild a slideshow (prod 3 Dec: motion 0.022, no carrier). So the engine sets the
// carrier up in ./promo before the agent starts: the starter file, the brand photos and logo in promo/assets, the fonts; the agent
// fills DATA/:root and remixes. Its sample DATA keeps working until then.
export const PROMO_DIR = "promo";
/** The staged carrier's file date (seconds): long before any turn, so changedComposition ignores it until the agent edits it. */
export const STAGED_MTIME = 946_684_800;

/** Pure: the carrier with its DATA photo and logo paths pointed at this brand's staged files (the agent rewrites the copy). */
export function stagedCarrier(html: string, o: { name: string; logo: string | null; photos: { file: string; focus?: string }[] }): string {
  const m = /(<script type="application\/json" id="DATA">)([\s\S]*?)(<\/script>)/.exec(html);
  if (!m) return html;
  let data: { brand?: { name?: string; logo?: string }; scenes?: Array<Record<string, unknown>> };
  try { data = JSON.parse(m[2]!) as typeof data; } catch { return html; }
  let i = 0;
  const next = () => { const p = o.photos[i++ % Math.max(1, o.photos.length)]; return p ? { src: `assets/${p.file}`, focus: p.focus ?? "50% 50%" } : null; };
  if (o.photos.length) {
    for (const s of data.scenes ?? []) {
      if (s.photo && typeof s.photo === "object") s.photo = next() ?? s.photo;
      if (Array.isArray(s.photos)) s.photos = s.photos.map((p) => next() ?? p);
    }
  }
  data.brand = { ...(data.brand ?? {}), name: o.name || data.brand?.name, ...(o.logo ? { logo: `assets/${o.logo}` } : {}) };
  return html.slice(0, m.index) + m[1] + "\n" + JSON.stringify(data, null, 1) + "\n" + m[3] + html.slice(m.index + m[0].length);
}

export async function stagePromoCarrier(project: string, o: { name: string; logoFile: string | null; photos: { file: string; objectPosition?: string }[] }): Promise<boolean> {
  const { access, copyFile, mkdir, readFile, writeFile, cp } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const dir = join(project, PROMO_DIR);
  if (await access(join(dir, "index.html")).then(() => true, () => false)) return false;
  const starter = await readFile(join(project, "kit", "starters", "service-promo.html"), "utf8").catch(() => null);
  if (!starter) return false;
  await mkdir(join(dir, "assets"), { recursive: true });
  const staged: { file: string; focus?: string }[] = [];
  for (const p of o.photos.slice(0, 12)) {
    const ok = await copyFile(join(project, "brand", "photos", p.file), join(dir, "assets", p.file)).then(() => true, () => false);
    if (ok) staged.push({ file: p.file, ...(p.objectPosition ? { focus: p.objectPosition } : {}) });
  }
  let logo: string | null = null;
  if (o.logoFile && (await copyFile(join(project, "brand", o.logoFile), join(dir, "assets", o.logoFile)).then(() => true, () => false))) logo = o.logoFile;
  await cp(join(project, "kit", "fonts"), join(dir, "kit", "fonts"), { recursive: true }).catch(() => undefined);
  const file = join(dir, "index.html");
  await writeFile(file, stagedCarrier(starter, { name: o.name, logo, photos: staged }));
  // Dated in the past: until the agent writes its own copy into it, it is not this turn's composition, so a turn whose agent
  // died can never deliver the carrier's sample copy (prod 4 Dec: Maxteriors photos with another business's words, charged).
  const { utimes } = await import("node:fs/promises");
  await utimes(file, STAGED_MTIME, STAGED_MTIME).catch(() => undefined);
  return true;
}
