import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ColourFields, LayoutPicker } from "../edit-ad-fields";
import { paywallLine } from "../edit-paywall-card";

const layouts = [
  { id: "quote_thought", name: "Big quote", photo: false },
  { id: "photo_caption", name: "Photo with caption", photo: true },
] as never;

describe("editor wording for people who are not technical", () => {
  it("the style list is tucked away until asked for, in plain words", () => {
    const h = renderToStaticMarkup(createElement(LayoutPicker, { layouts, current: "quote_thought", value: null, onChange: () => undefined }));
    expect(h).toContain("Try a different style");
    expect(h).toContain("now: Big quote");
    expect(h).toContain("<details");
    expect(h).not.toMatch(/<details[^>]* open/);
    expect(h).toContain("needs a photo");
    expect(h).not.toMatch(/>Layout</);
  });
  it("it opens by itself once the customer picked a different style", () => {
    const h = renderToStaticMarkup(createElement(LayoutPicker, { layouts, current: "quote_thought", value: "photo_caption", onChange: () => undefined }));
    expect(h).toMatch(/<details[^>]* open/);
  });
  it("colour fields say 'Main colour' and 'Colour', never 'Accent'", () => {
    const h = renderToStaticMarkup(createElement(ColourFields, { accent: "#1A73E8", brandColors: [], theme: null, onAccent: () => undefined, onTheme: () => undefined }));
    expect(h).toContain("Main colour");
    expect(h).toContain("Light");
    expect(h).toContain("Dark");
    expect(h).not.toMatch(/accent colour/i);
  });
  it("the paywall line is honest with and without the one-time pass", () => {
    expect(paywallLine(false)).toBe("Included with any plan.");
    expect(paywallLine(true)).toMatch(/^Included with any plan, or \$\d+ one time for 30 days of editing\.$/);
    expect(`${paywallLine(true)}${paywallLine(false)}`.toLowerCase()).not.toContain("unlimited");
  });
});
