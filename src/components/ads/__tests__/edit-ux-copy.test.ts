import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ColourFields, LayoutPicker } from "../edit-ad-fields";

const layouts = [
  { id: "quote_thought", name: "Big quote", photo: false },
  { id: "photo_caption", name: "Photo with caption", photo: true },
] as never;

describe("editor wording for people who are not technical", () => {
  it("the style list is always visible (it sits on the Look tab), in plain words", () => {
    const h = renderToStaticMarkup(createElement(LayoutPicker, { layouts, current: "quote_thought", value: null, onChange: () => undefined }));
    expect(h).toContain("Try a different style");
    expect(h).toContain("now: Big quote");
    expect(h).not.toContain("<details");
    expect(h).toContain("Photo with caption");
    expect(h).toContain("needs a photo");
    expect(h).not.toMatch(/>Layout</);
  });
  it("the picked style is the one checked", () => {
    const h = renderToStaticMarkup(createElement(LayoutPicker, { layouts, current: "quote_thought", value: "photo_caption", onChange: () => undefined }));
    expect(h).toMatch(/<input[^>]*checked=""[^>]*value="photo_caption"/);
    expect(h).not.toMatch(/<input[^>]*checked=""[^>]*value="quote_thought"/);
  });
  it("with previews: pictures first (the style in use first), the rest as name chips, honest caption", () => {
    const urls = { photo_caption: "https://x/photo_caption.jpg", quote_thought: "https://x/quote.jpg" } as Record<string, string>;
    const more = [...layouts, { id: "stat_card", name: "Big number", photo: false }] as typeof layouts;
    const h = renderToStaticMarkup(createElement(LayoutPicker, { layouts: more, current: "quote_thought", value: null, onChange: () => undefined, previews: { ratio: "4:5", urls, currentUrl: "https://x/now.jpg", pending: false } }));
    expect(h).toContain('data-testid="style-previews"');
    expect(h).toContain("Big number");
    expect(h).toContain("https://x/now.jpg"); // the current tile uses the ad as it is now
    expect(h).not.toContain("https://x/quote.jpg");
    expect(h).toContain("https://x/photo_caption.jpg");
    expect(h.indexOf("Big quote")).toBeLessThan(h.indexOf("Photo with caption"));
    expect(h).toContain("aspect-ratio:4 / 5");
    expect(h).toContain("Previews show your ad as last saved.");
    expect(h).toContain("More styles"); // layouts without a picture stay selectable as chips
    expect(h).not.toContain("<details");
  });
  it("while previews are being made: a calm line and the plain name chips", () => {
    const h = renderToStaticMarkup(createElement(LayoutPicker, { layouts, current: "quote_thought", value: null, onChange: () => undefined, previews: { ratio: "4:5", urls: {}, currentUrl: null, pending: true } }));
    expect(h).toContain("Making little previews of your ad");
    expect(h).not.toContain('data-testid="style-previews"');
    expect(h).toContain("Photo with caption");
  });
  it("a picked picture is the checked radio", () => {
    const h = renderToStaticMarkup(createElement(LayoutPicker, { layouts, current: "quote_thought", value: "photo_caption", onChange: () => undefined, previews: { ratio: "4:5", urls: { photo_caption: "https://x/p.jpg" }, currentUrl: null, pending: false } }));
    expect(h).toMatch(/<input[^>]*checked=""[^>]*value="photo_caption"/);
  });
  it("colour fields say 'Main colour' and 'Colour', never 'Accent'", () => {
    const h = renderToStaticMarkup(createElement(ColourFields, { accent: "#1A73E8", brandColors: [], theme: null, onAccent: () => undefined, onTheme: () => undefined }));
    expect(h).toContain("Main colour");
    expect(h).toContain("Light");
    expect(h).toContain("Dark");
    expect(h).not.toMatch(/accent colour/i);
  });
});
