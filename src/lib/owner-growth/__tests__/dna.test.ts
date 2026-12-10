import { describe, expect, it } from "vitest";
import bm from "./fixtures/blackmountain-brandprofile.json";
import { briefSchema, parseBrief } from "../contracts";
import { briefGaps, proposeBrief, sampleInquiry } from "../onboarding";
import { normalizeInbound } from "../inbound";
import { brandTheme, briefFromDna, cleanQuote, contrast, firstOffer, inferBusinessType, matchMove, movesFor, pickQuotes, sampleEmail, voiceChips, winText } from "../dna";

const BM = bm[0]!;
const plumber = {
  landingPage: null, name: "Rapid Rooter Plumbing", url: "https://rapidrooter.example", mainOffer: "Drain cleaning, water heater repair and emergency plumbing",
  audience: "Homeowners in Austin and Round Rock",
  facts: [{ claim: "We serve 78701, 78702, 78703, 78704 and 78745." }, { claim: "Licensed and insured, free estimates." }, { claim: "Same-day service available." }],
  proof: [{ kind: "testimonial", text: "Fixed our water heater the same day." }],
};
const store = {
  landingPage: null, name: "Kettle & Fern", url: "https://kettleandfern.example", mainOffer: "Small-batch loose leaf teas and brewing gear for your online store order, free shipping over $40",
  audience: "Tea lovers across the US", facts: [{ claim: "Shop now: new autumn collection in stock." }, { claim: "Add to cart and checkout with Shop Pay. Built on Shopify." }], proof: [],
};

describe("business type inference", () => {
  it("Black Mountain (consulting, AI systems, fund admin) -> professional service, booked consultation", () => {
    const g = inferBusinessType(BM, proposeBrief(BM).zips);
    expect(g.type).toBe("professional_service");
    const brief = briefFromDna({ brief: parseBrief({}), proposal: proposeBrief(BM), edits: {}, inferred: g.type });
    expect(brief.successDefinition).toBe("booked_consult");
    expect(winText(brief.successDefinition!, g.type)).toBe("a booked consultation");
  });
  it("a ZIP-heavy plumber -> local service, booked estimate", () => {
    const g = inferBusinessType(plumber, proposeBrief(plumber).zips);
    expect(g.type).toBe("local_service");
    const brief = briefFromDna({ brief: parseBrief({}), proposal: proposeBrief(plumber), edits: {}, inferred: g.type });
    expect(brief).toMatchObject({ successDefinition: "booked_estimate", reach: "local", businessType: "local_service" });
    expect(brief.serviceZips).toEqual(expect.arrayContaining(["78701", "78745"]));
  });
  it("a Shopify store -> online store, paid order", () => {
    const g = inferBusinessType(store);
    expect(g.type).toBe("online_store");
    const brief = briefFromDna({ brief: parseBrief({}), proposal: proposeBrief(store), edits: {}, inferred: g.type });
    expect(brief.successDefinition).toBe("paid_job");
    expect(winText(brief.successDefinition!, g.type)).toBe("a paid order");
    expect(brief.reach).toBe("online");
  });
});

describe("Looks good = confirm with defaults", () => {
  it("never fails validation on the real Black Mountain read (long offer, 20 facts, 12 proof items)", () => {
    const proposal = proposeBrief(BM);
    const brief = briefFromDna({ brief: parseBrief({}), proposal, edits: {}, inferred: "professional_service", siteUrl: BM.url });
    const body = { brief, confirm: true };
    expect(briefSchema.safeParse(body.brief).success).toBe(true);
    expect(briefGaps(brief)).toEqual([]);
    expect(brief.offer!.length).toBeLessThanOrEqual(300);
    expect(brief.businessName).toBe("Black Mountain Solutions");
    expect(brief.serviceZips).toEqual([]); // professional: no service area asked or set
  });
  it("still validates when the owner pastes a huge offer and the site said nothing", () => {
    const brief = briefFromDna({ brief: parseBrief({}), proposal: null, edits: { offer: "x ".repeat(2000), type: "online_store" }, inferred: "professional_service" });
    expect(briefSchema.safeParse(brief).success).toBe(true);
    expect(briefGaps(brief)).toEqual([]);
    expect(brief.successDefinition).toBe("paid_job");
    const empty = briefFromDna({ brief: parseBrief({}), proposal: null, edits: {}, inferred: "professional_service" });
    expect(briefGaps(empty)).toEqual([]);
  });
  it("switching type after confirming resets the win to that type's default unless the owner picked one", () => {
    const first = briefFromDna({ brief: parseBrief({}), proposal: null, edits: {}, inferred: "professional_service" });
    expect(briefFromDna({ brief: first, proposal: null, edits: { type: "local_service" }, inferred: "professional_service" }).successDefinition).toBe("booked_estimate");
    expect(briefFromDna({ brief: first, proposal: null, edits: { type: "local_service", success: "accepted_quote" }, inferred: "professional_service" }).successDefinition).toBe("accepted_quote");
  });
});

describe("DNA card content from the real read", () => {
  it("cleans scraped quotes and keeps who said them", () => {
    const q = pickQuotes(BM.proof);
    expect(q).toHaveLength(3);
    expect(q[0]).toMatchObject({ attribution: "Nata Lauti, Owner of Best Concrete Utah" });
    expect(q[1]!.quote.startsWith("In my time with Elijah")).toBe(true);
    expect(cleanQuote("Michael Swan Top REALTOR \"Elijah brought a fresh perspective.")).toBe("Elijah brought a fresh perspective.");
  });
  it("voice chips, first offer, brand colours with readable ink", () => {
    expect(voiceChips(BM.voice)).toEqual(["Practical", "Direct", "Problem-first", "Focused on business outcomes"]);
    expect(firstOffer(BM.mainOffer)).toBe("Tech consulting");
    const t = brandTheme(BM.colors);
    expect(t.primary).toBe("#023859");
    expect(contrast(t.primary, t.primaryInk)).toBeGreaterThanOrEqual(4.5);
  });
  it("moves fit the type; the prompt box routes to a move", () => {
    expect(movesFor("professional_service").map((m) => m.id)).toEqual(["reply", "ads", "proposals"]);
    expect(movesFor("local_service").map((m) => m.id)).toContain("rebook");
    expect(movesFor("online_store").map((m) => m.id)).toContain("checkout");
    expect(matchMove("more Facebook ads please", movesFor("professional_service"))).toBe("ads");
    expect(matchMove("faster replies to leads", movesFor("local_service"))).toBe("reply");
    expect(matchMove("knit me a sweater", movesFor("local_service"))).toBeNull();
    const s = sampleEmail("proposals", { businessName: "Black Mountain Solutions", offer: BM.mainOffer });
    expect(s.text).toContain("tech consulting");
    expect(s.text.trim().endsWith("Black Mountain Solutions")).toBe(true);
  });
  it("the sample inquiry for a professional service reads naturally and normalizes as a test", () => {
    const brief = briefFromDna({ brief: parseBrief({}), proposal: proposeBrief(BM), edits: {}, inferred: "professional_service" });
    const body = sampleInquiry(brief, "owner@bm.test");
    expect(String(body.message)).toMatch(/^Hi, I run a small team and we're looking for help with tech consulting\./);
    const n = normalizeInbound(body, { now: Date.now(), hash: (s: string) => s });
    expect(n.ok && n.value.mode).toBe("test");
  });
});
