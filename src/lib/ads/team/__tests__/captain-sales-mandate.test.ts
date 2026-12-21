import { describe, expect, it } from "vitest";
import { captainGoverns, isSalesOnlyMandate, NO_CAPTAIN_MAXIMA, type CaptainMaxima } from "../captain-max";

describe("sales-only team mandate (Captain sales launch)", () => {
  const withCampaignMax: CaptainMaxima = { mandate: null, campaigns: new Map([["777", { dailyMaxMinor: 3500 } as never]]) };
  it("is launched with no lead campaign of its own; a lead mandate is not", () => {
    expect(isSalesOnlyMandate({ launchedAt: new Date(), campaignId: null })).toBe(true);
    expect(isSalesOnlyMandate({ launchedAt: null, campaignId: null })).toBe(false); // a lead mandate still waiting to launch
    expect(isSalesOnlyMandate({ launchedAt: new Date(), campaignId: "500" })).toBe(false);
  });
  it("is governed by the daily maximum on the campaign it handed over; a lead mandate still needs its own", () => {
    expect(captainGoverns({ launchedAt: new Date(), campaignId: null }, withCampaignMax)).toBe(true);
    expect(captainGoverns({ launchedAt: new Date(), campaignId: null }, NO_CAPTAIN_MAXIMA)).toBe(false);
    expect(captainGoverns({ launchedAt: new Date(), campaignId: "500" }, withCampaignMax)).toBe(false);
  });
});
