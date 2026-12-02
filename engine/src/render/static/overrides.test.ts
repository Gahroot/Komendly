// Ad-editing style overrides (accent / theme / logo hide): default-off proof, contrast guarantees, and what each override
// changes in the emitted HTML of the templates. The byte-identical-without-overrides proof is plate.test.ts (golden hashes).
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RATIOS, type Ratio } from "../../../../src/lib/ads/contracts";
import { AA_TEXT, buildPalette, contrastRatio, type Palette } from "./color";
import { goldenCtx } from "./golden-ctx";
import { inPageFit } from "./fit";
import { IMAGE_TEMPLATE_IDS, TEMPLATE_IDS } from "./layout";
import { applyOverrides, ctxFlags, isEditedBrief, overridesOf, type StyleOverrides } from "./overrides";
import { fieldOf, renderTemplateHtml, type TemplateCtx } from "./templates";

const BRAND_ACCENT = "#1A56DB";
const PX = "data:image/png;base64,iVBORw0KGgo=";
const LIGHT_BRAND = buildPalette([{ hex: BRAND_ACCENT, role: "primary" }, { hex: "#FFFFFF", role: "background" }, { hex: "#111827", role: "text" }]);
const DARK_BRAND = buildPalette([{ hex: "#F59E0B", role: "primary" }, { hex: "#0B0F19", role: "background" }, { hex: "#E5E7EB", role: "text" }]);
const CREAM_BRAND = buildPalette([{ hex: "#2F7D32", role: "primary" }, { hex: "#F4EBD9", role: "background" }, { hex: "#2B2118", role: "text" }]);
const THEMES = ["accent", "dark", "page"] as const;
const ACCENTS = ["#FFF176", "#FFFF99", "#0B1F4B", "#001233", "#E53935", "#C0392B", "#FF0000", "#808080", "#FFFFFF", "#000000", "#00FF00", "#1A73E8", "#7E57C2", "#FFA000"];

/** A template context with overrides applied the way renderStaticAdWith does. */
function withOverrides(ctx: TemplateCtx, o: StyleOverrides | undefined): TemplateCtx {
  return { ...ctx, palette: applyOverrides(ctx.palette, o), ...ctxFlags(o) };
}
const ctxFor = (id: string, ratio: Ratio = "1:1", variant = 0, o?: StyleOverrides, logoUri: string | null = null): TemplateCtx =>
  withOverrides({ ...goldenCtx(id, ratio, variant), logoUri }, o);
const html = (id: string, o?: StyleOverrides, ratio: Ratio = "1:1", variant = 0, logoUri: string | null = null) => renderTemplateHtml(ctxFor(id, ratio, variant, o, logoUri));

describe("overridesOf / applyOverrides", () => {
  it("reads valid overrides (hex upper-cased) and ignores garbage", () => {
    expect(overridesOf({ overrides: { accent: "#c0392b", theme: "dark", logo: "hide" } })).toEqual({ accent: "#C0392B", theme: "dark", logo: "hide" });
    for (const bad of [undefined, null, 5, "x", [], {}, { overrides: null }, { overrides: "dark" }, { overrides: [] }, { overrides: {} }, { overrides: { accent: "red" } }, { overrides: { accent: "#FFF" } }, { overrides: { accent: "#12345G" } }, { overrides: { accent: 123456 } },
      { overrides: { theme: "neon" } }, { overrides: { theme: "DARK" } }, { overrides: { theme: 1 } }, { overrides: { logo: "show" } }, { overrides: { logo: true } }, { overrides: { foo: "bar" } }]) {
      expect(overridesOf(bad)).toBeUndefined();
    }
    // a bad key never poisons a good one
    expect(overridesOf({ overrides: { accent: "nope", theme: "page", logo: "gone" } })).toEqual({ theme: "page" });
  });
  it("isEditedBrief: edit history or overrides mark an ad as the customer's", () => {
    expect(isEditedBrief({})).toBe(false);
    expect(isEditedBrief(null)).toBe(false);
    expect(isEditedBrief({ edits: [] })).toBe(false);
    expect(isEditedBrief({ edits: [{}] })).toBe(true);
    expect(isEditedBrief({ overrides: { theme: "dark" } })).toBe(true);
  });
  it("is the identity when there is nothing to apply (same object, so output cannot change)", () => {
    for (const p of [LIGHT_BRAND, DARK_BRAND, CREAM_BRAND]) {
      expect(applyOverrides(p, undefined)).toBe(p);
      expect(applyOverrides(p, {})).toBe(p);
      expect(applyOverrides(p, { logo: "hide" })).toBe(p); // logo hide is not a colour
      expect(applyOverrides(p, { logo: "show" })).toBe(p);
    }
    expect(ctxFlags(undefined)).toEqual({});
    expect(ctxFlags({ accent: "#C0392B" })).toEqual({});
    expect(ctxFlags({ theme: "dark", logo: "hide" })).toEqual({ theme: "dark", hideLogo: true });
  });
  it("accent only: page stays, accent colours follow", () => {
    const p = applyOverrides(LIGHT_BRAND, { accent: "#c0392b" });
    expect(p.accent).toBe("#C0392B");
    expect(p.bg).toBe(LIGHT_BRAND.bg);
    expect(p.text).toBe(LIGHT_BRAND.text);
    expect(p).not.toBe(LIGHT_BRAND);
  });
  it("theme changes the page: three different backgrounds, dark flag matches", () => {
    const bgs = THEMES.map((t) => applyOverrides(LIGHT_BRAND, { accent: "#C0392B", theme: t }));
    expect(new Set(bgs.map((p) => p.bg)).size).toBe(3);
    expect(bgs[0]!.bg).toBe("#C0392B"); // accent field
    expect(bgs[1]!.dark).toBe(true);
    expect(bgs[2]!.dark).toBe(false);
  });
});

describe("applyOverrides keeps WCAG contrast", () => {
  const bases: Array<[string, Palette]> = [["light brand", LIGHT_BRAND], ["dark brand", DARK_BRAND], ["cream brand", CREAM_BRAND]];
  for (const [name, base] of bases) {
    it(`${name}: every text pair >= 4.5 (large/accent marks >= 3) for ${ACCENTS.length} accents x (no theme + 3 themes)`, () => {
      const bad: string[] = [];
      for (const accent of ACCENTS) {
        for (const theme of [undefined, ...THEMES]) {
          const p = applyOverrides(base, { accent, ...(theme ? { theme } : {}) });
          const checks: Array<[string, number, number]> = [
            ["text/bg", contrastRatio(p.text, p.bg), AA_TEXT],
            ["muted/bg", contrastRatio(p.muted, p.bg), AA_TEXT],
            ["surfaceText/surface", contrastRatio(p.surfaceText, p.surface), AA_TEXT],
            ["accentText/accent", contrastRatio(p.accentText, p.accent), AA_TEXT],
            ["accentOnBg/bg", contrastRatio(p.accentOnBg, p.bg), AA_TEXT],
          ];
          for (const [what, got, min] of checks) if (got < min) bad.push(`${accent} ${theme ?? "-"} ${what} ${got.toFixed(2)} < ${min}`);
        }
      }
      expect(bad).toEqual([]);
    });
  }
  it("a theme makes the page actually that family", () => {
    for (const accent of ACCENTS) {
      expect(applyOverrides(LIGHT_BRAND, { accent, theme: "dark" }).dark).toBe(true);
      expect(applyOverrides(DARK_BRAND, { accent, theme: "page" }).dark).toBe(false);
      expect(applyOverrides(LIGHT_BRAND, { accent, theme: "accent" }).bg).toBe(accent.toUpperCase());
    }
  });
});

describe("accent override reaches the templates", () => {
  const ACCENT = "#C0392B";
  // Templates whose HTML names the accent as a literal colour (the rest derive it, e.g. mixed scrims).
  const LITERAL = ["offer_card", "minimal_type", "pain_list", "ui_card", "stat_card", "before_after", "chat_moment", "founder_note", "quote_thought", "photo_split", "product_spotlight", "screenshot_device"];
  it("the brand accent is replaced by the override in at least 5 (here: all listed) templates, in every ratio", () => {
    const changed: string[] = [];
    for (const id of LITERAL) {
      for (const ratio of RATIOS) {
        const base = html(id, undefined, ratio);
        const edited = html(id, { accent: ACCENT }, ratio);
        const hasBrand = base.includes(BRAND_ACCENT);
        const ok = edited.includes(ACCENT) && !edited.includes(BRAND_ACCENT) && !base.includes(ACCENT);
        if (hasBrand && ok) { if (ratio === "1:1") changed.push(id); } else if (hasBrand) throw new Error(`${id} ${ratio}: accent not applied`);
      }
    }
    expect(changed.length).toBeGreaterThanOrEqual(5);
  });
  it("image templates carry it into their panels / scrims too (photo_fullbleed uses a derived tint)", () => {
    for (const id of IMAGE_TEMPLATE_IDS) {
      const a = html(id, undefined, "4:5");
      const b = html(id, { accent: ACCENT }, "4:5");
      expect(b, id).not.toBe(a);
      expect(b, id).not.toContain(BRAND_ACCENT);
    }
  });
  it("accent text on the new accent keeps contrast in the HTML (offer_card ink is the palette's accentText)", () => {
    for (const accent of ["#FFF176", "#0B1F4B", "#E53935"]) {
      const p = applyOverrides(LIGHT_BRAND, { accent });
      expect(html("offer_card", { accent })).toContain(`color:${p.accentText}`);
      expect(contrastRatio(p.accentText, p.accent)).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });
});

describe("theme override changes the background", () => {
  const PAGE_TEMPLATES = ["minimal_type", "hero_product", "chat_moment", "before_after", "founder_note", "photo_caption"];
  it("page-based templates take the theme's background, three different ones", () => {
    for (const id of PAGE_TEMPLATES) {
      const seen = new Set<string>();
      for (const theme of THEMES) {
        const o = { accent: "#C0392B", theme } as const;
        const h = html(id, o);
        const bg = applyOverrides(LIGHT_BRAND, o).bg;
        expect(h, `${id} ${theme}`).toContain(`background:${bg}`);
        seen.add(h);
      }
      expect(seen.size, id).toBe(3);
    }
  });
  it("field templates (accent/dark/page families) follow the theme and report it, whatever the set rotation says", () => {
    const FIELD = ["pain_list", "ui_card", "stat_card", "testimonial", "offer_card", "quote_thought"];
    for (const id of FIELD) {
      for (const theme of THEMES) {
        for (const variant of [0, 1, 2, 3]) {
          for (const fullFields of [[], ["accent"], ["dark"], ["page"], ["accent", "dark", "page"]]) {
            const o = { accent: "#C0392B", theme } as const;
            const ctx = { ...ctxFor(id, "4:5", variant, o), fullFields };
            expect(fieldOf(ctx), `${id} v${variant} ${theme} full=${fullFields}`).toBe(theme);
            const bg = applyOverrides(LIGHT_BRAND, o).bg; // same colour as the family the palette carries
            expect(renderTemplateHtml(ctx), `${id} v${variant} ${theme}`).toContain(`<div class="full" style="background:${bg}">`);
          }
        }
      }
    }
  });
  it("without a theme the per-set rotation still applies (unchanged behaviour)", () => {
    const ctx = { ...ctxFor("pain_list"), fullFields: ["accent"] };
    expect(fieldOf(ctx)).toBe("dark");
    expect(fieldOf({ ...ctx, fullFields: [] })).toBe("accent");
  });
  it("panels of the split/collage/before-after photo layouts follow the theme", () => {
    for (const id of ["photo_split", "photo_collage", "photo_before_after"]) {
      for (const theme of THEMES) {
        const o = { accent: "#C0392B", theme } as const;
        const bg = applyOverrides(LIGHT_BRAND, o).bg;
        expect(html(id, o, "4:5"), `${id} ${theme}`).toContain(`class="slot" style="${id === "photo_split" ? "left:0;top:" : "inset:0;background:"}`);
        expect(html(id, o, "4:5"), `${id} ${theme}`).toContain(`background:${bg}`);
      }
    }
    // light-page theme on a light brand: the panel is the page, not the accent block
    // (the 1600x1200 golden photo gets a 700px band at 4:5: its own shape, capped for the text panel)
    expect(html("photo_split", { theme: "page" }, "4:5")).toContain(`top:700px;right:0;bottom:0;background:${LIGHT_BRAND.bg}`);
    expect(html("photo_split", undefined, "4:5")).toContain(`top:700px;right:0;bottom:0;background:${LIGHT_BRAND.accent}`);
  });
  it("accent theme: shapes in the accent colour do not vanish into the page (chat bubble, 'After' pane flip)", () => {
    const o = { accent: "#C0392B", theme: "accent" } as const;
    const p = applyOverrides(LIGHT_BRAND, o);
    expect(html("chat_moment", o)).toContain(`class="bubble out" style="background:${p.accentText};color:${p.accent}"`);
    expect(html("before_after", o)).toContain(`style="background:${p.accentText};color:${p.accent}"`);
    expect(html("chat_moment", { accent: "#C0392B" })).toContain(`class="bubble out" style="background:#C0392B;`);
  });
});

describe("logo hide", () => {
  const SHOWS = (h: string) => h.includes('data-key="logo"') || h.includes('class="float-logo"') || h.includes("logo-img");
  for (const logoUri of [null, PX]) {
    it(`removes the logo element in every template and ratio (${logoUri ? "logo file" : "wordmark"})`, () => {
      let showing = 0;
      for (const id of TEMPLATE_IDS) {
        for (const ratio of RATIOS) {
          for (const variant of [0, 1, 2, 3]) {
            const base = html(id, undefined, ratio, variant, logoUri);
            const hidden = html(id, { logo: "hide" }, ratio, variant, logoUri);
            if (SHOWS(base)) {
              showing++;
              expect(SHOWS(hidden), `${id} ${ratio} v${variant} still shows a logo`).toBe(false);
              expect(hidden, `${id} ${ratio} v${variant}`).not.toContain('class="logo');
            }
            if (!logoUri) expect(hidden.includes("wordmark\" style")).toBe(false);
          }
        }
      }
      expect(showing).toBeGreaterThan(150); // the vast majority of 20 x 3 x 4 combinations show one
    });
  }
  it("hide only removes the logo: headline, body and CTA text are unchanged", () => {
    for (const id of ["minimal_type", "offer_card", "photo_caption", "photo_split", "founder_note", "pain_list"]) {
      const hidden = html(id, { logo: "hide" }, "4:5", 0, PX).replace(/&nbsp;/g, " ");
      expect(hidden).toContain("Stop chasing invoices at midnight");
      expect(hidden).toContain("Try it free");
    }
  });
  it("founder_note drops the signature line with the logo; notification's mock app icon uses the brand initial, not the logo file", () => {
    expect(html("founder_note", { logo: "hide" }, "1:1", 0, PX)).not.toContain('class="sign"');
    expect(html("founder_note", undefined, "1:1", 0, PX)).toContain('class="sign"');
    expect(html("notification", undefined, "1:1", 0, PX)).toContain('<span class="app"');
    expect(html("notification", { logo: "hide" }, "1:1", 0, PX)).not.toMatch(/<span class="app"[^>]*><img/);
  });
  it("show (the default) leaves the HTML byte-identical to no override", () => {
    for (const id of TEMPLATE_IDS) expect(html(id, { logo: "show" }, "4:5", 1, PX)).toBe(html(id, undefined, "4:5", 1, PX));
  });
});

// Real layout check: text templates x themes x ratios, with a new accent and the logo hidden, still fit and render in a browser.
const BRAVE = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
async function launch(): Promise<Browser | null> {
  for (const executablePath of [undefined, ...(existsSync(BRAVE) ? [BRAVE] : [])]) {
    try { return await chromium.launch({ executablePath, args: ["--force-color-profile=srgb", "--font-render-hinting=none"] }); } catch { /* next */ }
  }
  return null;
}
describe("overridden templates render and fit in a browser", () => {
  let browser: Browser | null = null;
  beforeAll(async () => { browser = await launch(); });
  afterAll(async () => { await browser?.close(); });
  const TEXT = TEMPLATE_IDS.filter((id) => !(IMAGE_TEMPLATE_IDS as readonly string[]).includes(id) && id !== "problem_scene" && id !== "notification");
  it("accent #C0392B / each theme / logo hidden: no overflow in any text template and ratio", async (ctx) => {
    if (!browser) return ctx.skip();
    const bad: string[] = [];
    for (const id of TEXT) {
      for (const theme of [undefined, ...THEMES]) {
        for (const ratio of RATIOS) {
          const o: StyleOverrides = { accent: "#C0392B", logo: "hide", ...(theme ? { theme } : {}) };
          const c = ctxFor(id, ratio, 0, o);
          const page = await browser.newPage({ viewport: { width: 1080, height: ratio === "9:16" ? 1920 : ratio === "4:5" ? 1350 : 1080 } });
          try {
            await page.addInitScript("globalThis.__name = (f) => f;");
            await page.setContent(renderTemplateHtml(c), { waitUntil: "load" });
            const fit = await page.evaluate(inPageFit, c.fonts.families);
            if (!fit.ok) bad.push(`${id} ${theme ?? "-"} ${ratio}: ${fit.overflow.join(",")}`);
          } finally { await page.close(); }
        }
      }
    }
    expect(bad).toEqual([]);
  }, 120_000);
});
