import { describe, expect, it } from "vitest";
import { COPY_DOCTRINE, copyProblems, ctaProblem, sourceText } from "../src/prompts/copy-rules";
import { PLAN_SYSTEM } from "../src/prompts/plan";
import { GROUNDING_SYSTEM, VISION_SYSTEM } from "../src/prompts/qc";
import { COPY_CHECKS } from "../src/jobs/revise";

const src = sourceText({ audience: "Birmingham homeowners", mainOffer: "Free roof inspection", facts: [{ claim: "Roof repairs from $450", quote: "Repairs from $450" }, { claim: "4.9 stars on Google" }] });
const clean = { headline: "Birmingham homeowners: is that ceiling stain new?", body: "Free roof inspection, booked in a minute.", cta: "Book your free inspection" };

describe("copy rules", () => {
  it("passes specific, grounded copy", () => {
    expect(copyProblems(clean, src, { requireCta: true })).toEqual([]);
    expect(copyProblems({ ...clean, body: "Repairs from $450, rated 4.9 stars." }, src)).toEqual([]);
  });

  it("flags vague, missing and long CTAs", () => {
    expect(ctaProblem("Learn more", false)).toMatch(/vague/);
    expect(ctaProblem("Click here!", false)).toMatch(/vague/);
    expect(ctaProblem("Don’t miss out →", false)).toMatch(/vague/);
    expect(ctaProblem(undefined, true)).toMatch(/no CTA/);
    expect(ctaProblem(undefined, false)).toBeNull();
    expect(ctaProblem("Book your free roof check today please", false)).toMatch(/too long/);
    expect(ctaProblem("Reserve a table", true)).toBeNull();
  });

  it("flags urgency the business never stated, allows it when the data has it", () => {
    expect(copyProblems({ ...clean, body: "Only 3 spots left this week." }, src).join()).toMatch(/invented urgency/);
    expect(copyProblems({ ...clean, body: "Offer ends Friday." }, src).join()).toMatch(/invented urgency/);
    const real = sourceText({ mainOffer: "Spring roof check, limited to 10 homes a week" });
    expect(copyProblems({ ...clean, body: "Limited spots each week." }, real).filter((p) => /urgency/.test(p))).toEqual([]);
  });

  it("flags guaranteed outcomes", () => {
    expect(copyProblems({ ...clean, headline: "Guaranteed leads for Leeds plumbers" }, src).join()).toMatch(/outcome/);
    expect(copyProblems({ ...clean, body: "We guarantee more customers." }, src).join()).toMatch(/outcome/);
    expect(copyProblems({ ...clean, body: "Double your bookings." }, src).join()).toMatch(/outcome/);
  });

  it("flags personal-attribute callouts (Meta policy)", () => {
    expect(copyProblems({ ...clean, headline: "Are you overweight?" }, src).join()).toMatch(/personal-attribute/);
    expect(copyProblems({ ...clean, headline: "Do you have debt?" }, src).join()).toMatch(/personal-attribute/);
    expect(copyProblems({ ...clean, headline: "Fix your back pain fast" }, src).join()).toMatch(/personal-attribute/);
  });

  it("flags prices, counts and ratings not in the business data", () => {
    expect(copyProblems({ ...clean, body: "Repairs from $299." }, src).join()).toMatch(/\$299/);
    expect(copyProblems({ ...clean, body: "Trusted by 500 happy customers." }, src).join()).toMatch(/500/);
    expect(copyProblems({ ...clean, body: "Save 20% this month." }, src).join()).toMatch(/20%/);
    // Times in a buyer scene are not claims.
    expect(copyProblems({ ...clean, headline: "2am, and the ceiling is dripping again" }, src)).toEqual([]);
  });

  it("is wired into the planner and QC prompts", () => {
    expect(PLAN_SYSTEM).toContain(COPY_DOCTRINE);
    expect(VISION_SYSTEM).toMatch(/- audience_callout:/);
    expect(GROUNDING_SYSTEM).toMatch(/spots left/);
    expect(COPY_CHECKS).toEqual(expect.arrayContaining(["copy_rules", "vision_audience_callout"]));
  });
});

describe("plan gate", () => {
  it("problemsFor flags copy-rule breaks so the slot is rewritten", async () => {
    const { problemsFor } = await import("../src/jobs/plan");
    const ad = (headline: string, cta?: string) => ({ slot: 0, angle: headline, hook: "", headline, cta, claims: [], visual: { concept: "", assetKeys: [], layout: "", generateImagery: false } });
    const probs = problemsFor([ad("Birmingham homeowners, that stain is spreading", "Book your free inspection"), ad("Leeds cafe lovers, only 2 tables left tonight", "Learn more")], [], src);
    expect(probs.get(0)).toBeUndefined();
    expect(probs.get(1)).toMatch(/vague CTA/);
    expect(probs.get(1)).toMatch(/invented urgency/);
  });
});

import { categoryProblems } from "../src/prompts/copy-rules";
describe("category grounding", () => {
  const max = "Maxteriors Exterior Lighting. Custom outdoor lighting design and installation for Metro Detroit homes and businesses, including landscape, permanent LED, bistro, and Christmas lighting. I want my patio to feel warm and welcoming after dark.";
  it("flags a setting the business never mentions (room copy for an exterior lighting company)", () => {
    expect(categoryProblems("Which lighting fits this room?", max).join()).toMatch(/"room" contradicts what this business does/);
    expect(copyProblems({ headline: "I need lighting for this room", cta: "Get a free quote" }, max).join()).toMatch(/"room"/);
  });
  it("accepts settings the business's own data names", () => {
    expect(categoryProblems("Your patio, lit for every evening outdoors", max)).toEqual([]);
    expect(categoryProblems("A brighter room for reading", "We sell lamps for every room of the house.")).toEqual([]);
    expect(categoryProblems("Is that ceiling stain new?", "Free roof inspection")).toEqual([]); // no stated exterior positioning
    expect(categoryProblems("Make your backyard glow", "Interior design for living rooms and kitchens").join()).toMatch(/"backyard"/);
  });
});
