// Which tile a brand logo sits on. Most logos are drawn for a light page, and a dark logo on the old dark tile was nearly invisible,
// so the tile is LIGHT unless the logo is a light mark on a transparent background (white-on-nothing), which needs a dark tile.
// Pure: takes the pixels (RGBA, e.g. from a small canvas), so it is testable without a browser.

const luminance = (r: number, g: number, b: number): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** True only for a light mark on a transparent background; unreadable pixels, an opaque logo, or a dark/coloured mark = false (light tile). */
export function needsDarkTile(rgba: ArrayLike<number>): boolean {
  const pixels = Math.floor(rgba.length / 4);
  if (pixels === 0) return false;
  let seen = 0;
  let clear = 0;
  let weight = 0;
  let lum = 0;
  for (let i = 0; i < pixels; i++) {
    const a = rgba[i * 4 + 3] ?? 0;
    if (a < 40) {
      clear++;
      continue;
    }
    seen++;
    weight += a;
    lum += luminance(rgba[i * 4] ?? 0, rgba[i * 4 + 1] ?? 0, rgba[i * 4 + 2] ?? 0) * a;
  }
  if (seen / pixels < 0.02) return false; // next to nothing drawn: can't tell
  if (clear / pixels < 0.1) return false; // a self-contained tile (its own background): fine on a light tile
  return lum / weight >= 0.72;
}

/** Best-effort, in the browser: look at the logo's pixels. Resolves false (light tile) when the picture can't be read (no CORS, no canvas, bad file). */
export function logoNeedsDarkTile(src: string, makeImage: () => HTMLImageElement = () => new Image()): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const img = makeImage();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const size = 32;
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return resolve(false);
          ctx.drawImage(img, 0, 0, size, size);
          resolve(needsDarkTile(ctx.getImageData(0, 0, size, size).data));
        } catch {
          resolve(false); // tainted canvas: the storage did not allow reading it
        }
      };
      img.onerror = () => resolve(false);
      img.src = src;
    } catch {
      resolve(false);
    }
  });
}
