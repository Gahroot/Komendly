// File names inside the ZIP and for "Save to phone": the ad's headline as a slug, in a folder by size. Pure (no imports).
import { ZIP_FOLDERS } from "./launch-guide";

/** "Fresh bread by 7am!" -> "fresh-bread-by-7am" (ASCII, max 50 chars; "" when nothing usable is left). */
export function headlineSlug(headline: string): string {
  return headline
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/, "");
}

/** The ZIP folder for a file: by size for pictures, "Videos" for video, the ratio itself for any other size. */
export function zipFolder(ratio: string, mime: string): string {
  if (mime.startsWith("video/")) return "Videos";
  return ZIP_FOLDERS.find((z) => z.ratio === ratio)?.folder ?? ratio.replace(":", "x");
}

/**
 * `<Folder>/<headline-slug>.<ext>`, unique inside `taken` (a second ad with the same headline gets -2, -3...). Ads whose
 * headline has no usable letters fall back to `ad-<number>`. `taken` is filled in.
 */
export function zipEntryName(input: { headline: string; ratio: string; mime: string; ext: string; adNumber: number }, taken: Set<string>): string {
  const folder = zipFolder(input.ratio, input.mime);
  const base = headlineSlug(input.headline) || `ad-${String(input.adNumber).padStart(2, "0")}`;
  let name = `${folder}/${base}.${input.ext}`;
  for (let n = 2; taken.has(name); n++) name = `${folder}/${base}-${n}.${input.ext}`;
  taken.add(name);
  return name;
}

/** A plain file name (no folder) for one picture saved to a phone: headline slug + size, e.g. "fresh-bread-by-7am-4x5.png". */
export function saveFileName(input: { headline: string; ratio: string; ext: string; adNumber: number }): string {
  const base = headlineSlug(input.headline) || `ad-${String(input.adNumber).padStart(2, "0")}`;
  return `${base}-${input.ratio.replace(":", "x")}.${input.ext}`;
}
