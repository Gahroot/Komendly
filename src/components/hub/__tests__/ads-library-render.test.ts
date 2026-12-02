// What an ads customer sees on /dashboard and /dashboard/library (static markup of the real page code, data mocked).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LibraryPack } from "@/lib/hub/ads-library";

const m = vi.hoisted(() => ({
  user: { id: "u1", email: "s@x.co", name: "Sam" } as Record<string, unknown> | null,
  kind: "ads" as string,
  lib: { packs: [] as unknown[], capped: false } as { packs: unknown[]; capped: boolean } | Error,
  items: [] as unknown[],
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => m.user }));
vi.mock("@/lib/ads/workspace", () => ({ getOrCreateWorkspace: async () => ({ id: "w1", trialUsedAt: null }) }));
vi.mock("@/lib/hub/customer-kind-server", () => ({ getCustomerKind: async () => m.kind, redirectAdsCustomersToAds: async () => undefined }));
vi.mock("@/lib/hub/load-ads-library", () => ({ loadAdsLibrary: async () => { if (m.lib instanceof Error) throw m.lib; return m.lib; } }));
vi.mock("@/lib/hub/load-summary", () => ({ loadHubItems: async () => m.items, loadHubSummary: async () => { throw new Error("hub summary must not load for an ads customer"); } }));

import LibraryPage from "@/app/dashboard/library/page";
import HubHome from "@/app/dashboard/page";
import { AdsLibrary } from "../ads-library";
import { AdsHubHome } from "../ads-hub-home";

const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const page = async (el: Promise<React.ReactElement | null>) => renderToStaticMarkup((await el) as React.ReactElement);
const pack = (over: Partial<LibraryPack> = {}): LibraryPack => ({
  id: "r1", domain: "sweetgreen.com", dateLabel: "Nov 30", statusLabel: null, building: false, countLabel: "2 ads", href: "/ads/runs/r1", zipUrl: "/api/ads/runs/r1/download",
  ads: [
    { id: "a1", headline: "Lunch planners", thumbUrl: "/api/ads/assets/s1/preview", downloadUrl: "/api/ads/assets/s1/download", locked: false, motion: false },
    { id: "a2", headline: "Dinner time", thumbUrl: "/api/ads/assets/s2/preview", downloadUrl: null, locked: true, motion: false },
  ], ...over,
});

beforeEach(() => {
  m.user = { id: "u1", email: "s@x.co", name: "Sam" };
  m.kind = "ads";
  m.lib = { packs: [], capped: false };
  m.items = [];
});

describe("/dashboard hub", () => {
  it("an ads customer gets 'Your ads live here' with ONE button to /ads/app and links to brands and library", async () => {
    const h = await page(HubHome());
    const t = text(h);
    expect(t).toContain("Your ads live here");
    expect(h).toMatch(/<a [^>]*href="\/ads\/app"[^>]*>Go to my ads/);
    expect((h.match(/spellbar__cta/g) ?? []).length).toBe(1);
    expect(h).toContain('href="/ads/brands"');
    expect(h).toContain('href="/dashboard/library"');
    expect(t).not.toMatch(/Testimonial|Premium|What do you want to make/);
  });
  it("the component alone has no price, promise or 'unlimited'", () => {
    expect(text(renderToStaticMarkup(createElement(AdsHubHome)))).not.toMatch(/\$|unlimited|leads|sales|guarantee/i);
  });
});

describe("/dashboard/library for an ads customer", () => {
  it("no ads: the empty state with the plain line and one button to /ads/app", async () => {
    const h = await page(LibraryPage({ searchParams: Promise.resolve({}) }));
    const t = text(h);
    expect(t).toContain("My ads");
    expect(t).toContain("You have no ads yet.");
    expect(t).toContain("Paste your website to make 10.");
    expect(h).toMatch(/<a [^>]*href="\/ads\/app"[^>]*>Make my first ads<\/a>/);
    expect((h.match(/spellbar__cta/g) ?? []).length).toBe(1);
  });
  it("packs: domain and date as the heading, thumbnails, a Download per downloadable ad, Download all per pack", async () => {
    m.lib = { packs: [pack()], capped: false };
    const h = await page(LibraryPage({ searchParams: Promise.resolve({}) }));
    expect(h).toMatch(/<h2[^>]*>sweetgreen\.com<\/h2>/);
    expect(text(h)).toContain("Nov 30 · 2 ads");
    expect(h).toContain("/api/ads/assets/s1/preview");
    expect(h).toContain('href="/api/ads/assets/s1/download"');
    expect((h.match(/data-testid="library-download"/g) ?? []).length).toBe(1); // the locked ad has no Download
    expect(text(h)).toContain("Locked");
    expect(h).toContain('href="/api/ads/runs/r1/download"');
    expect(h).toContain('href="/studio"');
  });
  it("a failed load shows a plain message with Try again, never the error", async () => {
    m.lib = new Error("ECONNREFUSED 10.0.0.1:5432 at prisma.findMany");
    const h = await page(LibraryPage({ searchParams: Promise.resolve({}) }));
    expect(h).toContain('role="alert"');
    expect(text(h)).toContain("We couldn't load your ads just now.");
    expect(h).toMatch(/<a [^>]*href="\/dashboard\/library"[^>]*>Try again<\/a>/);
    expect(h).not.toMatch(/ECONNREFUSED|prisma/);
  });
});

describe("/dashboard/library for a testimonial customer", () => {
  it("keeps the mixed library with its tabs; the empty tab has one button", async () => {
    m.kind = "testimonial";
    const h = await page(LibraryPage({ searchParams: Promise.resolve({ app: "testimonials" }) }));
    const t = text(h);
    expect(t).toContain("Library");
    expect(t).toContain("Everything");
    expect(t).toContain("Testimonials");
    expect(t).toContain("No testimonial videos yet.");
    expect(h).toMatch(/<a [^>]*href="\/dashboard\/create-fal"[^>]*>Make a testimonial<\/a>/);
  });
  it("someone we are unsure about keeps the old library too", async () => {
    m.kind = "unknown";
    expect(text(await page(LibraryPage({ searchParams: Promise.resolve({}) })))).toContain("Everything");
  });
});

describe("AdsLibrary", () => {
  it("a building pack with no ads yet says so and has no Download all", () => {
    const h = renderToStaticMarkup(createElement(AdsLibrary, { packs: [pack({ ads: [], building: true, statusLabel: "Making your ads", zipUrl: null })] }));
    expect(text(h)).toContain("Making your ads");
    expect(text(h)).toContain("Ozzy is still making these ads");
    expect(h).not.toContain("library-download-all");
  });
  it("says so when only the newest packs are shown", () => {
    expect(text(renderToStaticMarkup(createElement(AdsLibrary, { packs: [pack()], capped: true })))).toContain("Showing your 12 newest packs.");
  });
});
