import { describe, expect, it } from "vitest";
import { isPromoStarterTurn, promoBrief, promoStarterMode } from "../src/studio/promo";

const none = { uploads: 0, remix: false, launch: false };
describe("photo-led promo carrier", () => {
  it("is on unless switched off", () => {
    expect(promoStarterMode({})).toBe(true);
    expect(promoStarterMode({ STUDIO_PROMO: "starter" })).toBe(true);
    expect(promoStarterMode({ STUDIO_PROMO: "off" })).toBe(false);
  });
  it("takes a promo for a photo-rich business, not software, clips, remixes or launches", () => {
    expect(isPromoStarterTurn("Make a 15-second vertical promo for perrdaht.com, a window treatment company.", { ...none, photos: 8 })).toBe(true);
    expect(isPromoStarterTurn("Make a 15-second promo video for Pro Team Carpet Care.", { ...none, photos: 6 })).toBe(true);
    expect(isPromoStarterTurn("Make a promo for Pro Team", { ...none, photos: 3 })).toBe(false);
    expect(isPromoStarterTurn("Make a promo video for our SaaS app", { ...none, photos: 9 })).toBe(false);
    expect(isPromoStarterTurn("Make a promo", { ...none, photos: 9, uploads: 1 })).toBe(false);
    expect(isPromoStarterTurn("Make a promo", { ...none, photos: 9, remix: true })).toBe(false);
    expect(isPromoStarterTurn("Make a launch video", { ...none, photos: 9, launch: true })).toBe(false);
  });
  it("tells the agent to build from the carrier and never invent facts", () => {
    const b = promoBrief();
    expect(b).toContain("kit/starters/service-promo.html");
    expect(b).toContain("never invent");
    expect(b).toContain("Do NOT ask the user anything");
  });
});
