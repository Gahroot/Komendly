import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { briefSchema } from "../contracts";
import { normalizeInbound } from "../inbound";
import { briefGaps, installSnippets, milestoneMinutes, proposeBrief, sampleInquiry } from "../onboarding";
import { optOutToken, verifyOptOutToken, withOptOut } from "../pipeline";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");

describe("proposeBrief (website read -> sourced proposal)", () => {
  const profile = {
    url: "https://acme.test", name: "Acme Plumbing", audience: "Homeowners in older houses", mainOffer: "Drain cleaning and repair", landingPage: "https://acme.test/drains",
    facts: [
      { claim: "Licensed and insured since 1998", sourceUrl: "https://acme.test/about" },
      { claim: "We offer water heater installation", sourceUrl: "https://acme.test/services" },
      { claim: "Serving Austin ZIPs 78701, 78702 and 78703", sourceUrl: "https://acme.test/area" },
      { claim: "Open Monday to Friday 8am to 6pm", sourceUrl: "https://acme.test/contact" },
      { nope: true },
    ],
    proof: [{ text: "4.9 stars from 300 Google reviews", sourceUrl: "https://acme.test/reviews" }],
  };
  it("keeps every item's source and marks model guesses as assumptions", () => {
    const p = proposeBrief(profile);
    expect(p.businessName).toMatchObject({ text: "Acme Plumbing", sourceUrl: "https://acme.test", assumed: false });
    expect(p.offers[0]).toMatchObject({ text: "Drain cleaning and repair", sourceUrl: "https://acme.test/drains", assumed: true });
    expect(p.offers.map((o) => o.text)).toContain("We offer water heater installation");
    expect(p.buyer).toMatchObject({ assumed: true });
    expect(p.serviceArea).toMatchObject({ sourceUrl: "https://acme.test/area" });
    expect(p.zips).toEqual(["78701", "78702", "78703"]);
    expect(p.hours).toMatchObject({ text: "Open Monday to Friday 8am to 6pm", sourceUrl: "https://acme.test/contact" });
    expect(p.proof).toEqual([expect.objectContaining({ text: "4.9 stars from 300 Google reviews", sourceUrl: "https://acme.test/reviews" })]);
    expect(p.facts).toHaveLength(4);
    expect(p.missing).toEqual(["how many new jobs you can take a week", "what counts as a win for you"]);
  });
  it("an empty read lists what's missing instead of inventing it", () => {
    const p = proposeBrief({ url: "https://x.test", name: null, audience: null, mainOffer: null, landingPage: null, facts: "garbage", proof: null });
    expect(p).toMatchObject({ businessName: null, offers: [], buyer: null, serviceArea: null, hours: null, zips: [] });
    expect(p.missing).toEqual(expect.arrayContaining(["what you sell (your main offer or service)", "who your best customers are"]));
  });
});

describe("briefGaps", () => {
  it("lists what the owner still has to confirm", () => {
    expect(briefGaps(briefSchema.parse({}))).toEqual(["one offer or service", "what counts as success"]);
    // Online / national / global businesses have no service area, hours or capacity: never required.
    expect(briefGaps(briefSchema.parse({ offer: "AI consulting", successDefinition: "booked_consult", reach: "online" }))).toEqual([]);
    expect(briefGaps(briefSchema.parse({ offer: "x", successDefinition: "paid_job", serviceArea: "Austin", hours: "9-5", capacityPerWeek: 0 }))).toEqual([]);
  });
});

describe("milestoneMinutes", () => {
  const T = Date.parse("2026-12-09T10:00:00Z");
  it("measures wall-clock minutes from signup; first action = earlier of test or live", () => {
    const m = milestoneMinutes({ signupAt: T, briefConfirmedAt: T + 8 * 60_000, firstTestActionAt: T + 14.5 * 60_000, firstLiveActionAt: T + 2 * 3_600_000, firstVerifiedResultAt: null });
    expect(m).toEqual({ toBrief: 8, toFirstTest: 14.5, toFirstLive: 120, toFirstVerified: null, firstActionWithin30: true });
    expect(milestoneMinutes({ signupAt: T, briefConfirmedAt: null, firstTestActionAt: T + 45 * 60_000, firstLiveActionAt: null, firstVerifiedResultAt: null }).firstActionWithin30).toBe(false);
    expect(milestoneMinutes({ signupAt: null, briefConfirmedAt: null, firstTestActionAt: T, firstLiveActionAt: null, firstVerifiedResultAt: null }).firstActionWithin30).toBeNull();
  });
});

describe("install snippets + sample inquiry", () => {
  const url = "https://www.komendly.com/api/ads/inbound/ws1/tok";
  it("every snippet carries the workspace URL", () => {
    const s = installSnippets(url, "78701");
    expect(s.elementor.join(" ")).toContain(url);
    expect(s.elementor.join(" ")).toMatch(/Actions After Submit/);
    expect(s.zapier.join(" ")).toContain(url);
    expect(s.htmlForm).toContain(`action="${url}"`);
    expect(s.fetchCode).toContain(`fetch("${url}"`);
    expect(s.testCurl).toContain('"test":true');
  });
  it("the sample inquiry is a labelled test that normalizes cleanly", () => {
    const body = sampleInquiry(briefSchema.parse({ offer: "Drain cleaning", serviceZips: ["78701"] }), "owner@acme.test");
    const n = normalizeInbound(body, { now: Date.now(), hash });
    expect(n.ok && n.value).toMatchObject({ mode: "test", zip: "78701", contactEmail: "owner@acme.test", service: "drain cleaning" });
  });
});

describe("Elementor webhook payload (form-encoded, field labels as keys)", () => {
  it("maps labels and drops visitor IP / user agent", () => {
    const body = { Name: "Jane Doe", Email: "Jane@Example.com", Phone: "555-0100", "Zip Code": "78701", Message: "Leaky faucet", form_id: "abc", form_name: "Contact", Date: "December 9, 2026", Time: "10:00 am", "Page URL": "https://acme.test/contact", "User Agent": "Mozilla", "Remote IP": "1.2.3.4", "Powered by": "Elementor" };
    const n = normalizeInbound(body, { now: Date.now(), hash });
    expect(n.ok).toBe(true);
    if (!n.ok) return;
    expect(n.value).toMatchObject({ contactName: "Jane Doe", contactEmail: "jane@example.com", contactPhone: "555-0100", zip: "78701", message: "Leaky faucet", mode: "live" });
    expect(n.value.details).toEqual({ form_id: "abc", form_name: "Contact", page_url: "https://acme.test/contact" });
  });
});

describe("opt-out tokens", () => {
  it("round-trips, rejects tampering and a missing secret", () => {
    const t = optOutToken("opp_1", "s");
    expect(verifyOptOutToken(t, "s")).toBe("opp_1");
    expect(verifyOptOutToken(t, "other")).toBeNull();
    expect(verifyOptOutToken(t.replace("opp_1", "opp_2"), "s")).toBeNull();
    expect(verifyOptOutToken(t, null)).toBeNull();
    expect(verifyOptOutToken("garbage", "s")).toBeNull();
  });
  it("footer names the business and the link", () => {
    expect(withOptOut("Hi", "Acme", "https://x/opt")).toBe("Hi\n\n--\nYou're getting this one reply because you contacted Acme. To get no more emails from us: https://x/opt");
  });
});

describe("brief tolerates long website copy (prod bug 10 Dec: 190-char main offer copied into services)", () => {
  it("clips instead of rejecting", () => {
    const long = "Tech consulting, private AI systems, business automation, websites, business development, and fund administration that remove operational bottlenecks and help businesses grow and scale.";
    const b = briefSchema.parse({ offer: long, services: [long], businessName: "x".repeat(200) });
    expect(b.services[0]).toBe(long);
    expect(b.businessName!.length).toBeLessThanOrEqual(120);
    expect(briefSchema.parse({ services: ["y".repeat(500)] }).services[0].length).toBeLessThanOrEqual(300);
  });
});
