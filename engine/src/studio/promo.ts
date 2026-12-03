// Ozzy Studio: a promo for a photo-rich business is built from the designed carrier kit/starters/service-promo.html
// (full-bleed hook with a letter-built hero word, photo tiles with a word swap, split counter, checklist card, map pin, iris
// into the end card), not from a concept that frames small photos in panels. Like the testimonial path, no concept or brand
// world is written for these turns: the brand's colours, fonts, photos and logo go into the carrier and the agent remixes it.
import { DESIGN_STANDARD, MOTION_STANDARD, SOUND_STANDARD } from "./look-rules";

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
  return PROMO_WORDS.test(text) && !NOT_PHOTO_LED.test(text);
}

export function promoBrief(): string {
  return [
    "",
    "## This is a photo-led promo: build it from the designed carrier kit/starters/service-promo.html",
    "- Their real photos are the material. Do NOT frame small photos in panels or cards with a centred caption (that reads as a slideshow, the one thing the owner hates). The carrier fills the whole 9:16 frame: a full-bleed hook with a fast push-in and a huge letter-built hero word, photo tiles that slide in while a hero word swaps, a split counter, a checklist card over a photo, a map pin with area chips, an iris into the end card. Every scene has a designed transition and a beat every ~0.8 s.",
    "- Do NOT ask the user anything: the request is complete. Decide it yourself: vertical 9:16 for the length they gave, music yes (a real library track that fits the business), which of their real photos to use, the call to action from their site (a free quote / estimate / consultation / call). Start building straight away.",
    "- Setup: `mkdir -p promo/assets promo/kit && cp kit/starters/service-promo.html promo/index.html && cp -r kit/fonts promo/kit/`. Copy the photos you choose from ./brand/photos into promo/assets (look at them and ./brand/photos/manifest.json: the sharpest and most striking for the hook and checklist, a different photo in every scene, focus \"x% y%\" on the subject) and their logo (the version that reads on the end card) as assets/logo.png. Music: `node kit/bin/music.mjs search <mood and business words> --seconds 15` then `use <id> promo/assets` and point the <audio> at it.",
    "- Fill the DATA block and :root: their real name, services, offer and call to action; colours and fonts from ./brand (the brand's own palette only; --accent is its most vivid colour, --ink a deep near-black, never a muddy grey; their photos stay in full colour, never greyscale; keep the carrier's structure, not its sample colours). The end card's \"theme\" follows their website: \"dark\" when the site lives on black or a deep ink (most night-time trades, premium brands), \"light\" otherwise; its dur stays 2-2.5 s (a 4 s hold reads as dead air). Use only facts that are in their brand profile or website (a rating, review count, years or service areas only if real): drop the counter or map scene when you have no real numbers or places, never invent one. Remix freely: reorder, repeat or drop scenes, change each scene's \"in\" transition, add your own shapes, wipes and type moves, lift one builder into a design of your own. The bar is a professional motion designer's edit, not a template filled in.",
    "- Look before you finish: contact sheet of the whole video next to kit/exemplars/promo-9x16.jpg; fix anything that is smaller, flatter or slower than the exemplar, any empty band, any text near an edge.",
    `Sound standard:\n${SOUND_STANDARD.join("\n")}`,
    `Motion standard:\n${MOTION_STANDARD.join("\n")}`,
    `Design standard:\n${DESIGN_STANDARD.join("\n")}`,
    "",
  ].join("\n");
}
