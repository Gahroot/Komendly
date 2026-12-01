import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdSpec } from "../../../../src/lib/ads/contracts";
import { RATIO_PIXELS, RATIOS } from "../../../../src/lib/ads/contracts";
import type { AIProvider } from "../../providers/types";
import { buildPalette } from "./color";
import { GOLDEN_VARIANTS, goldenCtx, goldenHashes } from "./golden-ctx";
import { renderStaticAdWith } from "./index";
import { PLATE_TEMPLATE_ID, TEMPLATE_IDS, matchTemplate, requestedTemplate, resolveTemplate } from "./layout";
import { busyness, chooseTreatment, detectZone, parsePlateMeta, scrimmedContrast, zoneFraction, zoneFromTextBoxes, zoneRect, type PlateRender, type Rgb } from "./plate";
import { renderTemplateHtml } from "./templates";
import type { BrandKit } from "./types";
import golden from "./plate-golden.json";

const grey = (v: number, n = 400): Rgb[] => Array.from({ length: n }, () => [v, v, v] as Rgb);
const noise = (n = 800): Rgb[] => Array.from({ length: n }, (_, i) => (i % 2 ? [0, 0, 0] : [255, 255, 255]) as Rgb);

describe("zone geometry", () => {
  const plate = { width: 1024, height: 1280 };
  it("bottom zone of a 4:5 plate is the bottom 42% of a 4:5 frame", () => {
    const r = zoneRect(plate, RATIO_PIXELS["4:5"], { zone: "bottom", frac: 0.42 });
    expect(r.x).toBe(0);
    expect(r.width).toBe(1080);
    expect(r.y + r.height).toBe(1350);
    expect(r.height).toBeGreaterThan(560);
    expect(r.height).toBeLessThan(575);
  });
  it("keeps the zone side when the frame is shorter (1:1 crops the far side) or narrower (9:16 crops the sides)", () => {
    const sq = zoneRect(plate, RATIO_PIXELS["1:1"], { zone: "bottom", frac: 0.42 });
    expect(sq.y + sq.height).toBe(1080);
    expect(sq.height).toBeGreaterThan(540);
    const top = zoneRect(plate, RATIO_PIXELS["1:1"], { zone: "top", frac: 0.34 });
    expect(top.y).toBe(0);
    const tall = zoneRect(plate, RATIO_PIXELS["9:16"], { zone: "bottom", frac: 0.42 });
    expect(tall.y + tall.height).toBe(1920);
    expect(tall.width).toBe(1080);
    const left = zoneRect(plate, RATIO_PIXELS["9:16"], { zone: "left", frac: 0.52 });
    expect(left.x).toBe(0);
    expect(left.height).toBe(1920);
  });
  it("sizes the zone for the copy", () => {
    expect(zoneFraction("bottom", true)).toBeGreaterThan(zoneFraction("bottom", false));
    expect(zoneFraction("top", false)).toBeGreaterThanOrEqual(0.33);
    expect(zoneFraction("left", true)).toBeCloseTo(0.52);
  });
  it("parses stored meta and rejects junk", () => {
    expect(parsePlateMeta({ zone: "top", frac: 0.4 })).toEqual({ zone: "top", frac: 0.4 });
    expect(parsePlateMeta({ zone: "top", frac: 9 })?.frac).toBe(0.7);
    expect(parsePlateMeta({ zone: "middle", frac: 0.4 })).toBeNull();
    expect(parsePlateMeta(null)).toBeNull();
  });
});

describe("contrast treatment", () => {
  const base = { accent: "#C2410C", text: "#111827" };
  it("dark calm zone: white ink, no scrim needed", () => {
    const t = chooseTreatment(grey(30), { ...base, hasBody: true });
    expect(t.ink).toBe("#FFFFFF");
    expect(t.scrim.strength).toBe(0);
    expect(t.mode).toBe("none");
    expect(t.predicted).toBeGreaterThanOrEqual(4.5);
    expect(t.failed).toBe(false);
  });
  it("light calm zone: dark ink, no scrim", () => {
    const t = chooseTreatment(grey(235), { ...base, hasBody: true });
    expect(t.ink).not.toBe("#FFFFFF");
    expect(t.scrim.strength).toBe(0);
    expect(t.predicted).toBeGreaterThanOrEqual(4.5);
  });
  it("mid-tone zone gets the lightest scrim (if any) that reaches 4.5 on everything", () => {
    const t = chooseTreatment(grey(128), { ...base, hasBody: true });
    expect(t.scrim.strength).toBeGreaterThan(0);
    expect(t.scrim.strength).toBeLessThanOrEqual(0.5);
    expect(t.predicted).toBeGreaterThanOrEqual(4.5);
    // independent re-check with the blend maths
    expect(scrimmedContrast(grey(128), t.ink, t.scrim.color, t.scrim.strength)).toBeGreaterThanOrEqual(4.5);
    // one step lighter would not have passed
    if (t.scrim.strength >= 0.05) expect(scrimmedContrast(grey(128), t.ink, t.scrim.color, t.scrim.strength - 0.05)).toBeLessThan(4.5);
  });
  it("a body line needs 4.5; a headline-only ad may settle for 3 when 4.5 is out of reach", () => {
    const px = [...grey(255, 40), ...grey(15, 760)]; // 5% bright specks: 97% share ignores them? no: 5% > 3%
    const withBody = chooseTreatment(px, { ...base, hasBody: true });
    const headlineOnly = chooseTreatment(px, { ...base, hasBody: false });
    expect(withBody.need).toBe(4.5);
    expect(headlineOnly.need).toBe(3);
    if (!withBody.failed) expect(withBody.predicted).toBeGreaterThanOrEqual(4.5);
    if (!headlineOnly.failed) expect(headlineOnly.predicted).toBeGreaterThanOrEqual(3);
  });
  it("flags a zone so busy it needs a heavier scrim than the cap (black/white noise)", () => {
    const t = chooseTreatment(noise(), { ...base, hasBody: true });
    expect(t.failed).toBe(true);
    expect(t.scrim.strength).toBeGreaterThan(0.5);
    expect(t.predicted).toBeGreaterThanOrEqual(t.need); // still readable, but the plate is reported as too busy
    const calm = chooseTreatment(grey(60), { ...base, hasBody: true });
    expect(calm.failed).toBe(false);
  });
  it("uses the brand's own text colour as ink when it has the right polarity", () => {
    const t = chooseTreatment(grey(235), { accent: "#1A56DB", text: "#0A2540", hasBody: true });
    expect(t.ink).toBe("#0A2540");
  });
});

describe("zone detection", () => {
  const W = 64, H = 80;
  const make = (busy: (x: number, y: number) => boolean) => {
    const g = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = busy(x, y) ? ((x * 7 + y * 13) % 2 ? 40 : 220) : 120;
    return g;
  };
  it("picks the calm side", () => {
    expect(detectZone(make((_x, y) => y < H * 0.55), W, H).meta.zone).toBe("bottom");
    expect(detectZone(make((_x, y) => y > H * 0.45), W, H).meta.zone).toBe("top");
    expect(detectZone(make((x) => x > W * 0.45), W, H).meta.zone).toBe("left");
  });
  it("busyness is higher for textured regions", () => {
    const g = make((_x, y) => y < H / 2);
    expect(busyness(g, W, H, { x: 0, y: 0, width: W, height: H / 2 })).toBeGreaterThan(busyness(g, W, H, { x: 0, y: H / 2, width: W, height: H / 2 }) * 5);
  });
  it("retrofit: zone follows where the original text sat", () => {
    expect(zoneFromTextBoxes([{ x: 0.08, y: 0.62, w: 0.8, h: 0.2 }, { x: 0.08, y: 0.86, w: 0.4, h: 0.05 }], true).zone).toBe("bottom");
    expect(zoneFromTextBoxes([{ x: 0.08, y: 0.06, w: 0.8, h: 0.22 }], false).zone).toBe("top");
    expect(zoneFromTextBoxes([{ x: 0.06, y: 0.2, w: 0.5, h: 0.5 }], true).zone).toBe("left");
    const z = zoneFromTextBoxes([{ x: 0.1, y: 0.55, w: 0.8, h: 0.4 }], true);
    expect(z.zone).toBe("bottom");
    expect(z.frac).toBeGreaterThanOrEqual(0.45); // covers the whole old text block
    expect(zoneFromTextBoxes([], true).zone).toBe("bottom");
  });
});

describe("layout registry", () => {
  const spec = (layout: string, over: Partial<AdSpec> = {}): AdSpec => ({ index: 0, kind: "static", awareness: "problem_aware", angle: "a", hook: "h", headline: "Hello there", cta: "Go", claims: [], visual: { concept: "c", assetKeys: ["p"], layout, generateImagery: false }, ...over });
  it("resolves plate_overlay by name, but keeps it out of the planner's TEMPLATE_IDS catalogue", () => {
    expect(matchTemplate(spec("plate_overlay"))).toBe(PLATE_TEMPLATE_ID);
    expect(matchTemplate(spec("Plate Overlay"))).toBe(PLATE_TEMPLATE_ID);
    expect(requestedTemplate(spec("plate-overlay"))).toBe(PLATE_TEMPLATE_ID);
    expect((TEMPLATE_IDS as readonly string[]).includes(PLATE_TEMPLATE_ID)).toBe(false);
  });
  it("without a plate it downgrades to a text layout (never a blank ad)", () => {
    const cap = { hasNumber: false, hasQuote: false, hasVisual: false, hasSceneVisual: false };
    expect(resolveTemplate(PLATE_TEMPLATE_ID, cap)).toBe("minimal_type");
    expect(resolveTemplate(PLATE_TEMPLATE_ID, { ...cap, hasVisual: true })).toBe("hero_product");
    expect(resolveTemplate(PLATE_TEMPLATE_ID, { ...cap, hasPlate: true })).toBe(PLATE_TEMPLATE_ID);
  });
});

describe("existing templates are byte-identical to before plate_overlay existed", () => {
  const now = goldenHashes();
  it("has a golden hash for every template x ratio x variant", () => {
    expect(Object.keys(golden).length).toBe(TEMPLATE_IDS.length * RATIOS.length * GOLDEN_VARIANTS.length);
  });
  it("html of all 20 pre-plate templates, 3 ratios, 4 variants matches the pre-change golden", () => {
    const diff = Object.keys(golden).filter((k) => (golden as Record<string, string>)[k] !== now[k]);
    expect(diff).toEqual([]);
  });
});

const plateRender = (zone: "top" | "bottom" | "left", ink = "#FFFFFF"): PlateRender => ({
  uri: "data:image/png;base64,iVBORw0KGgo=", position: "50% 100%", zone, frac: 0.4, zoneRect: { x: 0, y: 810, width: 1080, height: 540 },
  treatment: { ink, mode: "dark", scrim: { color: "#2A1306", strength: 0.4 }, predicted: 6, need: 4.5, failed: false }, width: 1024, height: 1280,
});

describe("plate_overlay html", () => {
  const ctx = (zone: "top" | "bottom" | "left") => ({ ...goldenCtx("plate_overlay", "4:5", 0), plate: plateRender(zone) });
  it("sets headline, body and CTA as live text (no raster text), marked for the contrast check", () => {
    const html = renderTemplateHtml(ctx("bottom"));
    const bodyHtml = html.slice(html.indexOf('<div class="ad '));
    const text = bodyHtml.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
    for (const s of ["Stop chasing invoices at midnight", "Send them once. We follow up for you.", "Try it free"]) expect(text).toContain(s);
    expect(bodyHtml).not.toMatch(/<canvas|<svg/);
    expect((bodyHtml.match(/data-contrast=/g) ?? []).length).toBe(3);
    expect(html).toContain('data-cmin="4.5"');
    expect(html).toContain('data-cmin="3"');
    expect(html).toContain("object-fit:cover;object-position:50% 100%");
  });
  it("scrim direction follows the zone", () => {
    expect(renderTemplateHtml(ctx("bottom"))).toContain("linear-gradient(to top");
    expect(renderTemplateHtml(ctx("top"))).toContain("linear-gradient(to bottom");
    expect(renderTemplateHtml(ctx("left"))).toContain("linear-gradient(to right");
  });
  it("renders nothing visual without a plate (renderer downgrades before this)", () => {
    const html = renderTemplateHtml(goldenCtx("plate_overlay", "4:5", 0));
    expect(html.slice(html.indexOf('<div class="ad '))).not.toContain("data-contrast");
  });
});

// ---- browser-backed visual tests (skipped when no Chromium is available) ----
const BRAVE = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
const provider: AIProvider = { name: "codex", text: () => Promise.reject(new Error("unused")), image: () => Promise.reject(new Error("image must not be called")), health: () => Promise.resolve({ ok: true }) };

async function tryLaunch(): Promise<Browser | null> {
  for (const executablePath of [undefined, ...(existsSync(BRAVE) ? [BRAVE] : [])]) {
    try { return await chromium.launch({ executablePath, args: ["--force-color-profile=srgb", "--font-render-hinting=none"] }); } catch { /* next */ }
  }
  return null;
}

describe("plate_overlay render (browser)", () => {
  let browser: Browser | null = null;
  let dir = "";
  let brand: BrandKit;
  beforeAll(async () => {
    browser = await tryLaunch();
    dir = await mkdtemp(join(tmpdir(), "plate-"));
    // plate: busy upper area, calm lower 45% (mid-tone, so a scrim is needed)
    const w = 1024, h = 1280;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d8c9ad"/><stop offset="1" stop-color="#9a8260"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="540" cy="360" r="240" fill="#2b3a55"/><rect x="120" y="140" width="260" height="420" rx="30" fill="#e8e1d4"/></svg>`;
    const file = join(dir, "plate.png");
    await writeFile(file, await sharp(Buffer.from(svg)).png().toBuffer());
    brand = { brandName: "Acme Roofing", colors: [{ hex: "#C2410C", role: "primary" }, { hex: "#FFFFFF", role: "background" }], fonts: [], logoPath: null, assets: [{ key: "plate-1", sourceUrl: "plate:t", kind: "photo", width: w, height: h, hasFace: false, path: file }], plates: { "plate-1": { zone: "bottom", frac: 0.42 } } };
  });
  afterAll(async () => { await browser?.close(); });
  const spec = (over: Partial<AdSpec> = {}): AdSpec => ({ index: 0, kind: "static", awareness: "problem_aware", angle: "a", hook: "h", headline: "Your roof should outlast the warranty", body: "Free inspection in 48 hours. No pressure.", cta: "Book an inspection", claims: [], visual: { concept: "c", assetKeys: ["plate-1"], layout: "plate_overlay", generateImagery: false }, ...over });

  it.skipIf(false)("renders all 3 ratios at exact size with measured contrast >= 4.5 body / 3 headline and no AI call", async () => {
    if (!browser) return; // no Chromium on this machine
    const res = await renderStaticAdWith(browser, { spec: spec(), brand, ratios: ["4:5", "1:1", "9:16"], workDir: dir, provider });
    expect(res.template).toBe("plate_overlay");
    expect(res.usage).toEqual([]);
    expect(res.files.filter((f) => f.mime === "image/png").map((f) => [f.width, f.height])).toEqual([[1080, 1350], [1080, 1080], [1080, 1920]]);
    for (const r of res.reports) {
      expect(r.template).toBe("plate_overlay");
      expect(r.fit.ok).toBe(true);
      expect(r.contrast?.ok).toBe(true);
      expect(r.contrast?.contrast.body).toBeGreaterThanOrEqual(4.5);
      expect(r.contrast?.contrast.headline).toBeGreaterThanOrEqual(3);
      expect(r.contrast?.contrast.cta).toBeGreaterThanOrEqual(3);
      expect(r.bodyShown).toBe(true);
      expect(r.assetKeys).toEqual(["plate-1"]);
    }
  });

  it("an edit (new headline) re-renders with no AI call and leaves every pixel outside the text zone unchanged", async () => {
    if (!browser) return;
    const a = await renderStaticAdWith(browser, { spec: spec(), brand, ratios: ["4:5"], workDir: dir, provider });
    const b = await renderStaticAdWith(browser, { spec: spec({ headline: "Roof worries? Not anymore.", body: "Free quote, same day." }), brand, ratios: ["4:5"], workDir: join(dir, "b"), provider });
    expect(b.usage).toEqual([]);
    const pa = a.files.find((f) => f.mime === "image/png")!.path, pb = b.files.find((f) => f.mime === "image/png")!.path;
    const [ra, rb] = await Promise.all([sharp(pa).raw().toBuffer({ resolveWithObject: true }), sharp(pb).raw().toBuffer({ resolveWithObject: true })]);
    const { width, channels } = ra.info;
    let diffTop = 0, diffBottom = 0;
    for (let y = 0; y < 1350; y += 3) for (let x = 0; x < width; x += 3) {
      const k = (y * width + x) * channels;
      const d = Math.abs((ra.data[k] ?? 0) - (rb.data[k] ?? 0)) + Math.abs((ra.data[k + 1] ?? 0) - (rb.data[k + 1] ?? 0));
      if (d > 6) { if (y < 700) diffTop++; else diffBottom++; }
    }
    expect(diffTop).toBe(0); // the scene above the zone is the same pixels
    expect(diffBottom).toBeGreaterThan(50); // the words changed
    expect(a.reports[0]?.contrast?.ok).toBe(true);
    expect(b.reports[0]?.contrast?.ok).toBe(true);
  });

  it("falls back to a text layout (same copy) when the named plate is missing", async () => {
    if (!browser) return;
    const res = await renderStaticAdWith(browser, { spec: spec({ visual: { concept: "c", assetKeys: ["gone"], layout: "plate_overlay", generateImagery: false } }), brand, ratios: ["4:5"], workDir: join(dir, "c"), provider });
    expect(res.template).not.toBe("plate_overlay");
    expect(res.reports[0]?.bodyShown).not.toBe(null);
  });

  it("top zone: text sits in the top part and the logo drops to the bottom", async () => {
    if (!browser) return;
    const top = { ...brand, plates: { "plate-1": { zone: "top" as const, frac: 0.42 } } };
    const res = await renderStaticAdWith(browser, { spec: spec(), brand: top, ratios: ["4:5"], workDir: join(dir, "d"), provider });
    const rect = res.reports[0]?.fit.rects ?? {};
    expect(rect.headline?.y ?? 9999).toBeLessThan(700);
    expect(rect.logo?.y ?? 0).toBeGreaterThan(1000);
    expect(buildPalette(brand.colors).accent).toBeTruthy();
  });
});
