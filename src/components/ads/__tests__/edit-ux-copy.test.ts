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
  it("colour fields say 'Main colour' and 'Colour', never 'Accent'", () => {
    const h = renderToStaticMarkup(createElement(ColourFields, { accent: "#1A73E8", brandColors: [], theme: null, onAccent: () => undefined, onTheme: () => undefined }));
    expect(h).toContain("Main colour");
    expect(h).toContain("Light");
    expect(h).toContain("Dark");
    expect(h).not.toMatch(/accent colour/i);
  });
});
