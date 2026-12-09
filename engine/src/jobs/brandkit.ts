// Download brand assets from storage into a job workDir and build the renderer's BrandKit.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ExtractionSchema, type Extraction } from "../../../src/lib/ads/contracts";
import type { BrandKit } from "../render/static/types";
import { withoutForeignSamples } from "../render/static/imagery";
import type { Storage } from "../storage/s3";
import { isBlankLogo, logoInk } from "./blank-logo";
import { transientReason } from "../providers/errors";

/**
 * A brand file that can't be fetched is skipped (renderers use the wordmark/other assets), but only when it is really
 * gone: a transient storage error (throttling, 5xx, network) is rethrown so the render retries instead of silently
 * delivering a paid ad without its logo, fonts or photos.
 */
export function skipUnlessTransient(e: unknown): null {
  if (transientReason(e)) throw e;
  return null;
}

function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/** Logo file QC rejected for the run (AdRun.extraction.rejectedLogoKey, set by qc.ts); a different (re-uploaded) logo is used again. */
export function rejectedLogoKey(extraction: unknown): string | null {
  const k = (extraction as { rejectedLogoKey?: unknown } | null)?.rejectedLogoKey;
  return typeof k === "string" && k ? k : null;
}

export async function buildBrandKit(
  storage: Storage,
  workDir: string,
  src: { extraction: unknown; profile: { name: string | null; colors: unknown; fonts: unknown; logoKey: string | null; assets: unknown } | null },
  wantedAssetKeys: string[],
): Promise<BrandKit> {
  const ex = ExtractionSchema.safeParse(src.extraction);
  const p = src.profile;
  const colors = p && asArray(p.colors).length ? asArray<Extraction["colors"][number]>(p.colors) : ex.success ? ex.data.colors : [];
  const fonts = p && asArray(p.fonts).length ? asArray<Extraction["fonts"][number]>(p.fonts) : ex.success ? ex.data.fonts : [];
  const assets = p && asArray(p.assets).length ? asArray<Extraction["assets"][number]>(p.assets) : ex.success ? ex.data.assets : [];
  const logoKey = p?.logoKey ?? (ex.success ? ex.data.logoKey : null);
  const dir = path.join(workDir, "brand");
  await mkdir(dir, { recursive: true });
  const fetchTo = async (key: string): Promise<string> => {
    const file = path.join(dir, key.replace(/[^A-Za-z0-9._-]/g, "_"));
    await writeFile(file, await storage.get(key));
    return file;
  };
  // A logo file QC could not find in this run's ads (illegible text, a site screenshot): the brand-name wordmark instead.
  const rawLogo = logoKey && logoKey !== rejectedLogoKey(src.extraction) ? await fetchTo(logoKey).catch(skipUnlessTransient) : null;
  // A placeholder app icon (solid plate, almost no mark) is worse than no logo: renderers use the brand-name wordmark.
  const logoPath = rawLogo && isBlankLogo(await logoInk(rawLogo)) ? null : rawLogo;
  // Spec'd assets first, then the rest (renderers may pick alternates), capped at 8.
  // Another brand's sample ad on this site (komendly.com /ads/samples/...) is never used as this brand's image.
  const order = withoutForeignSamples([...assets]).sort((a, b) => Number(wantedAssetKeys.includes(b.key)) - Number(wantedAssetKeys.includes(a.key))).slice(0, 8);
  const local: BrandKit["assets"] = [];
  for (const a of order) {
    const p2 = await fetchTo(a.key).catch(skipUnlessTransient);
    if (p2) local.push({ ...a, path: p2 });
  }
  const fontFiles: NonNullable<BrandKit["fontFiles"]> = [];
  for (const f of fonts) {
    if (f.sourceUrl?.startsWith("ws/")) {
      const fp = await fetchTo(f.sourceUrl).catch(skipUnlessTransient);
      if (fp) fontFiles.push({ family: f.family, role: f.role, path: fp });
    }
  }
  return {
    brandName: p?.name ?? (ex.success ? ex.data.brandName : "Brand"),
    colors,
    fonts,
    logoPath,
    assets: local,
    fontFiles,
  };
}
