// Ozzy Studio: testimonial ads from an uploaded talking clip. Detection (skip the concept + brand world, which fight the
// starter), what the user asked for (variants x ratios) and the brief that sends the agent to kit/bin/testimonial.mjs.
export interface ClipUpload { kind: string; reference?: boolean; durationSec: number | null; hasAudio?: boolean | null }

const TESTIMONIAL = /testimonial|in (?:his|her|their) own words|customer (?:video|clip|story|review)|review video|\bugc\b|talking head|(?:he|she|they) (?:says?|said)|captions?|lower[- ]third|filler words/i;
const AD = /\bads?\b|advert|commercial|promo|\breels?\b|meta ads|tiktok|facebook|instagram/i;
const FROM_CLIP = /\bclip\b|footage|\.mp4|\.mov|this video|the video|uploaded|his face|her face/i;

/** Pure: does this turn make a testimonial/ad from an uploaded clip with sound (a person talking)? */
export function isTestimonialTurn(text: string, uploads: readonly ClipUpload[]): boolean {
  const talking = uploads.some((u) => u.kind === "video" && !u.reference && u.hasAudio !== false && (u.durationSec ?? 0) >= 3);
  if (!talking) return false;
  return TESTIMONIAL.test(text) || (AD.test(text) && FROM_CLIP.test(text));
}

/** Pure: the ratios asked for (9:16 when none is named). */
export function requestedRatios(text: string): string[] {
  const out = new Set<string>();
  if (/9\s*[:x/]\s*16|vertical|portrait|stories|\breels?\b/i.test(text)) out.add("9:16");
  if (/16\s*[:x/]\s*9|landscape|horizontal|widescreen|youtube/i.test(text)) out.add("16:9");
  return out.size ? [...out] : ["9:16"];
}

/** Pure: the variants asked for: A (raw clip + captions + lower third + end card) and/or B (framed). Default: B. */
export function requestedVariants(text: string): Array<"a" | "b"> {
  const a = /(?:^|\n|\s)A\s*[:)–—-]\s|\b(?:version|variant|option|cut)\s+A\b|\bA\s*\/\s*B\b|\bA and B\b/.test(text);
  const b = /(?:^|\n|\s)B\s*[:)–—-]\s|\b(?:version|variant|option|cut)\s+B\b|\bA\s*\/\s*B\b|\bA and B\b/.test(text);
  return a && b ? ["a", "b"] : a ? ["a"] : ["b"];
}

/** Pure: which (variant, ratio) pairs no declared deliverable covers, e.g. ["A 16:9"]. Variant from label/folder (ad-a, "A:", "version A"). */
export function missingDeliverables(variants: readonly string[], ratios: readonly string[], declared: ReadonlyArray<{ composition?: string | null; label?: string | null; ratio?: string | null }>): string[] {
  const variantOf = (d: { composition?: string | null; label?: string | null }) => {
    const s = `${d.composition ?? ""} ${d.label ?? ""}`;
    const m = /(?:^|[\s/_-])(?:ad|variant|version|v)?[-_ ]?([ab])(?=$|[\s/_:·-])/i.exec(s) ?? /\b([AB])\s*[:—–-]/.exec(s);
    return m ? m[1]!.toLowerCase() : null;
  };
  const ratioOf = (d: { composition?: string | null; ratio?: string | null }) => d.ratio ?? /(\d+)x(\d+)/.exec(d.composition ?? "")?.slice(1).join(":") ?? null;
  const out: string[] = [];
  for (const v of variants) for (const r of ratios) {
    const hit = declared.some((d) => ratioOf(d) === r && (variants.length === 1 || variantOf(d) === v));
    if (!hit) out.push(`${v.toUpperCase()} ${r}`);
  }
  return out;
}

/** studio.md section for a testimonial turn: a short, numbered workflow (look before changing; change words, not the
 * starter) plus restraint, because Sol otherwise redesigns the proven starter before looking at it. */
export function testimonialBrief(o: { variants: readonly string[]; ratios: readonly string[] }): string {
  const list = o.variants.flatMap((v) => o.ratios.map((r) => `${v.toUpperCase()} ${r}`)).join(", ");
  const hero = o.variants.includes("b") ? `B ${o.ratios.includes("9:16") ? "9:16" : o.ratios[0]}` : `A ${o.ratios[0]}`;
  return [
    "",
    "## This is a testimonial ad from their talking clip: build it with kit/bin/testimonial.mjs",
    `- Deliver every requested variant and ratio: ${list}. One composition folder each (ad-a/9x16, ad-b/16x9, ...). ./deliverables.json lists all of them at every step: the tool merges into it; never rewrite it to fewer.`,
    "- Variant A = the raw clip (fillers and pauses cut) with word captions, a lower-third name plate and the end card (no hook, no bridge). Variant B = hook over the face, tight testimonial with captions and pops, the bridge (website typed in, their real ads fanning out, the offer) and the end card.",
    "- A hook written as an example in the request (for instance \"Roofer closed $5,000 in 24 hours\") shows the pattern, not the words: say THEIR actual trade, taken from their brand profile, website and what they say in the clip (an exterior lighting company is a \"lighting installer\", never a roofer). Keep the real result and timeframe they state.",
    "- Work in this order:",
    "  1. Words: take them from the user's message when given, exactly: the line B opens on (`start`), the hook over the face, the words that pop (`pops`), the bridge lines, the CTA and URL, the person's name, website and town. Otherwise choose them from the transcript (work/<clip>.words.json): the hook = result + who + timeframe, pops = the numbers they say. Write ./work/testimonial.json (the format is at the top of kit/bin/testimonial.mjs).",
    "  2. Design: write ./design.md in a few lines: the hook's tiers (kicker / main line / the accent words), which spoken words pop, each bridge line with its one emphasised word, the end card's tiers. Only what the user asked for; the director checks the video against it.",
    "  3. Build: `node kit/bin/testimonial.mjs work/testimonial.json`. It transcribes, cuts fillers and pauses, opens B mid-story on the start line, fills kit/starters/testimonial-clip.html (captions, pops, hook, name plate, bridge, end card, music) and writes ./deliverables.json. You write the words; the tool does the craft.",
    `  4. Look before you change anything: \`hf snapshot\` ${hero} at the hook, a pop, the bridge and the end card, and open kit/exemplars/testimonial-9x16.jpg (testimonial-16x9.jpg for 16:9): the bar this starter reaches when it's filled well. Compare hierarchy, emphasis and spacing.`,
    "  5. Fix only what you saw: change the spec and re-run the tool, or edit DATA and the :root block in index.html. Then snapshot the other videos once.",
    "- Keep the story: \"start on <line>\" means B OPENS on that line, and the rest of what they said (including lines that came before it in the clip) follows it; only greetings, um/so warm-ups and pauses are cut. The user's timeline is the spec: if they give the testimonial e.g. 3-15s, the cut talking part must fill about that long. Use testimonial.mjs for the cut (not cut.mjs by hand): it keeps the story and warns when a cut is too short.",
    "- Restraint: the starter already carries the hierarchy (hook tiers, one caption line, one pop at a time, name plate, bridge, end card). Don't add elements it doesn't have (badges, chips, stat or quote boxes, extra labels or mascots, frozen frames): over the face the captions and pops are the design and anything else competes with them. If you're writing !important rules, new tweens or moving the beats, you're redesigning the starter: change the words, timings and sizes in DATA instead.",
    "- Bridge ad cards: use the real ads listed under \"Real ads of the businesses in this video\" (./content/<host>/), never mock cards. End card: the advertised brand's logo (./brand or ./brand/extras) and its mascot when there is one (mascot.files, pixel: true for pixel art; world \"pixel\" then).",
    "- Skip new-video.mjs, ./concept.md and the brand world for this video.",
    "",
  ].join("\n");
}

/** Pure: the composition the director reviews: the framed tall cut when there is one (the hero of a testimonial
 * set), else the first declared composition; null when none is declared. */
export function heroComposition(declared: ReadonlyArray<{ composition?: string | null; label?: string | null; ratio?: string | null }>): string | null {
  const comps = declared.filter((d) => d.composition);
  const variant = (d: { composition?: string | null; label?: string | null }) => /(?:^|[\s/_-])(?:ad|variant|version|v)?[-_ ]?b(?=$|[\s/_:·-])/i.test(`${d.composition ?? ""} ${d.label ?? ""}`);
  const tall = (d: { composition?: string | null; ratio?: string | null }) => d.ratio === "9:16" || /9x16/.test(d.composition ?? "");
  return (comps.find((d) => variant(d) && tall(d)) ?? comps.find(variant) ?? comps.find(tall) ?? comps[0])?.composition ?? null;
}

/** The turn-prompt note for a testimonial turn. */
export function testimonialTurnNote(o: { variants: readonly string[]; ratios: readonly string[] }): string {
  const list = o.variants.flatMap((v) => o.ratios.map((r) => `${v.toUpperCase()} ${r}`)).join(", ");
  return `This is a testimonial ad from their clip: build every requested variant and ratio (${list}) with kit/bin/testimonial.mjs, following the numbered steps under "testimonial ad" in ./studio.md (words, design.md, build, look next to kit/exemplars, fix only what you saw); keep all of them in ./deliverables.json.`;
}

/** Pure: the shrink guard. When `now` no longer covers a requested (variant, ratio) that an earlier declaration
 * (`prev`, filtered to folders that still exist) covered, put those earlier entries back. `restored` lists their labels. */
export function restoreDeliverables<T extends { composition?: string | null; file?: string | null; label?: string | null; ratio?: string | null }>(variants: readonly string[], ratios: readonly string[], prev: readonly T[], now: readonly T[]): { list: T[]; restored: string[] } {
  const key = (d: T) => d.composition ?? d.file ?? "";
  const list = [...now];
  const restored: string[] = [];
  for (const d of prev) {
    if (list.some((n) => key(n) === key(d))) continue;
    const before = missingDeliverables(variants, ratios, list).length;
    if (before && missingDeliverables(variants, ratios, [...list, d]).length < before) { list.push(d); restored.push(d.label ?? key(d)); }
  }
  return { list, restored };
}

/** Pure: the user explicitly asked for a short cut ("under 15 seconds", "10-second", "short version"): only then may a testimonial keep less than the story. */
export function wantsShortCut(text: string): boolean {
  const t = text.toLowerCase();
  // Total length only ("10-second version", "under 12 seconds", "about 8s long"); timeline marks like "0-3s" or "3s" don't count.
  const secs = [
    ...[...t.matchAll(/(\d{1,2})\s*-?\s*(?:sec|secs|second|seconds)\s+(?:video|version|ad|cut|clip|edit|spot|reel)/g)],
    ...[...t.matchAll(/(?:under|max|maximum|at most|no longer than|about|around|only|just)\s+(\d{1,2})\s*(?:s|sec|secs|seconds?)\b/g)],
  ].map((m) => Number(m[1]));
  return /\b(short version|shorter|keep it short|super short|very short)\b/.test(t) || secs.some((n) => n > 0 && n <= 12);
}
