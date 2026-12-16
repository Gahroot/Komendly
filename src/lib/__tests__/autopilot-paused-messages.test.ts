// Growth Autopilot paused fallback (simulated via ADS_AUTOPILOT_ON_SALE_TEST=0): no email, AI facts pack or automated
// message may offer it when the switch is off; they point to Ozzy Ad Department or the $9 unlock instead.
import { describe, expect, it, vi } from "vitest";
vi.hoisted(() => { process.env.ADS_AUTOPILOT_ON_SALE_TEST = "0"; });
import { AUTOPILOT_ON_SALE } from "@/lib/ads/billing-config";
import { ANSWER_FACTS } from "@/lib/ads/auto-reply";
import { COPY_SYSTEM, OFFER_PROMISE, ALLOWED_PRICES } from "@/lib/ads/lifecycle/copy";
import { autopilotOfferFor } from "@/lib/ads/lifecycle/offers";
import { unlockEmail, UNLOCK_KINDS } from "@/lib/ads/lifecycle/unlock-emails";
import { modalOfferState } from "@/lib/ads/offer-value";
import { COPY_STYLE_GUIDE } from "@/lib/ads/outbound/copy";
import { nextBestAction } from "@/lib/customer-intel/next-action";
import { PRODUCTS } from "@/lib/exec/context";
import { reportFacts } from "@/lib/growth/ad-check";
import { HARD_RULES, PRODUCT_FACTS } from "@/lib/growth/review-gate";
import { FACT_TOKENS } from "@/lib/offer-intel/facts";
import { payloadProblems, sanitizePayload } from "@/lib/offer-intel/surfaces";
import { OFFER_EXPERIMENTS } from "@/lib/offer-intel/variants";
import { productFacts } from "@/lib/ops/agent/facts";
import { KB } from "@/lib/ops/kb";
import { checkNote, DAY } from "@/lib/revenue-lifecycle/core";
import { expansionDue, type ExpansionInput } from "@/lib/revenue-lifecycle/expansion";
import { autopilotEligible, BRIDGE_SUBJECTS, nurtureNote, OBJECTIONS, type NurtureInput } from "@/lib/revenue-lifecycle/nurture";
import { PRODUCT_CHANGES } from "@/lib/revenue-lifecycle/reactivation";

/** Selling/describing done-for-you as available. */
const SELLS_DFY = /growth autopilot|marketing team|done[- ]for[- ]you|we run|run (them|these|your ads) for you|put them live|\$297|founding/i;
const now = new Date("2026-12-02T12:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * DAY);
const sup = { test: false, unsubscribed: false, replied: false, paid: false };

describe("Growth Autopilot paused: automated messages", () => {
  it("the switch is off", () => expect(AUTOPILOT_ON_SALE).toBe(false));

  it("$9 unlock emails pitch only Ozzy Ad Department, with the real price", () => {
    for (const kind of UNLOCK_KINDS) {
      for (const diyFirstMonthOpen of [true, false]) {
        const m = unlockEmail({ kind, firstName: "Sam", brandName: "Acme", packUrl: "https://k/p", offerUrl: "https://k/p?offer=autopilot", pricingUrl: "https://k/pricing", unsubscribeUrl: "https://k/u", autopilotOpen: true, diyFirstMonthOpen, autopilotExpiresAt: ago(-2), diyExpiresAt: diyFirstMonthOpen ? ago(-1) : null });
        expect(`${m.subject}\n${m.text}`).not.toMatch(SELLS_DFY);
        expect(m.text).not.toContain("offer=autopilot");
        expect(m.text).toContain("Ozzy Ad Department");
        expect(m.text).toMatch(/You post the ads yourself/);
        expect(m.text).toContain("https://k/pricing");
        expect(m.text).toMatch(/30-day full refund/);
        if (diyFirstMonthOpen) expect(m.text).toMatch(/\$97 the first month, then \$197\/month/);
        else { expect(m.text).toContain("$197/month"); expect(m.text).not.toContain("$97"); }
      }
    }
  });

  it("lifecycle AI copy facts never offer done for you; $297 is not an allowed price", () => {
    expect(OFFER_PROMISE).not.toMatch(/Growth Autopilot|founding/);
    expect(COPY_SYSTEM).not.toMatch(/Growth Autopilot|Marketing Team/);
    expect(ALLOWED_PRICES.has("$297")).toBe(false);
    expect(ALLOWED_PRICES.has("$197")).toBe(true);
    expect(autopilotOfferFor({ trialCompletedAt: ago(1), offerExtendedUntil: null, autopilotLaunchUsed: false }, now).open).toBe(false);
  });

  it("nurture emails pitch Ozzy Ad Department and pass the note checks", () => {
    const i: NurtureInput = { userId: "u", firstName: "Sam", trade: "roofers", isBusiness: true, source: "facebook", packFinishedAt: ago(3), packFailed: false, downloaded: true, returned: false, adInsight: null, brandName: "Acme", suppression: sup, sends: [], nurtureSent: [], autopilotUsed: false, appUrl: "https://www.komendly.com", unsubscribeUrl: "https://www.komendly.com/u/x" };
    expect(autopilotEligible(i, now)).toBe(false);
    expect(Object.values(BRIDGE_SUBJECTS).join(" ")).not.toMatch(/run them/);
    const notes = [nurtureNote(i, { kind: "n2_bridge" }, now, "a"), nurtureNote(i, { kind: "n2_bridge" }, now, "b"), ...OBJECTIONS.map((o) => nurtureNote(i, { kind: "n3_objection", objection: o }, now)), ...OBJECTIONS.map((o) => nurtureNote(i, { kind: "n5_close", objection: o }, now))];
    for (const n of notes) {
      expect(`${n.subject}\n${n.text}`).not.toMatch(SELLS_DFY);
      expect(n.text).not.toContain("/ads/team");
      expect(checkNote(n)).toBeNull();
    }
    expect(notes[0].text).toContain("Ozzy Ad Department");
    expect(notes[0].text).toContain("/ads/pricing");
  });

  it("the DIY -> Autopilot upsell never sends and the 'what changed' list drops Autopilot", () => {
    const e: ExpansionInput = { firstName: "Sam", plan: "ad_department", active: true, paidSince: ago(30), downloads14d: 5, distinctBrandDomains: 1, referralUrl: null, firstDownloadAt: null, suppression: sup, sends: [], expansionSent: [], appUrl: "https://k", unsubscribeUrl: "https://k/u" } as ExpansionInput;
    expect(expansionDue(e, now)).toBeNull();
    expect(PRODUCT_CHANGES.map((c) => c.line).join(" ")).not.toMatch(/Growth Autopilot/);
  });

  it("support KB, ops-agent facts and the auto-reply facts never offer it", () => {
    for (const e of KB) expect(e.answer).not.toMatch(SELLS_DFY);
    const facts = productFacts();
    expect(facts.map((f) => f.id)).not.toContain("offer.hero_price");
    expect(facts.find((f) => f.id === "offer.autopilot_paused")?.text).toMatch(/not open to new customers/);
    for (const f of facts.filter((x) => x.id !== "offer.autopilot_paused")) expect(f.text).not.toMatch(/\$297|founding|we run|Marketing Team includes/i);
    expect(ANSWER_FACTS).not.toMatch(/\$297|founding/);
    expect(ANSWER_FACTS).toContain("Ozzy Ad Department");
  });

  it("AI reviewer, ad-check and exec facts treat it as not for sale", () => {
    expect(HARD_RULES.join(" ")).toMatch(/NOT for sale/);
    expect(HARD_RULES.join(" ")).not.toMatch(/\$297/);
    expect(PRODUCT_FACTS.join(" ")).not.toMatch(/\$297|runs the customer's/);
    const r = { pageName: "P", pageId: "1", scannedAt: "x", score: 1, checks: [], liveCount: 0, oldestDays: null, fatigued: [], rivals: [] } as unknown as Parameters<typeof reportFacts>[0];
    expect(reportFacts(r)).not.toMatch(/\$297|runs the customer's/);
    expect(PRODUCTS.find((p) => p.id === "growth_autopilot")?.role).toMatch(/PAUSED/);
  });

  it("cold-email style guide, offer experiments and offer modal never sell it", () => {
    expect(COPY_STYLE_GUIDE).toMatch(/Never offer to run/);
    expect(OFFER_EXPERIMENTS).toEqual([]);
    expect(Object.keys(FACT_TOKENS)).not.toContain("{monthly}");
    expect(sanitizePayload("home_hero", { sub: "Like them? We run them on Facebook and Instagram." })).toBeNull();
    expect(sanitizePayload("unlock_upsell", { firstMonth: "{first} then {monthly}/month" })).toBeNull();
    expect(sanitizePayload("autopilot_card", { guaranteePlacement: "above_button" })).toBeNull();
    expect(payloadProblems("autopilot_card", { guaranteePlacement: "above_button" }).join(" ")).toMatch(/closed/);
    expect(sanitizePayload("unlock_upsell", { firstMonth: "{diyFirst} the first month, then {diyMonthly}/month" })).toEqual({ firstMonth: "$97 the first month, then $197/month" });
    expect(modalOfferState({ autopilotLead: true, lockedAds: 0, unlockAvailable: false, launchOpen: false, autopilotLaunch: true })).toBe("none");
  });

  it("next best action never tells a do-it-yourself customer that Ozzy puts ads live", () => {
    const a = nextBestAction({ paid: true, runStatus: "completed", readyAds: 5, downloaded: true });
    expect(a.id).toBe("post_ads");
    expect(a.body).not.toMatch(/set them up for you/);
    expect(nextBestAction({ paid: true, runStatus: "completed", downloaded: true, metaConnected: true }).id).toBe("go_live");
  });
});
