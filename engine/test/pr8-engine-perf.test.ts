import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { wordmark } from "../src/render/composed/logo-source";
import { unionClip } from "../src/render/static/contrast-check";
import { imageTextStats, loadImageMeta, regionDataUri, regionDataUris, trimmedDataUri } from "../src/render/static/imagery";
import { preparePlate } from "../src/render/static/plate";

let dir = "";
let imgPath = "";
const W = 600;
const H = 1200;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "pr8-engine-perf-"));
  const raw = Buffer.alloc(W * H * 3, 255);
  for (let y = 80; y < H - 80; y++) {
    const band = (y >> 4) & 1;
    for (let x = 60; x < W - 60; x++) {
      const idx = (y * W + x) * 3;
      raw[idx] = band ? 30 : 210;
      raw[idx + 1] = band ? 80 : 220;
      raw[idx + 2] = (x >> 3) & 1 ? 150 : 60;
    }
  }
  imgPath = join(dir, "sample.png");
  await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toFile(imgPath);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe("PR8 engine sharp & image batching optimizations", () => {
  it("loadImageMeta supports includeUri/includeAlpha opt-out while returning matching textStats", async () => {
    const asset = { key: "k", path: imgPath, kind: "photo" as const, width: W, height: H, hasFace: false, sourceUrl: "https://example.com/a.png" };
    const [full, lite, stats] = await Promise.all([
      loadImageMeta(asset),
      loadImageMeta(asset, { includeUri: false, includeAlpha: false }),
      imageTextStats(imgPath),
    ]);
    expect(full).not.toBeNull();
    expect(lite).not.toBeNull();
    expect(full!.uri.startsWith("data:image/png;base64,")).toBe(true);
    expect(lite!.uri).toBe("");
    expect(lite!.alpha).toBe(false);
    expect(lite!.width).toBe(full!.width);
    expect(lite!.height).toBe(full!.height);
    expect(lite!.focal).toEqual(full!.focal);
    expect(lite!.textStats).toEqual(stats);
    expect(full!.textStats).toEqual(stats);
  });

  it("trimmedDataUri returns a trimmed JPEG data URI without PNG round-trip", async () => {
    const uri = await trimmedDataUri(imgPath);
    expect(uri).not.toBeNull();
    expect(uri!.startsWith("data:image/jpeg;base64,")).toBe(true);
    const buf = Buffer.from(uri!.split(",")[1]!, "base64");
    const meta = await sharp(buf).metadata();
    expect(meta.width).toBeGreaterThanOrEqual(200);
    expect(meta.width).toBeLessThan(W);
    expect(meta.height).toBeGreaterThanOrEqual(120);
    expect(meta.height).toBeLessThan(H);
  });

  it("regionDataUris matches single-aspect regionDataUri and skips wide aspects", async () => {
    const batched = await regionDataUris(imgPath, [1.4, 2, 2.8]);
    const singles = await Promise.all([1.4, 2, 2.8].map((a) => regionDataUri(imgPath, a)));
    expect(batched).toHaveLength(3);
    for (let i = 0; i < 3; i++) {
      expect(batched[i]!.aspect).toBe(singles[i]!.aspect);
      expect(batched[i]!.uri.startsWith("data:image/jpeg;base64,")).toBe(true);
      expect(batched[i]!.uri).toBe(singles[i]!.uri);
    }
    expect(await regionDataUris(imgPath, [0.3])).toEqual([]);
  });

  it("unionClip clamps target union rect to frame bounds", () => {
    expect(unionClip([{ x: -10, y: 50, width: 200, height: 100 }, { x: 100, y: 120, width: 300, height: 400 }], 350, 500)).toEqual({
      x: 0,
      y: 50,
      width: 350,
      height: 450,
    });
  });

  it("preparePlate renders valid zone treatment using extracted zone crop", async () => {
    const res = await preparePlate(
      { path: imgPath, width: W, height: H },
      { width: 540, height: 960 },
      { palette: { bg: "#ffffff", surface: "#f5f5f5", text: "#000000", muted: "#555555", accent: "#2563eb", accentInk: "#ffffff", border: "#dddddd" } as never, hasBody: true },
    );
    expect(res.width).toBe(W);
    expect(res.height).toBe(H);
    expect(res.zoneRect.width).toBeGreaterThan(0);
    expect(res.zoneRect.height).toBeGreaterThan(0);
    expect(res.treatment.scrim.strength).toBeGreaterThanOrEqual(0);
    expect(res.zoneAvg).toMatch(/^#[0-9A-F]{6}$/);
  });

  it("wordmark trims and resizes SVG directly from raw pixels", async () => {
    const out = await wordmark("Komendly", "Helvetica", 240, "#111111");
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(240);
    expect(meta.height).toBeGreaterThan(0);
  });
});
