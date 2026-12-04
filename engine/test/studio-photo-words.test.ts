import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { markPhotoWords, withWords, wordsFiles } from "../src/studio/photo-words";
import type { AIProvider } from "../src/providers/types";

const fake = (words: number[], seen: { images: number }): AIProvider => ({
  name: "openai",
  text: async (req) => { seen.images = req.images?.length ?? 0; return { text: "", json: { words }, usage: { inputTokens: 0, outputTokens: 0 } as never }; },
  image: async () => { throw new Error("no"); },
  health: async () => ({ ok: true }),
});

describe("brand graphics with words", () => {
  it("marks the graphics the vision check names, real photos first, and writes them into manifest.json", async () => {
    const p = await mkdtemp(join(tmpdir(), "pw-"));
    const dir = join(p, "brand", "photos");
    await mkdir(dir, { recursive: true });
    const files = ["photo-1.jpg", "photo-2.jpg", "photo-3.jpg"];
    for (const f of files) await writeFile(join(dir, f), await sharp({ create: { width: 600, height: 400, channels: 3, background: "#456" } }).jpeg().toBuffer());
    await writeFile(join(dir, "manifest.json"), JSON.stringify({ photos: files.map((file) => ({ file })) }));
    const seen = { images: 0 };
    const r = await markPhotoWords({ provider: fake([0, 7], seen), project: p, photos: files.map((file) => ({ file, kind: "photo", width: 600, height: 400 })), usage: [] });
    expect(seen.images).toBe(3);
    expect(r.marked).toEqual(["photo-1.jpg"]);
    expect(r.photos.map((x) => [x.file, !!x.words])).toEqual([["photo-2.jpg", false], ["photo-3.jpg", false], ["photo-1.jpg", true]]);
    expect(JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")).photos.at(-1)).toEqual({ file: "photo-1.jpg", words: true });
    expect([...(await wordsFiles(p))]).toEqual(["photo-1.jpg"]);
  });
  it("a failed check leaves the photos as they were; the pixel heuristic's marks are kept", async () => {
    const broken: AIProvider = { ...fake([], { images: 0 }), text: async () => { throw new Error("down"); } };
    const photos = [{ file: "missing.jpg", kind: "photo", width: 1, height: 1 }];
    expect((await markPhotoWords({ provider: broken, project: "/nope", photos, usage: [] })).photos).toBe(photos);
    expect(withWords([{ file: "a", kind: "photo", width: 1, height: 1, words: true }, { file: "b", kind: "photo", width: 1, height: 1 }], new Set()).map((x) => x.file)).toEqual(["b", "a"]);
  });
});
