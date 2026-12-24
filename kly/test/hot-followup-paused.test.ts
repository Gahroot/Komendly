// Growth Autopilot paused fallback (simulated via ADS_AUTOPILOT_ON_SALE_TEST=0): the hot follow-up offers the free pack and
// Ozzy Ad Department (they post the ads themselves), never done for you, and still passes the shared copy guard.
import { afterAll, describe, expect, it, vi } from "vitest";
import type { HotCopyContext } from "../src/hot-followup";
import { bodyWordCount, COPY_STYLE_GUIDE } from "../../src/lib/ads/outbound/copy";

const prevEnv = process.env.ADS_AUTOPILOT_ON_SALE_TEST;
process.env.ADS_AUTOPILOT_ON_SALE_TEST = "0";
vi.resetModules();
const { buildHotFollowup, checkHotFollowup, HOT_FOLLOWUP_TEMPLATE, OFFER_PRICES } = await import("../src/hot-followup");
const { AUTOPILOT_SELLING, DIY_PRICE_LINE, PUBLIC_OFFER } = await import("../../src/lib/ads/public-offer");

const ctx: HotCopyContext = { businessName: "ACME ROOFING LLC", claimUrl: "https://www.komendly.com/g/claimtoken0123456789ab", unsubscribeUrl: "https://www.komendly.com/u/unsubtoken0123456789ab", postalAddress: "1 Test St, Detroit, MI 48000", firstSubject: "made you something", senderName: "Nolan" };

afterAll(() => {
  if (prevEnv === undefined) delete process.env.ADS_AUTOPILOT_ON_SALE_TEST;
  else process.env.ADS_AUTOPILOT_ON_SALE_TEST = prevEnv;
  vi.resetModules();
});

describe("hot follow-up while Growth Autopilot is paused", () => {
  const mail = buildHotFollowup(ctx);
  const body = mail.text.split("\n--\n")[0]!;
  it("offers the free pack and Ozzy Ad Department only", () => {
    expect(AUTOPILOT_SELLING).toBe(false);
    expect(body).not.toMatch(/done[- ]for[- ]you|run the ads for you|founding|\$297|Growth Autopilot|set it up/i);
    expect(body).toContain(`${PUBLIC_OFFER.freeAds} free ads`);
    expect(body).toContain(DIY_PRICE_LINE);
    expect(body).toMatch(/You post them yourself/);
    expect(body).toMatch(/within 72 hours of your free ads/);
    expect(OFFER_PRICES).toEqual(["$97", "$197"]);
    expect([...HOT_FOLLOWUP_TEMPLATE.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()).toEqual(["business", "link"]);
  });
  it("passes the copy guard and stays short", () => {
    expect(checkHotFollowup(mail, ctx)).toBeNull();
    expect(bodyWordCount(mail.text)).toBeLessThanOrEqual(110);
  });
  it("Kly's strategist is told never to offer done for you", () => expect(COPY_STYLE_GUIDE).toMatch(/Never offer to run, launch or manage their ads/));
});
