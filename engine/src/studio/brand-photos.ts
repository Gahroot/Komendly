// Ozzy Studio: copy the business's own website imagery (extracted by Ad Packs into BrandProfile.assets)
// into a project as ./brand/photos/ so videos show their real products, place and people.
import { mkdir, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { type BrandAsset, type Box, bakedText, imageTextStats, loadImageMeta } from "../render/static/imagery";
import type { Storage } from "../storage/s3";

export interface StoredAsset {
  key: string;
  sourceUrl: string;
  kind: string;
  width: number;
  height: number;
  hasFace: boolean;
  /** Normalised 0..1 face box, when the extractor measured one. */
  faceBox?: Box;
  alt?: string;
}

export interface BriefPhoto {
  file: string;
  kind: string;
  width: number;
  height: number;
  alt?: string;
  /** Saliency focal point (0..1) as CSS object-position, e.g. "42% 31%". */
  objectPosition?: string;
  hasFace?: boolean;
  /** A designed graphic with words in it (banner, flyer, ad): shown whole, never cropped or written over. */
  words?: boolean;
}

/** One ./brand/photos/manifest.json row: what the agent needs to frame a photo without over-zooming or bad crops. */
export interface PhotoManifestEntry {
  file: string;
  kind: string;
  width: number;
  height: number;
  aspect: number;
  focal: { x: number; y: number };
  objectPosition: string;
  hasFace: boolean;
  faceBox: Box | null;
  /** Largest on-screen size before it looks soft (2x natural). */
  maxDisplay: { width: number; height: number };
  alt?: string;
  words?: boolean;
}

export const MAX_BRAND_PHOTOS = 8;
const MIN_EDGE = 400;
const MAX_ASPECT = 3.2; // wider/taller than this is a banner/strip, not a usable photo
const MAX_BYTES = 8 * 1024 * 1024;
const KIND_RANK: Record<string, number> = { photo: 0, product: 1, screenshot: 2, illustration: 3, other: 4 };
const MAX_SCREENSHOTS = 2;

/** Parse BrandProfile.assets JSON defensively (it's user/extractor data). */
export function parseStoredAssets(raw: unknown): StoredAsset[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((a) => {
    if (!a || typeof a !== "object") return [];
    const o = a as Record<string, unknown>;
    if (typeof o.key !== "string" || typeof o.width !== "number" || typeof o.height !== "number") return [];
    const alt = typeof o.alt === "string" ? o.alt : typeof o.caption === "string" ? o.caption : undefined;
    const fb = o.faceBox as Record<string, unknown> | undefined;
    const faceBox = fb && ["x", "y", "width", "height"].every((k) => typeof fb[k] === "number") ? { x: fb.x as number, y: fb.y as number, width: fb.width as number, height: fb.height as number } : undefined;
    return [{
      key: o.key, sourceUrl: typeof o.sourceUrl === "string" ? o.sourceUrl : "", kind: typeof o.kind === "string" ? o.kind : "other",
      width: o.width, height: o.height, hasFace: o.hasFace === true, ...(faceBox ? { faceBox } : {}), ...(alt ? { alt: alt.slice(0, 120) } : {}),
    }];
  });
}

const dedupeId = (a: StoredAsset) => {
  const u = a.sourceUrl.split(/[?#]/)[0] ?? "";
  // Same file name at another size (srcset variants) counts as a duplicate.
  const base = (u.split("/").pop() ?? "").toLowerCase().replace(/[-_@]?\d{2,4}x\d{0,4}|[-_@]\d+w|@\dx/g, "");
  return base || a.key;
};

/**
 * Best real photos first: drop icons/logos, tiny (<400px long edge) and banner-shaped images and duplicates
 * (same key, same source URL or srcset variant); rank photo > product > screenshot > illustration > other,
 * then by pixel area, then key; at most 2 screenshots; cap 8.
 */
export function rankBrandPhotos(assets: StoredAsset[], logoKey: string | null, cap = MAX_BRAND_PHOTOS): StoredAsset[] {
  const ok = assets.filter((a) => {
    if (!(a.kind in KIND_RANK) || a.key === logoKey) return false;
    if (/logo|favicon|sprite|icon/i.test(a.sourceUrl.split(/[?#]/)[0] ?? "")) return false;
    const lo = Math.min(a.width, a.height);
    const hi = Math.max(a.width, a.height);
    return hi >= MIN_EDGE && lo > 0 && hi / lo <= MAX_ASPECT;
  });
  ok.sort((x, y) => (KIND_RANK[x.kind] ?? 9) - (KIND_RANK[y.kind] ?? 9) || y.width * y.height - x.width * x.height || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  const seen = new Set<string>();
  const out: StoredAsset[] = [];
  let shots = 0;
  for (const a of ok) {
    const id = dedupeId(a);
    if (seen.has(a.key) || seen.has(id)) continue;
    if (a.kind === "screenshot" && shots >= MAX_SCREENSHOTS) continue;
    seen.add(a.key);
    seen.add(id);
    if (a.kind === "screenshot") shots++;
    out.push(a);
    if (out.length >= cap) break;
  }
  return out;
}

/** photo-1.jpg, product-2.webp... (deterministic, numbered in rank order). */
export function photoFileName(a: StoredAsset, i: number): string {
  const ext = extname(a.key.split(/[?#]/)[0] ?? "").toLowerCase();
  return `${a.kind}-${i + 1}${/^\.(jpe?g|png|webp|avif|gif)$/.test(ext) ? ext : ".jpg"}`;
}

export function describePhoto(p: BriefPhoto): string {
  const frame = p.objectPosition ? `, aspect ${(p.width / p.height).toFixed(2)}, focus ${p.objectPosition}${p.hasFace ? ", has a face" : ""}` : "";
  if (p.words) return `./brand/photos/${p.file} (GRAPHIC WITH WORDS IN IT, ${p.width}x${p.height}, aspect ${(p.width / p.height).toFixed(2)}: show it whole in a box of its own shape or leave it out; never crop, punch into or write over it${p.alt ? `; "${p.alt}"` : ""})`;
  return `./brand/photos/${p.file} (${p.kind}, ${p.width}x${p.height}${frame}${p.alt ? `, "${p.alt}"` : ""})`;
}

const pct = (v: number) => `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%`;

/** Pure: a manifest row from measured size + focal point (a face box wins over saliency for the focus). */
export function manifestEntry(p: { file: string; kind: string; width: number; height: number; hasFace: boolean; faceBox: Box | null; focal: { x: number; y: number }; alt?: string }): PhotoManifestEntry {
  const f = p.faceBox ? { x: p.faceBox.x + p.faceBox.width / 2, y: p.faceBox.y + p.faceBox.height / 2 } : p.focal;
  const focal = { x: Math.round(f.x * 1000) / 1000, y: Math.round(f.y * 1000) / 1000 };
  return {
    file: p.file, kind: p.kind, width: p.width, height: p.height, aspect: Math.round((p.width / p.height) * 1000) / 1000,
    focal, objectPosition: `${pct(focal.x)} ${pct(focal.y)}`, hasFace: p.hasFace, faceBox: p.faceBox,
    maxDisplay: { width: Math.round(p.width * 2), height: Math.round(p.height * 2) }, ...(p.alt ? { alt: p.alt } : {}),
  };
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e: unknown) => { clearTimeout(t); reject(e); });
  });

/** Download the ranked photos in parallel into <project>/brand/photos. Never throws; failed images are skipped. */
export async function installBrandPhotos(o: {
  storage: Pick<Storage, "get">; project: string; assets: unknown; logoKey: string | null; timeoutMs?: number;
  onError?: (msg: string, key: string) => void;
}): Promise<BriefPhoto[]> {
  try {
    const picked = rankBrandPhotos(parseStoredAssets(o.assets), o.logoKey);
    if (!picked.length) return [];
    const dir = join(o.project, "brand", "photos");
    await mkdir(dir, { recursive: true });
    const manifest: Array<PhotoManifestEntry | undefined> = [];
    const res = await Promise.all(picked.map(async (a, i): Promise<BriefPhoto | null> => {
      try {
        const buf = await withTimeout(o.storage.get(a.key), o.timeoutMs ?? 8000);
        if (buf.length > MAX_BYTES || buf.length < 2048) return null;
        const file = photoFileName(a, i);
        await writeFile(join(dir, file), buf);
        // Real size + saliency focal point (same analysis as Ad Pack imagery); falls back to the stored size, centred.
        const meta = await loadImageMeta({ key: a.key, sourceUrl: a.sourceUrl, kind: a.kind, width: a.width, height: a.height, hasFace: a.hasFace, path: join(dir, file), ...(a.faceBox ? { faceBox: a.faceBox } : {}) } as BrandAsset & { faceBox?: Box }).catch(() => null);
        const m = manifestEntry({ file, kind: a.kind, width: meta?.width ?? a.width, height: meta?.height ?? a.height, hasFace: a.hasFace, faceBox: a.faceBox ?? null, focal: meta?.focal ?? { x: 0.5, y: 0.5 }, ...(a.alt ? { alt: a.alt } : {}) });
        const words = bakedText(await imageTextStats(join(dir, file)).catch(() => null));
        manifest[i] = words ? { ...m, words: true } : m;
        return { file, kind: a.kind, width: m.width, height: m.height, objectPosition: m.objectPosition, hasFace: a.hasFace, ...(a.alt ? { alt: a.alt } : {}), ...(words ? { words: true } : {}) };
      } catch (e) {
        o.onError?.(e instanceof Error ? e.message : String(e), a.key);
        return null;
      }
    }));
    // Real photos first, graphics with words in them last.
    const rows = manifest.filter((m): m is PhotoManifestEntry => m !== undefined).sort((a, b) => Number(!!a.words) - Number(!!b.words));
    if (rows.length) await writeFile(join(dir, "manifest.json"), `${JSON.stringify({ note: "Photos: fill the frame (cover crops and punch-ins are fine), object-position from objectPosition, keep faceBox and the subject in, never leave empty bands around a photo. Rows with words: true are graphics with words in them (banners, flyers, ads): show them whole in a box of their own aspect (object-fit: contain), never crop, punch into or put your own text over them, or leave them out.", photos: rows }, null, 2)}\n`);
    return res.filter((p): p is BriefPhoto => p !== null).sort((a, b) => Number(!!a.words) - Number(!!b.words));
  } catch (e) {
    o.onError?.(e instanceof Error ? e.message : String(e), "");
    return [];
  }
}
