// Ozzy Studio: extra brand assets that live in this repo (not on the brand's website), installed into a project's
// ./brand/extras/ for the brands they belong to. Data-driven: add a row to BRAND_EXTRAS for another brand.
import { copyFile, mkdir } from "node:fs/promises";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Repo-root public/ (the engine image COPYs public/brand/ to the same relative place). */
export const PUBLIC_DIR = fileURLToPath(new URL("../../../public/", import.meta.url));

export interface BrandExtra {
  /** Brand website hosts (subdomains and www. match too). */
  hosts: string[];
  /** Words in the user's request that also pick this brand ("komendly ozzy branding"). */
  words: RegExp;
  /** Folder under public/. */
  dir: string;
  /** Files to install from it. */
  files: RegExp;
  /** One line for the brief: what these are and how to use them. */
  note: string;
}

export const BRAND_EXTRAS: BrandExtra[] = [
  {
    hosts: ["komendly.com"],
    words: /\b(komendly|ozzy)\b.{0,40}\b(ozzy|brand|branding|mascot|logo|end card)\b/i,
    dir: "brand",
    files: /^(ozzy-[a-z0-9-]+(@\d)?\.png|komendly-mark(-\d+)?\.(svg|png))$/i,
    note: "Komendly's own art: Ozzy, the mascot, in poses named by mood (ozzy-<pose>-<mood>.png, transparent PNGs), and the Komendly mark (komendly-mark.svg, PNGs at 64-512 px). Use Ozzy as the guide who reacts through the video and on the end card; use the real mark, never a redrawn one.",
  },
];

/** Pure: host of a URL or bare domain, lower-case, without www. */
export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Pure: the extras for a brand URL (host or subdomain match) or asked for by name ("use komendly ozzy branding"). */
export function brandExtrasFor(url: string | null | undefined, userText = "", table: BrandExtra[] = BRAND_EXTRAS): BrandExtra[] {
  const host = hostOf(url);
  return table.filter((e) => (host && e.hosts.some((h) => host === h || host.endsWith(`.${h}`))) || e.words.test(userText));
}

/** The file names an extra installs (sorted; empty when its folder is missing). */
export function extraFiles(e: BrandExtra, publicDir: string = PUBLIC_DIR): string[] {
  try {
    return readdirSync(join(publicDir, e.dir)).filter((f) => e.files.test(f)).sort();
  } catch {
    return [];
  }
}

/** Brief lines listing the installed extras (./brand/extras/...). */
export function brandExtraLines(url: string | null | undefined, userText = "", publicDir: string = PUBLIC_DIR): string[] {
  return brandExtrasFor(url, userText).flatMap((e) => {
    const files = extraFiles(e, publicDir);
    return files.length ? [`- ${e.note}`, `  - In ./brand/extras/: ${files.join(", ")}`] : [];
  });
}

/** Copy the brand's extras into <project>/brand/extras/. Returns the installed file names. */
export async function installBrandExtras(project: string, url: string | null | undefined, userText = "", publicDir: string = PUBLIC_DIR): Promise<string[]> {
  const dest = join(project, "brand", "extras");
  const done: string[] = [];
  for (const e of brandExtrasFor(url, userText)) {
    const files = extraFiles(e, publicDir);
    if (!files.length) continue;
    await mkdir(dest, { recursive: true });
    await Promise.all(files.map((f) => copyFile(join(publicDir, e.dir, f), join(dest, f))));
    done.push(...files);
  }
  return done;
}
