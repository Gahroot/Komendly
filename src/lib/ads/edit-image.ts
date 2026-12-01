// Validates and cleans a photo the customer uploads for an ad edit. Server only (sharp).
// Accepts real JPEG/PNG/WebP files only (by their contents, never the name or the browser's claim): no SVG, GIF or HEIC.
// Output is always re-encoded: EXIF/GPS and other metadata dropped, rotated upright, longest side capped.
import sharp, { type Metadata } from "sharp";
import { AdsHttpError } from "./workspace";
import { EDIT_IMAGE_LIMITS } from "./edit-view";

const OUT = {
  jpeg: { mime: "image/jpeg", ext: "jpg" },
  png: { mime: "image/png", ext: "png" },
  webp: { mime: "image/webp", ext: "webp" },
} as const;
type Fmt = keyof typeof OUT;

export interface CleanImage {
  bytes: Buffer;
  mime: string;
  ext: string;
  width: number;
  height: number;
}

const NOT_AN_IMAGE = "That file isn't a picture we can use. Upload a JPG, PNG or WebP photo.";

/** Check + clean one uploaded image. Throws AdsHttpError (413/415/422) with plain words. */
export async function cleanEditImage(input: Buffer): Promise<CleanImage> {
  if (input.length === 0) throw new AdsHttpError(415, "not_an_image", NOT_AN_IMAGE);
  if (input.length > EDIT_IMAGE_LIMITS.maxBytes) throw new AdsHttpError(413, "too_large", `That photo is too big. Keep it under ${EDIT_IMAGE_LIMITS.maxBytes / (1024 * 1024)} MB.`);
  let meta: Metadata;
  try {
    // limitInputPixels guards against small files that unpack into enormous images.
    meta = await sharp(input, { limitInputPixels: 80_000_000, failOn: "error" }).metadata();
  } catch {
    throw new AdsHttpError(415, "not_an_image", NOT_AN_IMAGE);
  }
  const format = meta.format as string | undefined;
  if (format !== "jpeg" && format !== "png" && format !== "webp") throw new AdsHttpError(415, "unsupported_type", NOT_AN_IMAGE);
  const fmt: Fmt = format;
  // EXIF orientation 5-8 means the stored width/height are swapped relative to how the photo is shown.
  const turned = (meta.orientation ?? 1) >= 5;
  const w = (turned ? meta.height : meta.width) ?? 0;
  const h = (turned ? meta.width : meta.height) ?? 0;
  if (Math.min(w, h) < EDIT_IMAGE_LIMITS.minShortSide) {
    throw new AdsHttpError(422, "too_small", `That photo is too small. Use one that's at least ${EDIT_IMAGE_LIMITS.minShortSide} pixels on its shorter side.`);
  }
  try {
    // rotate() applies the EXIF orientation; output carries no metadata unless withMetadata() is called (we never call it).
    const pipeline = sharp(input, { limitInputPixels: 80_000_000, failOn: "error" })
      .rotate()
      .resize({ width: EDIT_IMAGE_LIMITS.maxLongSide, height: EDIT_IMAGE_LIMITS.maxLongSide, fit: "inside", withoutEnlargement: true });
    const encoded = fmt === "jpeg" ? pipeline.jpeg({ quality: 88 }) : fmt === "png" ? pipeline.png() : pipeline.webp({ quality: 88 });
    const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
    return { bytes: data, mime: OUT[fmt].mime, ext: OUT[fmt].ext, width: info.width, height: info.height };
  } catch {
    throw new AdsHttpError(415, "not_an_image", NOT_AN_IMAGE);
  }
}
