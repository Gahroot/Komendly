import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyEmailToken } from "../lifecycle/tokens";
import { packReturnBanner, parsePackReturn } from "../pack-return";
import { checkoutReturnUrls } from "../plan-checkout";
import type { AdView } from "../run-types";
import { saveItems } from "../save-pack";

describe("pictures for the phone's save sheet", () => {
  beforeEach(() => { vi.stubEnv("LIFECYCLE_EMAIL_SECRET", "s3cret"); });
  afterEach(() => { vi.unstubAllEnvs(); });
  const now = new Date("2026-12-23T00:00:00Z");
  it("lists ready pictures only: no locked ads, no videos, picks first", () => {
    const ad = (i: number, x: Partial<AdView> = {}) => ({ id: `ad${i}`, index: i, headline: `Fresh bread ${i}!`, status: "ready", assets: [{ id: `as${i}`, ratio: "4:5", mime: "image/png", width: 1, height: 1 }], ...x }) as unknown as AdView;
    const items = saveItems({ ads: [ad(0), ad(1, { pick: true }), ad(2, { locked: true }), ad(3, { status: "failed" }), ad(4, { assets: [{ id: "v", ratio: "9:16", mime: "video/mp4" }] as never })] }, now);
    expect(items.map((i) => i.id)).toEqual(["as1", "as0"]);
    expect(items[0]!.name).toBe("fresh-bread-1-4x5.png");
    expect(verifyEmailToken(items[0]!.src.split("/").pop()!, "s3cret", now)).toMatchObject({ p: "img", a: "as1" });
  });
});

describe("paying from 'Want Ozzy to run them for you?'", () => {
  const base = "https://www.komendly.com";
  it("comes back to the pack, where Ozzy sets those ads up", () => {
    const u = checkoutReturnUrls({ base, kind: "offer", key: "launch_department", offerPlan: "ad_department", packReturn: "r1" });
    expect(u.success_url).toBe(`${base}/ads/runs/r1?checkout=success&bought=ad_department&session_id={CHECKOUT_SESSION_ID}`);
    expect(u.cancel_url).toBe(`${base}/ads/runs/r1?checkout=canceled&declined=ad_department`);
    const b = packReturnBanner(parsePackReturn(new URL(u.success_url).search) as never);
    expect(b.action?.href).toMatch(/^\/studio\?prompt=/);
    expect(b.detail).toContain("paused until you turn them on");
  });
  it("other products and plain plan checkouts are unchanged", () => {
    expect(checkoutReturnUrls({ base, kind: "plan", key: "starter", packReturn: "r1" }).success_url).toContain("/ads/billing?");
    expect(checkoutReturnUrls({ base, kind: "offer", key: "launch_department", offerPlan: "ad_department" }).success_url).toContain("/ads/billing?");
  });
});
