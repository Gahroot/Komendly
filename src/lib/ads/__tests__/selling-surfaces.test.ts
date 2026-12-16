// In-app selling surfaces: the price a card shows is the price its button charges (RF-002/014/015), the $9 unlock is
// only offered with locked ads (RF-012), the download modal can show again after a purchase (RF-013), "shown" fires on view (RF-016).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTOPILOT_LAUNCH, getPlan, LAUNCH_QUARTER, UNLOCK_PACK } from "../billing-config";
import { BFCM_PROMO, topupCreditsFor } from "../bfcm";
import { adDepartmentOffer, autopilotOffer, liveCtaLabel, livePriceLine, modalOfferState, packHasLockedAds, unlockPackCredits } from "../offer-value";

const src = (f: string) => readFileSync(join(process.cwd(), f), "utf8");

describe("RF-002 Growth Autopilot $97 checkout body", () => {
  it("sends the autopilot_launch offer while the launch is open", () => {
    const o = autopilotOffer(true);
    expect(o.body).toEqual({ kind: "offer", key: AUTOPILOT_LAUNCH.key });
    expect(o.todayCents).toBe(9700);
    expect(o.thenCents).toBe(getPlan("autopilot")!.priceCents);
    expect(liveCtaLabel(o)).toBe("Start for $97");
  });
  it("sends the plain plan (no $97 text) when the launch is closed", () => {
    const o = autopilotOffer(false);
    expect(o.body).toEqual({ kind: "plan", key: "autopilot" });
    expect(o.todayCents).toBe(getPlan("autopilot")!.priceCents);
    expect(livePriceLine(o)).not.toContain("$97");
  });
  it("the card and the team page build their checkout from autopilotOffer", () => {
    expect(src("src/components/ads/autopilot-offer-card.tsx")).toContain("autopilotOffer(launch)");
    expect(src("src/components/ads/autopilot-offer-card.tsx")).not.toMatch(/kind: "plan", key: AUTOPILOT_PLAN_KEY/);
    const team = src("src/app/ads/team/page.tsx");
    expect(team).toContain("checkout: !configured ? null : live.body");
    expect(team).not.toMatch(/kind: "plan", key: "autopilot"/);
  });
});

describe("RF-014 live Ad Department price", () => {
  it("$97 only through the launch offer, else the monthly plan", () => {
    expect(adDepartmentOffer(true).body).toEqual({ kind: "offer", key: LAUNCH_QUARTER.key });
    expect(livePriceLine(adDepartmentOffer(true))).toBe("$97 your first month, then $197/month");
    expect(adDepartmentOffer(false).body).toEqual({ kind: "plan", key: "ad_department" });
    expect(livePriceLine(adDepartmentOffer(false))).toBe("$197/month");
  });
  it("the locked pack line no longer hardcodes $97 or links to billing", () => {
    const s = src("src/components/ads/locked-pack-section.tsx");
    expect(s).not.toContain("offerFirstPaymentCents(LAUNCH_QUARTER)");
    expect(s).not.toContain('href="/ads/billing"');
  });
});

describe("RF-015 unlock credits", () => {
  it("matches what the checkout grants", () => {
    expect(unlockPackCredits(true)).toBe(topupCreditsFor(UNLOCK_PACK, { promo: BFCM_PROMO }));
    expect(unlockPackCredits(true)).toBe(10);
    expect(unlockPackCredits(false)).toBe(UNLOCK_PACK.credits);
  });
  it("no surface prints the fixed 3", () => {
    for (const f of ["src/components/ads/offer-download-modal.tsx", "src/components/ads/unlock-pack-offer.tsx"]) expect(src(f)).not.toContain("{UNLOCK_PACK.credits} credits");
  });
});

describe("RF-012 $9 only with locked ads", () => {
  const ad = (i: number, extra: Partial<{ status: string; visualBrief: unknown; qcReport: unknown }> = {}) => ({ id: `a${i}`, index: i, status: "ready", visualBrief: null, ...extra });
  it("false when the whole pack fits the free limit", () => {
    expect(packHasLockedAds(Array.from({ length: 10 }, (_, i) => ad(i)), 10)).toBe(false);
  });
  it("true with a ready ad past the free limit", () => {
    expect(packHasLockedAds(Array.from({ length: 12 }, (_, i) => ad(i)), 10)).toBe(true);
  });
  it("failed ads past the limit don't count", () => {
    expect(packHasLockedAds([...Array.from({ length: 10 }, (_, i) => ad(i)), ad(10, { status: "failed" })], 10)).toBe(false);
  });
  it("true with a ready bonus ad", () => {
    expect(packHasLockedAds([ad(0), ad(1, { visualBrief: { locked: true, bonusKind: "story" } })], 10)).toBe(true);
  });
  it("run screen keeps plan cards next to the Cyber Week card", () => {
    expect(src("src/components/ads/run-screen.tsx")).not.toMatch(/!bfcmUnlock && <TrialUpsell/);
  });
});

describe("RF-013 download modal per offer state", () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  afterEach(() => vi.unstubAllGlobals());
  it("the $9 unlock moves the state on", () => {
    const base = { autopilotLead: false, lockedAds: 4, unlockAvailable: true, launchOpen: true, autopilotLaunch: true };
    expect(modalOfferState(base)).toBe("unlock");
    expect(modalOfferState({ ...base, lockedAds: 0 })).toBe("launch");
    // Growth Autopilot on sale (AUTOPILOT_ON_SALE true): shows autopilot_launch when open, and autopilotLead gets autopilot directly.
    expect(modalOfferState({ ...base, lockedAds: 0, launchOpen: false })).toBe("autopilot_launch");
    expect(modalOfferState({ ...base, lockedAds: 0, launchOpen: false, autopilotLaunch: false })).toBe("none");
    expect(modalOfferState({ ...base, autopilotLead: true })).toBe("autopilot");
  });
  it("a shown modal blocks only its own state", async () => {
    vi.stubGlobal("window", { sessionStorage: store(), localStorage: store() });
    const s = await import("../offer-session");
    s.recordModalShown("r1", "unlock");
    expect(s.modalShownForRun("r1", "unlock")).toBe(true);
    expect(s.modalShowsThisSession("unlock")).toBe(1);
    expect(s.modalShownForRun("r1", "launch")).toBe(false);
    expect(s.modalShowsThisSession("launch")).toBe(0);
  });
});

describe("RF-016 shown on view", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("fires once, when the element intersects", async () => {
    let cb: ((e: { isIntersecting: boolean }[]) => void) | undefined;
    const disconnect = vi.fn();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(fn: typeof cb) { cb = fn; }
      observe() {}
      disconnect() { disconnect(); }
    });
    const { observeFirstVisible } = await import("../offer-session");
    const seen = vi.fn();
    observeFirstVisible({} as Element, seen);
    cb!([{ isIntersecting: false }]);
    expect(seen).not.toHaveBeenCalled();
    cb!([{ isIntersecting: true }]);
    cb!([{ isIntersecting: true }]);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalled();
  });
  it("without IntersectionObserver it fires now; without an element never", async () => {
    const { observeFirstVisible } = await import("../offer-session");
    const seen = vi.fn();
    observeFirstVisible(null, seen);
    expect(seen).not.toHaveBeenCalled();
    observeFirstVisible({} as Element, seen);
    expect(seen).toHaveBeenCalledTimes(1);
  });
  it("the recommended card leads on phones", () => {
    const s = src("src/components/ads/trial-upsell.tsx");
    expect(s).toContain("order-first md:order-none");
    expect(s).toContain('<Card className="order-2 md:order-none">');
  });
});
