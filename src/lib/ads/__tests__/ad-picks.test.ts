import { describe, expect, it } from "vitest";
import { pickAdIds, type PickCandidate } from "../ad-picks";
import { rankAdsForEmail } from "../lifecycle/select";
import { ASSET_TTL_DAYS, EXPIRED_LINE, packExpired } from "../pack-expiry";
import { packHeadline } from "../pack-download";

const ad = (i: number, extra: Partial<PickCandidate> = {}): PickCandidate => ({ id: `a${i}`, index: i, kind: "static", status: "ready", qcReport: null, qcAttempts: 1, bonus: false, locked: false, assetCount: 2, ...extra });

describe("Ozzy's picks (RF-014)", () => {
  it("marks the top 3 by the same ranking the ads_ready email uses", () => {
    const ads = [
      ad(0, { qcAttempts: 3 }),
      ad(1, { qcReport: { checks: [{ pass: false }] } }),
      ad(2),
      ad(3, { qcReport: { pass: false } }),
      ad(4, { qcAttempts: 2 }),
      ad(5),
    ];
    const emailOrder = rankAdsForEmail(ads.map((a) => ({ ...a, hasImage: true }))).map((a) => a.id);
    expect([...pickAdIds(ads)]).toEqual(emailOrder.slice(0, 3));
    expect(pickAdIds(ads).size).toBe(3);
  });
  it("never marks bonus, locked, unfinished, video or file-less ads", () => {
    const ads = [ad(0, { bonus: true }), ad(1, { locked: true }), ad(2, { status: "rendering" }), ad(3, { kind: "motion" }), ad(4, { assetCount: 0 }), ad(5), ad(6)];
    expect([...pickAdIds(ads)]).toEqual(["a5"]);
  });
  it("a small pack gets one favourite (as the email says), not a badge on every ad; a single ad gets none", () => {
    expect(pickAdIds([ad(0), ad(1), ad(2)]).size).toBe(1);
    expect(pickAdIds([ad(0), ad(1)]).size).toBe(1);
    expect(pickAdIds([ad(0)]).size).toBe(0);
    expect(pickAdIds([]).size).toBe(0);
  });
});

describe("expired packs (RF-016a)", () => {
  const now = new Date("2026-12-02T12:00:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
  const base = { status: "completed", ads: [{ status: "ready", assetCount: 0 }, { status: "ready", assetCount: 0 }], restoring: 0, since: daysAgo(ASSET_TTL_DAYS + 1), now };
  it("is a finished pack past the 35-day limit whose ready ads have no files", () => {
    expect(ASSET_TTL_DAYS).toBe(35);
    expect(packExpired(base)).toBe(true);
    expect(packExpired({ ...base, status: "partial" })).toBe(true);
  });
  it("is not expired while younger, while any file exists, while being re-created, or while still building", () => {
    expect(packExpired({ ...base, since: daysAgo(10) })).toBe(false);
    expect(packExpired({ ...base, ads: [{ status: "ready", assetCount: 0 }, { status: "ready", assetCount: 1 }] })).toBe(false);
    expect(packExpired({ ...base, restoring: 1 })).toBe(false);
    expect(packExpired({ ...base, status: "generating" })).toBe(false);
    expect(packExpired({ ...base, ads: [{ status: "failed", assetCount: 0 }] })).toBe(false);
  });
  it("says so in plain words, with no 'ready' and no promise", () => {
    expect(EXPIRED_LINE).toBe("These files expired after 35 days.");
    expect(packHeadline({ done: true, ready: 5, expired: true })).toBe("Your ads have expired");
    expect(packHeadline({ done: true, ready: 5, expired: true })).not.toMatch(/ready/);
  });
});
