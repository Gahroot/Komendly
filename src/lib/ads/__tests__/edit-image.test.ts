// Photo upload cleaning for the ad editor: only real JPEG/PNG/WebP, big enough, small enough, and re-encoded without metadata.
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { cleanEditImage } from "../edit-image";
import { EDIT_IMAGE_LIMITS } from "../edit-view";
import { AdsHttpError } from "../workspace";

const solid = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 40, b: 40 } } });
const refusal = async (input: Buffer): Promise<AdsHttpError> => {
  try {
    await cleanEditImage(input);
  } catch (e) {
    if (e instanceof AdsHttpError) return e;
    throw e;
  }
  throw new Error("expected a refusal");
};

describe("cleanEditImage: what it refuses", () => {
  it("empty and non-image bytes (415)", async () => {
    expect(await refusal(Buffer.alloc(0))).toMatchObject({ status: 415, code: "not_an_image" });
    expect(await refusal(Buffer.from("hello, this is plain text"))).toMatchObject({ status: 415, code: "not_an_image" });
    expect(await refusal(Buffer.from("%PDF-1.7 not a picture"))).toMatchObject({ status: 415 });
  });

  it("SVG is refused even when it is a valid, large picture (it can carry scripts)", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><script>alert(1)</script><rect width="1200" height="1200" fill="red"/></svg>');
    expect(await refusal(svg)).toMatchObject({ status: 415 });
  });

  it("GIF is refused (only JPEG, PNG and WebP)", async () => {
    const gif = await solid(800, 800).gif().toBuffer();
    expect(await refusal(gif)).toMatchObject({ status: 415, code: "unsupported_type" });
  });

  it("a name or claim can't make a non-image pass: only the bytes count", async () => {
    // a real PNG stays fine whatever it is called; text called photo.jpg never does (the function never sees a name)
    const png = await solid(500, 500).png().toBuffer();
    await expect(cleanEditImage(png)).resolves.toMatchObject({ mime: "image/png" });
    expect(await refusal(Buffer.from("GIF89a-but-not-really"))).toMatchObject({ status: 415 });
  });

  it("too small: the short side must be at least 400 px (399 refused, 400 accepted)", async () => {
    expect(EDIT_IMAGE_LIMITS.minShortSide).toBe(400);
    expect(await refusal(await solid(399, 2000).jpeg().toBuffer())).toMatchObject({ status: 422, code: "too_small" });
    expect(await refusal(await solid(2000, 399).png().toBuffer())).toMatchObject({ status: 422, code: "too_small" });
    await expect(cleanEditImage(await solid(400, 2000).jpeg().toBuffer())).resolves.toMatchObject({ width: 400, height: 2000 });
  });

  it("too small is judged as the photo is SHOWN: a sideways-stored phone photo uses its rotated size", async () => {
    // stored 900x300 with "rotate 90" = shown 300x900: short side 300 -> refused
    const sideways = await solid(900, 300).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    expect(await refusal(sideways)).toMatchObject({ status: 422, code: "too_small" });
  });

  it("too big: over 8 MB is refused before it is decoded (413); 8 MB exactly is not refused for size", async () => {
    expect(EDIT_IMAGE_LIMITS.maxBytes).toBe(8 * 1024 * 1024);
    expect(await refusal(Buffer.alloc(EDIT_IMAGE_LIMITS.maxBytes + 1, 1))).toMatchObject({ status: 413, code: "too_large" });
    expect((await refusal(Buffer.alloc(EDIT_IMAGE_LIMITS.maxBytes, 1))).status).toBe(415); // not an image, but not "too big"
  });

  it("a tiny file that unpacks into a huge picture is refused (pixel cap), not decoded", async () => {
    const bomb = await sharp({ create: { width: 10000, height: 9000, channels: 3, background: "#000" } }).png({ compressionLevel: 9 }).toBuffer();
    expect(bomb.length).toBeLessThan(EDIT_IMAGE_LIMITS.maxBytes);
    expect(await refusal(bomb)).toMatchObject({ status: 415 });
  });
});

describe("cleanEditImage: what it returns", () => {
  it("strips EXIF (camera, GPS, description) and re-encodes", async () => {
    const withExif = await solid(900, 700).jpeg({ quality: 95 }).withExif({ IFD0: { Copyright: "Secret Studio", ImageDescription: "my home address" }, IFD3: { GPSLatitudeRef: "N", GPSLongitudeRef: "E" } }).toBuffer();
    expect(withExif.includes(Buffer.from("my home address"))).toBe(true); // the input really carries it
    const out = await cleanEditImage(withExif);
    expect(out.mime).toBe("image/jpeg");
    expect(out.ext).toBe("jpg");
    expect(out.bytes.equals(withExif)).toBe(false); // re-encoded, not passed through
    expect(out.bytes.includes(Buffer.from("my home address"))).toBe(false);
    expect(out.bytes.includes(Buffer.from("Secret Studio"))).toBe(false);
    const meta = await sharp(out.bytes).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(meta).toMatchObject({ format: "jpeg", width: 900, height: 700 });
  });

  it("rotates a sideways photo upright and drops the orientation tag", async () => {
    // Stored 800x500 and tagged "rotate 90 clockwise": people see 500x800. Left half red, right half blue.
    const raw = await sharp({ create: { width: 800, height: 500, channels: 3, background: { r: 255, g: 0, b: 0 } } })
      .composite([{ input: await sharp({ create: { width: 400, height: 500, channels: 3, background: { r: 0, g: 0, b: 255 } } }).png().toBuffer(), left: 400, top: 0 }])
      .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect((await sharp(raw).metadata()).orientation).toBe(6);
    const out = await cleanEditImage(raw);
    expect(out).toMatchObject({ width: 500, height: 800 });
    const meta = await sharp(out.bytes).metadata();
    expect(meta.orientation === undefined || meta.orientation === 1).toBe(true);
    expect(meta).toMatchObject({ width: 500, height: 800 });
    // rotated 90 clockwise: the stored left half (red) ends up on top, the right half (blue) at the bottom
    const { data, info } = await sharp(out.bytes).raw().toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => [data[(y * info.width + x) * info.channels], data[(y * info.width + x) * info.channels + 2]];
    const top = px(250, 100);
    const bottom = px(250, 700);
    expect(top[0]).toBeGreaterThan(200); // red on top
    expect(top[1]).toBeLessThan(60);
    expect(bottom[1]).toBeGreaterThan(200); // blue at the bottom
    expect(bottom[0]).toBeLessThan(60);
  });

  it("caps the long side at 2400 px, keeps the ratio, and never enlarges a smaller photo", async () => {
    expect(EDIT_IMAGE_LIMITS.maxLongSide).toBe(2400);
    const wide = await cleanEditImage(await solid(4000, 2000).jpeg().toBuffer());
    expect(wide).toMatchObject({ width: 2400, height: 1200 });
    const tall = await cleanEditImage(await solid(1800, 3600).png().toBuffer());
    expect(tall).toMatchObject({ width: 1200, height: 2400 });
    const small = await cleanEditImage(await solid(1000, 800).jpeg().toBuffer());
    expect(small).toMatchObject({ width: 1000, height: 800 });
    expect((await sharp(wide.bytes).metadata()).width).toBe(2400);
  });

  it("keeps each accepted format (JPEG, PNG, WebP) with the right type and extension", async () => {
    const cases = [
      { buf: await solid(600, 600).jpeg().toBuffer(), mime: "image/jpeg", ext: "jpg", format: "jpeg" },
      { buf: await solid(600, 600).png().toBuffer(), mime: "image/png", ext: "png", format: "png" },
      { buf: await solid(600, 600).webp().toBuffer(), mime: "image/webp", ext: "webp", format: "webp" },
    ];
    for (const c of cases) {
      const out = await cleanEditImage(c.buf);
      expect(out).toMatchObject({ mime: c.mime, ext: c.ext });
      expect((await sharp(out.bytes).metadata()).format).toBe(c.format);
    }
  });
});
