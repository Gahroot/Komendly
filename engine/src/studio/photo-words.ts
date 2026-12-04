// Ozzy Studio: which of the brand's website pictures are designed graphics with words in them (an ad, flyer, banner, title card,
// page capture) rather than photos. Those can't be cropped, punched into or written over without cutting or fighting their words
// (owner, 4 Dec 2026: "What's the Best Carpet Cleaning Method for PET OWNERS" cut into strips, our headline over a finished ad).
// The pixel heuristic (bakedText) only catches flat banners, so one small vision call looks at the set; either one marks it.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { structured } from "../providers/structured";
import type { AIProvider, UsageMeter } from "../providers/types";
import type { BriefPhoto } from "./brand-photos";

const Out = z.object({ words: z.array(z.number().int()).max(16).describe("0-based numbers of the pictures that are designed graphics with words in them") });

export const PHOTO_WORDS_SYSTEM = "You sort a business's website pictures. For each numbered picture decide: is it a DESIGNED GRAPHIC with words in it (an ad, flyer, banner, social post, title card, infographic, screenshot of a web page or app, a photo with a headline or button laid over it), or a PHOTO (a real scene: people, work, places, products) where any words are only physically in the scene (a sign, van lettering, a shirt, packaging) or a small corner logo/watermark? Return the numbers of the designed graphics with words only.";

/** Pure: the brief rows with words marked (vision verdict OR the pixel heuristic already set), real photos first. */
export function withWords(photos: BriefPhoto[], marked: ReadonlySet<string>): BriefPhoto[] {
  return photos.map((p) => (marked.has(p.file) || p.words ? { ...p, words: true } : p)).sort((a, b) => Number(!!a.words) - Number(!!b.words));
}

/** Marks graphics with words among ./brand/photos (brief rows + manifest.json). Never throws: on any failure the rows come back as they were. */
export async function markPhotoWords(o: { provider: AIProvider; project: string; photos: BriefPhoto[]; usage: UsageMeter[]; signal?: AbortSignal }): Promise<{ photos: BriefPhoto[]; marked: string[] }> {
  if (!o.photos.length) return { photos: o.photos, marked: [] };
  try {
    const dir = join(o.project, "brand", "photos");
    const thumbs = await Promise.all(o.photos.map((p) => sharp(join(dir, p.file), { failOn: "none" }).rotate().resize(448, 448, { fit: "inside" }).jpeg({ quality: 72 }).toBuffer()));
    const r = await structured(o.provider, Out, {
      system: PHOTO_WORDS_SYSTEM,
      prompt: `${o.photos.length} pictures follow, numbered 0 to ${o.photos.length - 1} in order.`,
      images: thumbs.map((b) => ({ mediaType: "image/jpeg" as const, base64: b.toString("base64") })),
      reasoning: "low",
      ...(o.signal ? { signal: o.signal } : {}),
    }, o.usage);
    const marked = new Set(r.words.filter((i) => i >= 0 && i < o.photos.length).map((i) => o.photos[i]!.file));
    const photos = withWords(o.photos, marked);
    const mf = join(dir, "manifest.json");
    const m = JSON.parse(await readFile(mf, "utf8").catch(() => "null")) as { photos?: Array<{ file: string; words?: boolean }> } | null;
    if (m?.photos) {
      m.photos = m.photos.map((row) => (marked.has(row.file) ? { ...row, words: true } : row)).sort((a, b) => Number(!!a.words) - Number(!!b.words));
      await writeFile(mf, `${JSON.stringify(m, null, 2)}\n`);
    }
    return { photos, marked: [...marked] };
  } catch {
    return { photos: o.photos, marked: [] };
  }
}

/** File names of ./brand/photos rows marked as graphics with words (for the frame check, which sees copies under other folders). */
export async function wordsFiles(project: string): Promise<Set<string>> {
  const m = JSON.parse(await readFile(join(project, "brand", "photos", "manifest.json"), "utf8").catch(() => "null")) as { photos?: Array<{ file: string; words?: boolean }> } | null;
  return new Set((m?.photos ?? []).filter((r) => r.words).map((r) => r.file));
}
