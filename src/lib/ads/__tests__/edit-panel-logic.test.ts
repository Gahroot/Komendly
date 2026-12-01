import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AdEditPatchSchema } from "../edit-contract";
import { EDIT_LIMITS, type EditOptionsView } from "../edit-view";
import { EDIT_TABS, POLL_INTERVAL_MS, POLL_MAX_MS, applyPatchToForm, counter, formFromOptions, patchFromForm, pollDecision, precheckUpload, showEditButton, summaryOf, touchedTabs } from "../edit-panel-logic";

const opts = (over: Partial<EditOptionsView["spec"]> = {}): Pick<EditOptionsView, "spec"> => ({
  spec: { headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now", layout: "minimal_type", layoutName: "Plain words", imageKeys: [], overrides: { accent: null, theme: null, logo: null }, ...over },
});

describe("character limits match the contract schema", () => {
  it("headline/body/cta limits are the schema's own boundaries", () => {
    expect(AdEditPatchSchema.safeParse({ headline: "a".repeat(EDIT_LIMITS.headline) }).success).toBe(true);
    expect(AdEditPatchSchema.safeParse({ headline: "a".repeat(EDIT_LIMITS.headline + 1) }).success).toBe(false);
    expect(AdEditPatchSchema.safeParse({ body: "a".repeat(EDIT_LIMITS.body) }).success).toBe(true);
    expect(AdEditPatchSchema.safeParse({ body: "a".repeat(EDIT_LIMITS.body + 1) }).success).toBe(false);
    expect(AdEditPatchSchema.safeParse({ cta: "a".repeat(EDIT_LIMITS.cta) }).success).toBe(true);
    expect(AdEditPatchSchema.safeParse({ cta: "a".repeat(EDIT_LIMITS.cta + 1) }).success).toBe(false);
  });
  it("counter counts trimmed characters and flags overflow", () => {
    expect(counter("  hello ", 90)).toEqual({ label: "5 / 90", over: false });
    expect(counter("a".repeat(31), 30)).toEqual({ label: "31 / 30", over: true });
  });
});

describe("patchFromForm", () => {
  it("nothing changed -> empty", () => {
    expect(patchFromForm(opts(), formFromOptions(opts()))).toEqual({ ok: "empty" });
  });
  it("sends only what changed, trimmed; cleared body/button become null", () => {
    const f = { ...formFromOptions(opts()), headline: "  Warm bread  ", body: "", cta: "Order now" };
    expect(patchFromForm(opts(), f)).toEqual({ ok: true, patch: { headline: "Warm bread", body: null } });
  });
  it("layout, accent, theme, logo only when they differ from the current ones", () => {
    const o = opts({ layout: "stat_card", overrides: { accent: "#1A73E8", theme: "dark", logo: "show" } });
    const same = { ...formFromOptions(o), layout: "stat_card", accent: "#1a73e8", theme: "dark" as const, logo: "show" as const };
    expect(patchFromForm(o, same)).toEqual({ ok: "empty" });
    const diff = { ...same, layout: "minimal_type", accent: "#FF0000", theme: "page" as const, logo: "hide" as const };
    expect(patchFromForm(o, diff)).toEqual({ ok: true, patch: { layout: "minimal_type", accent: "#FF0000", theme: "page", logo: "hide" } });
  });
  it("photo: pick sends the key, none clears only when the ad has a photo, keep sends nothing", () => {
    const withPhoto = opts({ imageKeys: ["ws/w1/brand/b1/a.jpg"] });
    const base = formFromOptions(withPhoto);
    expect(patchFromForm(withPhoto, { ...base, photo: { mode: "keep" } })).toEqual({ ok: "empty" });
    expect(patchFromForm(withPhoto, { ...base, photo: { mode: "pick", key: "ws/w1/brand/b1/a.jpg" } })).toEqual({ ok: "empty" });
    expect(patchFromForm(withPhoto, { ...base, photo: { mode: "pick", key: "ws/w1/uploads/c1.jpg" } })).toEqual({ ok: true, patch: { imageKey: "ws/w1/uploads/c1.jpg" } });
    expect(patchFromForm(withPhoto, { ...base, photo: { mode: "none" } })).toEqual({ ok: true, patch: { imageKey: null } });
    expect(patchFromForm(opts(), { ...formFromOptions(opts()), photo: { mode: "none" } })).toEqual({ ok: "empty" });
  });
  it("plain-words errors: empty headline, over-long text", () => {
    expect(patchFromForm(opts(), { ...formFromOptions(opts()), headline: "  " })).toMatchObject({ ok: false, error: expect.stringContaining("headline") });
    expect(patchFromForm(opts(), { ...formFromOptions(opts()), cta: "x".repeat(31) })).toMatchObject({ ok: false, error: expect.stringContaining("30") });
  });
  it("every patch it builds passes the contract schema", () => {
    const r = patchFromForm(opts(), { ...formFromOptions(opts()), headline: "New", body: "b", cta: "c", layout: "stat_card", accent: "#00FF00", theme: "accent", logo: "hide", photo: { mode: "pick", key: "k" } });
    expect(r.ok).toBe(true);
    if (r.ok === true) expect(AdEditPatchSchema.safeParse(r.patch).success).toBe(true);
  });
});

describe("chat proposals fill the form", () => {
  it("applies each field, keeps what the patch doesn't mention, and the summary is describePatch's sentence", () => {
    const base = { ...formFromOptions(opts()), cta: "typed by hand" };
    const next = applyPatchToForm(base, { headline: "Warm bread", body: null, layout: "stat_card", theme: "dark", imageKey: null });
    expect(next).toMatchObject({ headline: "Warm bread", body: "", cta: "typed by hand", layout: "stat_card", theme: "dark", photo: { mode: "none" } });
    const r = patchFromForm(opts(), next);
    // "no photo" is left out: this ad has no photo, so there is nothing to clear. The typed button text stays in.
    expect(summaryOf(r)).toBe('Change headline: "Warm bread"; remove the body text; button text: "typed by hand"; layout: stat card; dark background.');
    expect(summaryOf({ ok: "empty" })).toBeNull();
  });
});

describe("polling rules", () => {
  it("1.5 s interval, 90 s budget, then timeout; a failed request just keeps waiting until then", () => {
    expect(POLL_INTERVAL_MS).toBe(1500);
    expect(POLL_MAX_MS).toBe(90_000);
    expect(pollDecision({ state: "queued" }, 0)).toBe("wait");
    expect(pollDecision({ state: "running" }, 89_999)).toBe("wait");
    expect(pollDecision({ state: "running" }, 90_000)).toBe("timeout");
    expect(pollDecision(null, 10_000)).toBe("wait");
    expect(pollDecision(null, 95_000)).toBe("timeout");
    expect(pollDecision({ state: "done" }, 95_000)).toBe("done");
    expect(pollDecision({ state: "failed" }, 1)).toBe("failed");
  });
});

describe("upload pre-check", () => {
  it("accepts jpg/png/webp under the limit only", () => {
    expect(precheckUpload({ type: "image/png", size: 1000 }, 8 * 1024 * 1024)).toBeNull();
    expect(precheckUpload({ type: "image/svg+xml", size: 1000 }, 8 * 1024 * 1024)).toMatch(/JPG, PNG or WebP/);
    expect(precheckUpload({ type: "image/jpeg", size: 9 * 1024 * 1024 }, 8 * 1024 * 1024)).toMatch(/8 MB/);
  });
});

describe("showEditButton (which cards get the Edit button)", () => {
  const ready = { kind: "static", status: "ready" } as const;
  it("shows for ready still ads that are live-editable or redo-only", () => {
    expect(showEditButton({ ...ready, editMode: "live" })).toBe(true);
    expect(showEditButton({ ...ready, editMode: "redo" })).toBe(true);
  });
  it("hides for motion, unfinished, locked, re-creating and ads with no edit mode", () => {
    expect(showEditButton({ kind: "motion", status: "ready", editMode: "live" })).toBe(false);
    expect(showEditButton({ kind: "static", status: "rendering", editMode: "live" })).toBe(false);
    expect(showEditButton({ ...ready, editMode: "live", locked: true })).toBe(false);
    expect(showEditButton({ ...ready, editMode: "live", restoring: true })).toBe(false);
    expect(showEditButton({ ...ready })).toBe(false);
  });
});

describe("the flat-ad explainer's link target exists", () => {
  it("/ads/runs/<id>#generate-more points at the Generate more card on the run page", () => {
    const panel = readFileSync(path.resolve(__dirname, "../../../components/ads/edit-ad-panel.tsx"), "utf8");
    const card = readFileSync(path.resolve(__dirname, "../../../components/ads/generate-more-form.tsx"), "utf8");
    const anchor = /\/ads\/runs\/\$\{runId\}#([a-z-]+)/.exec(panel)?.[1];
    expect(anchor).toBe("generate-more");
    expect(card).toContain(`id="${anchor}"`);
  });
});

describe("edit tabs", () => {
  it("are four, in plain words, Words first", () => {
    expect(EDIT_TABS.map((t) => t.label)).toEqual(["Words", "Look", "Photo & logo", "Ask Ozzy"]);
    expect(EDIT_TABS[0].id).toBe("words");
  });
  it("show no dot while nothing changed", () => {
    const o = opts();
    expect(touchedTabs(o, formFromOptions(o))).toEqual({ words: false, look: false, photo: false, ask: false });
  });
  it("put a dot on the tab that holds each change", () => {
    const o = opts();
    const f = formFromOptions(o);
    expect(touchedTabs(o, { ...f, headline: "Fresh bread, every day" })).toMatchObject({ words: true, look: false, photo: false });
    expect(touchedTabs(o, { ...f, cta: "" })).toMatchObject({ words: true });
    expect(touchedTabs(o, { ...f, accent: "#112233" })).toMatchObject({ words: false, look: true, photo: false });
    expect(touchedTabs(o, { ...f, theme: "dark" })).toMatchObject({ look: true });
    expect(touchedTabs(o, { ...f, layout: "big_quote_x" })).toMatchObject({ look: true });
    expect(touchedTabs(o, { ...f, logo: "hide" })).toMatchObject({ photo: true, look: false });
    expect(touchedTabs(o, { ...f, photo: { mode: "pick", key: "k1" } })).toMatchObject({ photo: true, words: false });
  });
  it("a value typed back to what it was is not a change", () => {
    const o = opts();
    const f = formFromOptions(o);
    expect(touchedTabs(o, { ...f, headline: "  Fresh bread daily  " }).words).toBe(false);
    expect(touchedTabs(o, { ...f, photo: { mode: "none" } }).photo).toBe(false); // no photo on the ad, none chosen
  });
  it("the dots and the saved patch always agree", () => {
    const o = opts({ imageKeys: ["k0"] });
    const f = { ...formFromOptions(o), body: "New body", photo: { mode: "none" } as const };
    const r = patchFromForm(o, f);
    expect(r.ok).toBe(true);
    const t = touchedTabs(o, f);
    expect(t).toMatchObject({ words: true, photo: true, look: false });
  });
});
