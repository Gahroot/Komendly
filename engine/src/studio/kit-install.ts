// Ozzy Studio kit: ready-made illustrations, a starter composition, a palette helper and craft notes,
// staged into every project as ./kit/ so cheaper models compose polished parts instead of drawing from scratch.
import { copyFile, cp, lstat, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { VENDOR_DIR } from "../modules/ezmotion/fonts";
import { installBrandExtras } from "./brand-extras";
import { type BrandInput, writeBrandLook } from "./brand-tokens";

export const KIT_DIR = fileURLToPath(new URL("./kit/", import.meta.url));
/** Vendored OFL fonts the starters' @font-face rules point at (./kit/fonts/<file>). */
export const KIT_FONTS = ["fraunces/fraunces-normal.woff2", "fraunces/fraunces-italic.woff2", "bricolage-grotesque/bricolage-grotesque-normal.woff2", "host-grotesk/host-grotesk-normal.woff2",
  // starters/*.html
  "unbounded/unbounded-normal.woff2", "big-shoulders/big-shoulders-normal.woff2", "gloock/gloock-normal.woff2", "newsreader/newsreader-normal.woff2", "newsreader/newsreader-italic.woff2", "mona-sans/mona-sans-normal.woff2", "archivo/archivo-normal.woff2"] as const;

/** Lucide (ISC) icon package root: icons/*.svg (stroke="currentColor") + tags.json. */
export const LUCIDE_DIR = dirname(createRequire(import.meta.url).resolve("lucide-static/package.json"));

/** ./kit/icons/INDEX.txt: one "name: tag, tag" line per icon, sorted, so the agent can grep by trade (tooth, paw, car...). */
export function iconIndex(names: string[], tags: Record<string, string[]>): string {
  return `${[...names].sort().map((n) => `${n}${tags[n]?.length ? `: ${tags[n].join(", ")}` : ""}`).join("\n")}\n`;
}

let cachedIconsMeta: Promise<{ names: string[]; index: string }> | null = null;
function loadIconsMeta(): Promise<{ names: string[]; index: string }> {
  cachedIconsMeta ??= (async () => {
    const src = join(LUCIDE_DIR, "icons");
    const [entries, rawTags] = await Promise.all([readdir(src), readFile(join(LUCIDE_DIR, "tags.json"), "utf8")]);
    const names = entries.filter((f) => f.endsWith(".svg")).map((f) => f.slice(0, -4));
    const tags = JSON.parse(rawTags) as Record<string, string[]>;
    return { names, index: iconIndex(names, tags) };
  })().catch((e) => {
    cachedIconsMeta = null;
    throw e;
  });
  return cachedIconsMeta;
}

async function linkOrCopyFile(src: string, dest: string): Promise<void> {
  const existing = await lstat(dest).catch(() => null);
  if (existing) {
    if (existing.isSymbolicLink()) return;
    await rm(dest, { force: true });
  }
  try {
    await symlink(src, dest);
  } catch {
    await copyFile(src, dest);
  }
}

async function linkOrCopyDir(src: string, dest: string): Promise<void> {
  const existing = await lstat(dest).catch(() => null);
  if (existing) {
    if (existing.isSymbolicLink()) return;
    await rm(dest, { recursive: true, force: true });
  }
  try {
    await symlink(src, dest, "dir");
  } catch {
    await copyTree(src, dest);
  }
}

async function installIcons(dest: string): Promise<void> {
  const src = join(LUCIDE_DIR, "icons");
  await mkdir(dest, { recursive: true });
  const { names, index } = await loadIconsMeta();
  // Symlink individual SVGs (works across /app -> /data mounts, zero bytes copied).
  for (let i = 0; i < names.length; i += 512) {
    await Promise.all(names.slice(i, i + 512).map((n) => linkOrCopyFile(join(src, `${n}.svg`), join(dest, `${n}.svg`))));
  }
  await Promise.all([
    writeFile(join(dest, "INDEX.txt"), index),
    linkOrCopyFile(join(LUCIDE_DIR, "LICENSE"), join(dest, "LICENSE.txt")),
  ]);
}

/** Motion technique library (looks + seek-safe pieces that read look tokens): ./kit/library + ./kit/bin/library.mjs. */
export const LIBRARY_DIR = join(VENDOR_DIR, "library");

/** Copy every file under `src` to `dest` in parallel (fallback when symlinks are unavailable). */
async function copyTree(src: string, dest: string): Promise<void> {
  const files = (await readdir(src, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => relative(src, join(e.parentPath, e.name)));
  await Promise.all([...new Set(files.map((f) => dirname(f)))].map((d) => mkdir(join(dest, d), { recursive: true })));
  for (let i = 0; i < files.length; i += 256) await Promise.all(files.slice(i, i + 256).map((f) => copyFile(join(src, f), join(dest, f))));
}

async function linkTree(src: string, dest: string): Promise<void> {
  const files = (await readdir(src, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => relative(src, join(e.parentPath, e.name)));
  await Promise.all([...new Set(files.map((f) => dirname(f)))].map((d) => mkdir(join(dest, d), { recursive: true })));
  for (let i = 0; i < files.length; i += 256) await Promise.all(files.slice(i, i + 256).map((f) => linkOrCopyFile(join(src, f), join(dest, f))));
}

/**
 * Copy (or refresh) ./kit into a project. Overwrites kit files only; the agent's own files are untouched.
 * Immutable vendor libraries (music, sfx, library, fonts, icons) are symlinked so turns don't re-copy ~94 MB.
 * With a brand, also writes ./brand/look.css (.look-brand tokens) for `node kit/bin/library.mjs look . brand`.
 * Brands with art in this repo (Komendly's Ozzy + mark, by site or by name in `userText`) get it in ./brand/extras/.
 */
export async function installStudioKit(project: string, brand?: (BrandInput & { url?: string | null }) | null, userText = ""): Promise<void> {
  const dest = join(project, "kit");
  await cp(KIT_DIR, dest, { recursive: true, force: true });
  await mkdir(join(dest, "fonts"), { recursive: true });
  await mkdir(join(dest, "bin"), { recursive: true });
  await Promise.all([
    // Music + sound effects maker (offline, no licensing questions): node kit/bin/score-synth.mjs score.json audio/
    copyFile(join(VENDOR_DIR, "bin", "score-synth.mjs"), join(dest, "bin", "score-synth.mjs")),
    ...["reference-study.mjs", "motion-check.mjs", "media-binaries.mjs"].map((f) => copyFile(join(VENDOR_DIR, "bin", f), join(dest, "bin", f))),
    ...KIT_FONTS.map((f) => linkOrCopyFile(join(VENDOR_DIR, "fonts", f), join(dest, "fonts", f.split("/").pop() ?? f))),
    installIcons(join(dest, "icons")),
    // Technique library: node kit/bin/library.mjs search|show|look|add|kit (fonts for looks come from ./kit/fonts/<family>/).
    linkOrCopyDir(LIBRARY_DIR, join(dest, "library")),
    copyFile(join(VENDOR_DIR, "bin", "library.mjs"), join(dest, "bin", "library.mjs")),
    // Licensed music library (CC-BY tracks, credits in tracks.json): node kit/bin/music.mjs search|use
    linkOrCopyDir(join(VENDOR_DIR, "music"), join(dest, "music")),
    // Recorded CC0 sound-effects library (manifest.json): score-synth.mjs plays kit/sfx samples per cue family
    linkOrCopyDir(join(VENDOR_DIR, "sfx"), join(dest, "sfx")).catch(() => {}), // optional: never break a turn over sound effects
    copyFile(join(VENDOR_DIR, "bin", "music.mjs"), join(dest, "bin", "music.mjs")),
    linkTree(join(VENDOR_DIR, "fonts"), join(dest, "fonts")),
    ...(brand ? [writeBrandLook(project, brand)] : []),
    installBrandExtras(project, brand?.url, userText),
  ]);
}
