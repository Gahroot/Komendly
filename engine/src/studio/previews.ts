// "Work in progress" pictures in the chat: only stills of the video being made. Founder, 23 Dec: a Bringit video showed Komendly's
// own ads (reference pictures copied into ./content) and rows of blank dark frames.
import sharp from "sharp";

/** Never scanned: the owner's files, the brand, other businesses' ads, the kit and page assets are inputs, not the video. */
export const PREVIEW_SKIP_DIRS: ReadonlySet<string> = new Set(["uploads", "brand", "content", "references", "reference", "node_modules", "assets", "images", "img", "media", "public", "fonts", "audio", ".git", "kit"]);

/** Pure: is this project picture a still the agent took of its own video (a snapshot or contact sheet)? */
export function isWorkStill(rel: string): boolean {
  const parts = rel.toLowerCase().split("/");
  const file = parts.pop() ?? "";
  if (!/\.(png|jpe?g)$/.test(file) || parts.some((p) => PREVIEW_SKIP_DIRS.has(p))) return false;
  return parts.some((p) => /snapshot|frame|still|sheet|preview|shots?$|screens?$|^qa|check/.test(p)) || /snapshot|frame|still|sheet|contact|screenshot|^(at|t|beat|scene)[-_]?\d/.test(file);
}

/** One flat colour (a frame before anything has faded in) or a scrap too small to be a frame: nothing to look at. Unreadable = skip. */
export async function showsSomething(picture: Buffer): Promise<boolean> {
  try {
    const img = sharp(picture);
    const { width = 0, height = 0 } = await img.metadata();
    if (Math.min(width, height) < 320) return false;
    const { channels } = await img.clone().resize(64, 64, { fit: "fill" }).removeAlpha().stats();
    return Math.max(...channels.map((c) => c.stdev)) >= 9;
  } catch {
    return false;
  }
}
