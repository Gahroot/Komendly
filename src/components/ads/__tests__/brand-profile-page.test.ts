// The brand profile page (/ads/brands/<id>) and the brands list (/ads/brands): plain section words, three sections with Look open,
// the bottom save bar's rules, the leave guard's rules, colour chips, and the list's rows, empty state and loading skeleton.
// Static markup + pure helpers; the browser-only parts (typing, the dialog) are covered by the helpers they call.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrandDetail } from "@/lib/ads/brand-view";
import type { BrandSummary } from "@/lib/ads/run-types";
import { PROOF_KINDS } from "@/lib/ads/brand-form";

const hooks = vi.hoisted(() => ({ brands: { data: undefined, error: undefined } as { data?: { brands: unknown[] }; error?: Error } }));
vi.mock("@/hooks/useAdBrands", () => ({ useAdBrands: () => ({ ...hooks.brands, mutate: () => undefined }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

import { AdsBrandList, BRANDS_EMPTY, BRANDS_ERROR, BrandListEmpty, BrandListRows, BrandListSkeleton } from "../ads-brand-list";
import { BRAND_FIELDS, BRAND_SECTIONS, COLOR_ROLES, JARGON, PROOF_KIND_LABELS, colorRoleLabel } from "../brand-copy";
import { BrandColorEditor } from "../brand-color-editor";
import { leavingPath, type ClickInfo } from "../brand-leave-guard";
import { BrandProfileForm, KEPT_LINE } from "../brand-profile-editor";
import { BrandSaveBar, SAVE_MESSAGES, saveBarState } from "../brand-save-bar";

const src = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
const brand = (over: Record<string, unknown> = {}): BrandDetail =>
  ({
    id: "b1", domain: "brightsmile.com", name: "Bright Smile", url: "https://brightsmile.com", logoUrl: "/api/ads/brands/b1/logo", lastReadAt: "2026-12-01T12:00:00.000Z",
    updatedAt: "2026-12-01T12:00:00.000Z",
    colors: [{ hex: "#112233", role: "primary" }, { hex: "#FFFFFF", role: "bg" }],
    fonts: [{ family: "Inter", role: "heading" }],
    audience: "Families nearby", mainOffer: "Teeth cleaning", landingPage: "https://brightsmile.com/book", voice: "Warm and friendly",
    pains: [{ text: "Hard to find a dentist", sourceUrl: "https://brightsmile.com" }],
    proof: [], facts: [{ claim: "Open Saturdays", sourceUrl: "https://brightsmile.com/hours", quote: "Open Saturdays" }],
    userEdited: {}, ...over,
  }) as unknown as BrandDetail;
const form = (b: BrandDetail = brand()) => renderToStaticMarkup(createElement(BrandProfileForm, { brand: b, onSaved: () => undefined, onRefreshed: () => undefined }));
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const attrs = (html: string, name: string) => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, "g"))].map((m) => m[1] ?? "");

beforeEach(() => {
  hooks.brands = { data: undefined, error: undefined };
});

describe("profile page: sections and plain words", () => {
  it("has three sections in order, and only Look is open", () => {
    const out = form();
    const titles = [...out.matchAll(/<h2 class="[^"]*">([^<]*)</g)].map((m) => m[1]);
    expect(titles.slice(0, 3)).toEqual(["Look", "About your business", "Facts your ads may use"]);
    expect(out.match(/<details/g)).toHaveLength(3);
    expect(out.match(/<details open=""/g)).toHaveLength(1);
    expect(out.indexOf("<details open")).toBeLessThan(out.indexOf("About your business"));
  });

  it("each section has one short helper line saying what it is for", () => {
    const out = text(form());
    for (const s of Object.values(BRAND_SECTIONS)) {
      expect(out).toContain(s.help);
      expect(s.help.length).toBeLessThan(120);
    }
    for (const f of Object.values(BRAND_FIELDS)) expect(f.help.length).toBeGreaterThan(10);
  });

  it("uses owner words for every field and none of the jargon", () => {
    const out = form();
    expect(Object.values(BRAND_FIELDS).map((f) => f.label)).toEqual([
      "Business name", "Colours", "Fonts", "Logo", "What you sell", "Who you sell to", "How you sound", "Page people go to",
      "Problems your customers have", "Reasons to trust you", "Things your ads may say",
    ]);
    const visible = [text(out), ...attrs(out, "aria-label"), ...attrs(out, "placeholder")].join(" | ");
    expect(visible).not.toMatch(JARGON);
    for (const label of ["What you sell", "Who you sell to", "How you sound", "Problems your customers have", "Reasons to trust you", "Things your ads may say"]) expect(visible).toContain(label);
    for (const old of ["Awareness", "Tone vector", "Personas", "Differentiators", "Pains", "Landing page", "Main offer", "Audience", "Voice"]) expect(text(out)).not.toContain(old);
  });

  it("proof types read as plain words, and every saved type has one", () => {
    for (const k of PROOF_KINDS) expect(PROOF_KIND_LABELS[k]).toBeTruthy();
    expect(PROOF_KIND_LABELS.testimonial).toBe("Customer review");
    expect(Object.values(PROOF_KIND_LABELS).join(" ")).not.toMatch(JARGON);
  });

  it("an empty list of reviews says what to do, and warns to use only real words", () => {
    const out = text(form());
    expect(out).toContain("No reviews or results found on your site. Add a real one from a customer if you have it.");
    expect(out).toContain("Only add words your customers really said.");
  });

  it("keeps 'Edited by you' where the owner changed something, and says edits are kept when Ozzy re-reads the site", () => {
    expect(text(form())).not.toContain("Edited by you");
    const out = text(form(brand({ userEdited: { audience: "2026-12-01T00:00:00.000Z" } })));
    expect(out).toContain("Edited by you");
    expect(out).toContain("Anything you change here is kept when Ozzy re-reads your site.");
    expect(KEPT_LINE).toBe("Anything you change here is kept when Ozzy re-reads your site.");
  });

  it("keeps the two shipped buttons: Update from my website, and Make ads for this website to the start page", () => {
    const out = form();
    expect(out).toContain("Update from my website");
    expect(out).toContain("Make ads for this website");
    expect(out).toContain('href="/ads/start?url=https%3A%2F%2Fbrightsmile.com&amp;goal=auto"');
    expect(out.indexOf("Update from my website")).toBeLessThan(out.indexOf("About your business"));
  });

  it("the logo is on a light tile, with 'Not your logo? Add yours' (png/jpg/webp only) and 'Remove logo'", () => {
    const out = form();
    expect(out).toContain('data-tile="light"');
    expect(text(out)).toContain("Not your logo? Add yours");
    expect(text(out)).toContain("Remove logo");
    expect(out).toContain('type="file"');
    expect(out).toContain('accept="image/png,image/jpeg,image/webp"');
    expect(out).not.toContain("image/svg");
  });
  it("with no logo found it says so, plainly, and offers 'Add your logo' (no Remove)", () => {
    const out = form(brand({ logoUrl: null }));
    expect(text(out)).toContain("We didn't find a logo, so your ads use your business name.");
    expect(text(out)).not.toContain("comes from your website");
    expect(text(out)).toContain("Add your logo");
    expect(text(out)).not.toContain("Remove logo");
  });

  it("has no promised results, no 'unlimited', and no ' | Komendly' in any title", () => {
    const all = [text(form()), ...Object.values(BRAND_SECTIONS).map((s) => s.help), ...Object.values(BRAND_FIELDS).map((f) => f.help)].join(" ");
    expect(all).not.toMatch(/unlimited|guarantee|ROI|more (leads|sales|customers)|double your/i);
    for (const f of ["src/app/ads/brands/page.tsx", "src/app/ads/brands/[id]/page.tsx"]) {
      expect(src(f)).toMatch(/metadata = \{ title: \{ absolute: "[^"|]+" \},/); // absolute: the root template would append the site name
      expect(src(f)).not.toContain("| Komendly");
    }
  });
});

describe("bottom save bar", () => {
  const base = { dirty: false, invalid: false, saving: false, justSaved: false };
  it("is hidden until something changes", () => {
    expect(saveBarState(base)).toMatchObject({ visible: false, tone: "hidden", canSave: false, canDiscard: false });
  });
  it("appears with 'You have unsaved changes' and a Save changes button when something changed", () => {
    expect(saveBarState({ ...base, dirty: true })).toMatchObject({ visible: true, tone: "unsaved", message: "You have unsaved changes", buttonLabel: "Save changes", canSave: true, canDiscard: true });
  });
  it("won't save a bad colour code and says how to fix it", () => {
    const s = saveBarState({ ...base, dirty: true, invalid: true });
    expect(s).toMatchObject({ visible: true, tone: "invalid", canSave: false, canDiscard: true });
    expect(s.message).toContain("#1A2B3C");
  });
  it("shows Saving… while it saves, with nothing else to press", () => {
    expect(saveBarState({ ...base, dirty: true, saving: true })).toMatchObject({ tone: "saving", buttonLabel: "Saving…", canSave: false, canDiscard: false });
  });
  it("shows Saved after a save, and a new change takes over from it", () => {
    expect(saveBarState({ ...base, justSaved: true })).toMatchObject({ visible: true, tone: "saved", buttonLabel: "Saved", canSave: false });
    expect(SAVE_MESSAGES.saved).toBe("New ads will use this. Your current ads stay as they are.");
    expect(saveBarState({ ...base, justSaved: true, dirty: true }).tone).toBe("unsaved");
  });
  it("draws the bar sticky at the bottom, hidden when there is nothing to say", () => {
    const hidden = renderToStaticMarkup(createElement(BrandSaveBar, { state: saveBarState(base), onSave: () => undefined, onDiscard: () => undefined }));
    expect(hidden).toContain("sticky");
    expect(hidden).toContain("hidden");
    const open = renderToStaticMarkup(createElement(BrandSaveBar, { state: saveBarState({ ...base, dirty: true }), onSave: () => undefined, onDiscard: () => undefined }));
    expect(open).not.toMatch(/class="[^"]*\bhidden\b/);
    expect(open).toContain("Save changes");
    expect(open).toContain("Discard");
    const saved = renderToStaticMarkup(createElement(BrandSaveBar, { state: saveBarState({ ...base, justSaved: true }), onSave: () => undefined, onDiscard: () => undefined }));
    expect(saved).toContain("New ads will use this. Your current ads stay as they are.");
    expect(saved).not.toContain("Discard");
    // One tap to a new pack that uses what was just saved.
    const withMake = renderToStaticMarkup(createElement(BrandSaveBar, { state: saveBarState({ ...base, justSaved: true }), onSave: () => undefined, onDiscard: () => undefined, makeHref: "/ads/start?url=x" }));
    expect(withMake).toContain("Make a new pack");
    expect(withMake).toContain('href="/ads/start?url=x"');
  });
  it("is wired into the page, which keeps the same save call (only the changed fields, PATCH)", () => {
    const s = src("src/components/ads/brand-profile-editor.tsx");
    expect(s).toContain("postJson<BrandDetail>(`/api/ads/brands/${brand.id}`, changes, \"PATCH\")");
    expect(s).toContain("<BrandSaveBar");
    expect(s).toContain("<BrandLeaveGuard dirty={dirty}");
  });
});

describe("leave guard", () => {
  const here = { origin: "https://komendly.com", pathname: "/ads/brands/b1", search: "" };
  const click = (over: Partial<ClickInfo> = {}): ClickInfo => ({ href: "/ads/brands", target: null, download: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...over });
  it("asks before leaving to another page in the app", () => {
    expect(leavingPath(click(), here)).toBe("/ads/brands");
    expect(leavingPath(click({ href: "https://komendly.com/ads/start?url=x&goal=auto" }), here)).toBe("/ads/start?url=x&goal=auto");
  });
  it("lets through new tabs, downloads, modified clicks, other websites and the same page", () => {
    expect(leavingPath(click({ target: "_blank" }), here)).toBeNull();
    expect(leavingPath(click({ download: true }), here)).toBeNull();
    expect(leavingPath(click({ metaKey: true }), here)).toBeNull();
    expect(leavingPath(click({ button: 1 }), here)).toBeNull();
    expect(leavingPath(click({ defaultPrevented: true }), here)).toBeNull();
    expect(leavingPath(click({ href: "https://brightsmile.com" }), here)).toBeNull();
    expect(leavingPath(click({ href: "/ads/brands/b1" }), here)).toBeNull();
  });
});

describe("colour chips", () => {
  const html = (colors: { hex: string; role: string }[]) => renderToStaticMarkup(createElement(BrandColorEditor, { colors, onChange: () => undefined }));
  it("every control is 44px, the code is shown, and there is one Add colour button", () => {
    const out = html([{ hex: "#112233", role: "primary" }, { hex: "#FFFFFF", role: "bg" }]);
    expect(out).toContain('value="#112233"');
    expect(out).toContain('value="#FFFFFF"');
    expect(out.match(/Add colour/g)).toHaveLength(1);
    expect(out.match(/relative size-11 /g)).toHaveLength(2); // the swatches
    expect(out.match(/h-11 min-w-0 flex-1 font-mono/g)).toHaveLength(2); // the codes
    expect(out.match(/<button[^>]*class="[^"]*size-11[^"]*"[^>]*aria-label="Remove colour/g)).toHaveLength(2); // the bins
    expect(out.match(/h-11 w-full min-w-0 rounded-lg/g)).toHaveLength(2); // the "used for" pickers
  });
  it("shows what each colour is for in plain words but saves the same ids", () => {
    const out = html([{ hex: "#112233", role: "primary" }, { hex: "#FFFFFF", role: "bg" }, { hex: "#000000", role: "dark" }]);
    for (const r of COLOR_ROLES) expect(out).toContain(`<option value="${r.id}"`);
    expect(out).toContain(">Main colour<");
    expect(out).toContain(">Background<");
    expect(out).toContain('<option value="dark"'); // a role we don't know is kept, not lost
    expect(colorRoleLabel("dark")).toBe("Dark");
  });
  it("flags a bad code in plain words", () => {
    expect(text(html([{ hex: "blue", role: "accent" }]))).toContain("A colour code looks like #1A2B3C.");
  });
});

describe("brands list", () => {
  const b = (over: Partial<BrandSummary> = {}): BrandSummary =>
    ({ id: "b1", domain: "brightsmile.com", name: "Bright Smile", url: "https://brightsmile.com", colors: [{ hex: "#112233", role: "primary" }, { hex: "#fff", role: "bg" }, { hex: "#eee", role: "text" }, { hex: "#abc", role: "accent" }, { hex: "#def", role: "accent" }], updatedAt: "2026-12-01T12:00:00.000Z", logoUrl: "/api/ads/brands/b1/logo", lastReadAt: "2026-12-01T12:00:00.000Z", ...over }) as BrandSummary;

  it("each row shows logo, name, domain, last updated, Update from my website and Make ads", () => {
    const out = renderToStaticMarkup(createElement(BrandListRows, { brands: [b()] }));
    expect(out).toContain("/api/ads/brands/b1/logo");
    expect(out).toContain("Bright Smile");
    expect(out).toContain("brightsmile.com");
    expect(out).toContain("Last updated Dec 1, 2026");
    expect(out).toContain("Update from my website");
    expect(out).toContain("Make ads");
    expect(out).toContain('href="/ads/brands/b1"');
    expect(out).toContain('href="/ads/start?url=https%3A%2F%2Fbrightsmile.com&amp;goal=auto"');
  });
  it("shows four colour dots on a phone", () => {
    const out = renderToStaticMarkup(createElement(BrandListRows, { brands: [b()] }));
    expect(out).toMatch(/sm:hidden"><div[^>]*aria-label="Brand colours: #112233, #fff, #eee, #abc, #def"[^>]*>(<span[^>]*><\/span>){4}<\/div>/);
  });
  it("the compact version (limit) has no buttons line", () => {
    const out = renderToStaticMarkup(createElement(BrandListRows, { brands: [b(), b({ id: "b2" })], limit: 1 }));
    expect(out).not.toContain("Make ads");
    expect(out).not.toContain("b2");
  });
  it("no brands: one line and a Paste your website button to /ads/app", () => {
    hooks.brands = { data: { brands: [] }, error: undefined };
    const out = renderToStaticMarkup(createElement(AdsBrandList));
    expect(out).toContain(BRANDS_EMPTY);
    expect(out).toContain("Paste your website");
    expect(out).toContain('href="/ads/app"');
    expect(out).not.toContain("<ul");
    expect(renderToStaticMarkup(createElement(BrandListEmpty))).toContain("Paste your website");
  });
  it("while loading: a skeleton shaped like the rows, no empty state flash", () => {
    const out = renderToStaticMarkup(createElement(AdsBrandList));
    expect(out).toContain('aria-busy="true"');
    expect(out).not.toContain("Paste your website");
    expect(renderToStaticMarkup(createElement(BrandListSkeleton, { rows: 3 })).match(/<li /g)).toHaveLength(3);
  });
  it("on an error: plain words and a Try again button", () => {
    hooks.brands = { data: undefined, error: new Error("x") };
    const out = text(renderToStaticMarkup(createElement(AdsBrandList)));
    expect(out).toContain(BRANDS_ERROR);
    expect(out).toContain("Try again");
    expect(BRANDS_ERROR).not.toMatch(/Refresh/);
  });
  it("the page reads 'Your brands', not 'Brand profiles'", () => {
    const page = src("src/app/ads/brands/page.tsx");
    expect(page).toContain("Your brands");
    expect(page).not.toContain("Brand profiles");
  });
});
