// QC: no logo to find when the brand has no usable logo; no_cut_text gets one typographic retry (trial/free statics).
import { describe, expect, it } from "vitest";
import { noUsableLogo, wantsTypeRetry, type Check } from "../src/jobs/qc";

const fail = (...names: string[]): Check[] => names.map((name) => ({ name, pass: false, detail: "x" }));
const base = { kind: "static", locked: false, trialOrFree: true, alreadyType: false };

describe("noUsableLogo", () => {
  it("no logo file on the profile or the extraction", () => {
    expect(noUsableLogo({ logoKey: null }, {}, {})).toBe(true);
    expect(noUsableLogo(null, null, null)).toBe(true);
  });
  it("a logo file the renderer replaced with a wordmark (blank, favicon, tiny)", () => {
    expect(noUsableLogo({ logoKey: "ws/logo.png" }, {}, { render: { logo: { kind: "wordmark", box: { x: 0, y: 0, w: 1, h: 1 } } } })).toBe(true);
  });
  it("a real logo placed from its file keeps the check", () => {
    expect(noUsableLogo({ logoKey: "ws/logo.png" }, {}, { render: { logo: { kind: "file" } } })).toBe(false);
    expect(noUsableLogo({ logoKey: "ws/logo.png" }, {}, {})).toBe(false);
    expect(noUsableLogo(null, { logoKey: "ws/x.png" }, null)).toBe(false);
  });
});

describe("wantsTypeRetry", () => {
  it("keeps the old rule: image_relevant alone", () => {
    expect(wantsTypeRetry({ ...base, failed: fail("vision_image_relevant") })).toBe(true);
    expect(wantsTypeRetry({ ...base, failed: fail("vision_image_relevant", "vision_offer_clear") })).toBe(false);
  });
  it("no_cut_text alone, or with layout-level companions, retries typographic once", () => {
    expect(wantsTypeRetry({ ...base, failed: fail("vision_no_cut_text") })).toBe(true);
    expect(wantsTypeRetry({ ...base, failed: fail("vision_no_cut_text", "vision_offer_clear", "vision_one_idea") })).toBe(true);
    expect(wantsTypeRetry({ ...base, alreadyType: true, failed: fail("vision_no_cut_text") })).toBe(false); // only once
  });
  it("never when grounding, copy rules or policy checks failed, or for locked/motion/paid", () => {
    expect(wantsTypeRetry({ ...base, failed: fail("vision_no_cut_text", "grounded") })).toBe(false);
    expect(wantsTypeRetry({ ...base, failed: fail("vision_no_cut_text", "copy_rules") })).toBe(false);
    expect(wantsTypeRetry({ ...base, failed: fail("vision_no_cut_text", "vision_no_fake_testimonial") })).toBe(false);
    expect(wantsTypeRetry({ ...base, locked: true, failed: fail("vision_no_cut_text") })).toBe(false);
    expect(wantsTypeRetry({ ...base, kind: "motion", failed: fail("vision_no_cut_text") })).toBe(false);
    expect(wantsTypeRetry({ ...base, trialOrFree: false, failed: fail("vision_no_cut_text") })).toBe(false);
    expect(wantsTypeRetry({ ...base, failed: [] })).toBe(false);
  });
});

describe("shouldRejectLogo (run-wide wordmark switch)", async () => {
  const { shouldRejectLogo } = await import("../src/jobs/qc");
  const { rejectedLogoKey } = await import("../src/jobs/brandkit");
  const logoFail = { pass: false, checks: [{ name: "vision_logo_present", pass: false, detail: "No legible brand mark" }] };
  const logoOk = { pass: false, checks: [{ name: "vision_logo_present", pass: true }, { name: "grounded", pass: false }] };
  const base = { logoKey: "ws/w/brand/b/logo/a.jpg", rejectedKey: null, failedNow: true };
  it("switches on the second logo failure in the run, not the first", () => {
    expect(shouldRejectLogo({ ...base, earlierReports: [] })).toBe(false);
    expect(shouldRejectLogo({ ...base, earlierReports: [logoOk, null] })).toBe(false);
    expect(shouldRejectLogo({ ...base, earlierReports: [logoOk, logoFail] })).toBe(true);
  });
  it("never without a failure now, a logo file, or when this file is already rejected", () => {
    expect(shouldRejectLogo({ ...base, failedNow: false, earlierReports: [logoFail, logoFail] })).toBe(false);
    expect(shouldRejectLogo({ ...base, logoKey: null, earlierReports: [logoFail] })).toBe(false);
    expect(shouldRejectLogo({ ...base, rejectedKey: base.logoKey, earlierReports: [logoFail] })).toBe(false);
    // A newly uploaded logo gets its own chance.
    expect(shouldRejectLogo({ ...base, rejectedKey: "ws/w/brand/b/logo/old.jpg", earlierReports: [logoFail] })).toBe(true);
  });
  it("reads the rejected key off the run's extraction", () => {
    expect(rejectedLogoKey({ rejectedLogoKey: "k" })).toBe("k");
    expect(rejectedLogoKey({})).toBeNull();
    expect(rejectedLogoKey(null)).toBeNull();
  });
});
