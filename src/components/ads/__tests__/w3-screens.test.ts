// RF-002 / RF-011 / RF-012 / RF-016b screens: the confirm screen's blank-offer rule and notes, the failed card's describe path,
// the short-pack card and the blocked-start help. Static markup + pure helpers.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/ads/contracts";
import type { RunView } from "@/lib/ads/run-types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));

import { ConfirmSummary, foundNotes, NO_LOGO_NOTE, NO_PHOTOS_NOTE } from "../confirm-summary";
import { primaryAction, TELL_AUDIENCE_LABEL, TELL_OFFER_LABEL } from "../extraction-review";
import { RunDescribeForm } from "../run-describe-form";
import { RunRetryForm } from "../run-retry-form";
import { ShortPackCard } from "../short-pack-card";
import { StartRunUpsell } from "../start-run-upsell";
import { FixBrandLink } from "../fix-brand-link";
import { LogoField } from "../edit-ad-fields";

const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const ex = (over: Partial<Extraction> = {}): Extraction => ({ url: "https://x.com", domain: "x.com", brandName: "X", audience: "", mainOffer: "", pains: [], proof: [], facts: [], landingPage: "https://x.com", suggestedGoal: "leads", colors: [], fonts: [], logoKey: null, assets: [], ...over });
const draft = { audience: "", mainOffer: "", pains: [], landingPage: "https://x.com", goal: "leads" as const };

describe("confirm screen: blank offer or audience", () => {
  it("the one obvious button asks for it; nothing auto-starts", () => {
    expect(primaryAction({ mainOffer: "", audience: "Families" }, true)).toEqual({ kind: "offer", label: TELL_OFFER_LABEL });
    expect(TELL_OFFER_LABEL).toBe("Tell Ozzy what you sell");
    expect(primaryAction({ mainOffer: "Cakes", audience: "" }, true)).toEqual({ kind: "audience", label: TELL_AUDIENCE_LABEL });
    expect(primaryAction({ mainOffer: "Cakes", audience: "Families" }, true).kind).toBe("confirm");
    expect(primaryAction({ mainOffer: "Cakes", audience: "Families" }, false).label).toBe("Looks right, make my ads");
  });
});

describe("confirm screen: what wasn't found", () => {
  it("says no logo and no photos plainly", () => {
    expect(foundNotes(ex(), null)).toEqual([NO_LOGO_NOTE, NO_PHOTOS_NOTE]);
    expect(NO_LOGO_NOTE).toBe("No logo found, your ads will use your business name.");
    expect(NO_PHOTOS_NOTE).toBe("No photos found on your site, so some ads lead with words.");
  });
  it("says nothing when they were found (icons and tiny images don't count as photos)", () => {
    const photo = { key: "k", sourceUrl: "u", kind: "photo" as const, width: 800, height: 600, hasFace: false };
    expect(foundNotes(ex({ assets: [photo] }), "/logo")).toEqual([]);
    expect(foundNotes(ex({ assets: [{ ...photo, kind: "icon" }, { ...photo, width: 100 }] }), "/logo")).toEqual([NO_PHOTOS_NOTE]);
  });
  it("shows the notes and the logo control on the card", () => {
    const out = text(renderToStaticMarkup(createElement(ConfirmSummary, { extraction: ex(), logoUrl: null, draft, logoControl: createElement("span", null, "Add your logo") })));
    expect(out).toContain(NO_LOGO_NOTE);
    expect(out).toContain("Add your logo");
  });
});

describe("failed card: a site we couldn't read", () => {
  it("offers the one-sentence path next to the retry, with a text box and no promise", () => {
    const out = renderToStaticMarkup(createElement(RunRetryForm, { url: "https://x.com", runId: "r1", siteHint: true }));
    expect(text(out)).toContain("Or tell Ozzy what you sell, in one sentence");
    expect(out).toContain("<textarea");
    expect(out).toContain('maxLength="300"');
    expect(text(out)).toContain("You check it before anything starts");
  });
  it("is not shown for a failure that isn't about the website", () => {
    expect(renderToStaticMarkup(createElement(RunRetryForm, { url: "https://x.com", runId: "r1", siteHint: false }))).not.toContain("<textarea");
    expect(renderToStaticMarkup(createElement(RunDescribeForm, { url: "https://x.com", runId: "r1" }))).toContain("Make my ads from this");
  });
});

const run = (over: Partial<RunView> = {}): RunView => ({ id: "r1", url: "https://x.com", isTrial: false, ratios: ["4:5"], ads: [], brandProfileId: "b1", ...over }) as unknown as RunView;

describe("short pack", () => {
  it("paid: '3 ads didn't come out' and a Make 3 more button, no credit maths", () => {
    const out = text(renderToStaticMarkup(createElement(ShortPackCard, { run: run(), shortBy: 3 })));
    expect(out).toContain("3 ads didn't come out.");
    expect(out).toContain("Make 3 more");
    expect(out).not.toMatch(/credit/i);
  });
  it("free pack: a next step, not a dead line", () => {
    const out = text(renderToStaticMarkup(createElement(ShortPackCard, { run: run({ isTrial: true }), shortBy: 2 })));
    expect(out).toContain("2 ads didn't come out.");
    expect(out).toContain("See plans");
    expect(out).not.toContain("Make 2 more");
  });
  it("links to the brand page", () => {
    expect(renderToStaticMarkup(createElement(FixBrandLink, { brandProfileId: "b1" }))).toContain('href="/ads/brands/b1"');
    expect(text(renderToStaticMarkup(createElement(FixBrandLink, { brandProfileId: "b1" })))).toContain("Something not right? Fix your brand");
  });
});

describe("blocked start (free ads already used)", () => {
  it("gives a way out: another account, forgot password, write to us", () => {
    for (const code of ["domain_used", "device_used", "trial_used"]) {
      const out = renderToStaticMarkup(createElement(StartRunUpsell, { code, message: "m" }));
      expect(text(out)).toContain("Sign in to a different account");
      expect(out).toContain('href="/ads/forgot-password"');
      expect(out).toContain('href="mailto:hello@getkomendly.com?subject=');
      expect(text(out)).toContain("See plans");
    }
  });
  it("is unchanged for running out of credits", () => {
    expect(text(renderToStaticMarkup(createElement(StartRunUpsell, { code: "insufficient_credits", message: "m" })))).not.toContain("Sign in to a different account");
  });
});

describe("edit panel logo", () => {
  it("links to the brand page to add one when none is saved", () => {
    const out = renderToStaticMarkup(createElement(LogoField, { show: false, available: false, brandId: "b1", onChange: () => undefined }));
    expect(out).toContain('href="/ads/brands/b1"');
    expect(text(out)).toContain("Add your logo");
  });
});
