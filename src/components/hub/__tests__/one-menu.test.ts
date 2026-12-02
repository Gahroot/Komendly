// Nolan (2 Dec): "the navigation is terrible", three menus depending on the page. Signed in, there is ONE menu: the sidebar.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ path: "/ads/app" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path, useRouter: () => ({ push: () => undefined }) }));
vi.mock("@/hooks/useUser", () => ({ useUser: () => ({ user: { name: "Sam", email: "s@x.co" }, logout: () => undefined }) }));
vi.mock("@/hooks/useAdsWorkspace", () => ({ useAdsWorkspace: () => ({ data: undefined }) }));

import { Sidebar } from "@/components/sidebar";
import { AdsNav } from "@/components/ads/ads-nav";
import { InShellContext } from "@/components/hub/shell-context";

const wallet = { credits: 3, freeStudioVideos: 1, testimonialVideos: null };
const labels = (h: string) => [...h.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(?:<svg[^>]*>.*?<\/svg>)?([^<]+)/g)].map((m) => `${m[2]!.trim()}→${m[1]}`);

describe("one menu for signed-in people", () => {
  it("an ads customer's sidebar is Home, My ads, Ozzy Studio, then Billing, Refer & earn, Settings", () => {
    const l = labels(renderToStaticMarkup(createElement(Sidebar, { wallet, adsOnly: true, homeHref: "/ads/app" })));
    expect(l).toContain("Home→/ads/app");
    expect(l).toContain("My ads→/dashboard/library");
    expect(l).toContain("Ozzy Studio→/studio");
    expect(l.some((x) => x.startsWith("Billing"))).toBe(true);
    expect(l.some((x) => x.startsWith("Refer"))).toBe(true);
    expect(l.some((x) => x.startsWith("Settings"))).toBe(true);
    // Not separate menu items any more (they are cards on Home): brands, coach, gifts, "Make ads".
    expect(l.join(" ")).not.toMatch(/Your brands|Ad Coach|Gifts|Make ads|Ad Packs/);
  });

  it("every page of an ads customer lights up one item: Home for brands, coach, gifts, a pack and pricing", () => {
    for (const path of ["/ads/app", "/ads/brands", "/ads/coach", "/ads/gifts", "/ads/runs/abc", "/ads/pricing", "/ads/start"]) {
      nav.path = path;
      const h = renderToStaticMarkup(createElement(Sidebar, { wallet, adsOnly: true, homeHref: "/ads/app" }));
      const current = [...h.matchAll(/aria-current="page"[^>]*>(?:<svg[^>]*>.*?<\/svg>)?([^<]+)/g)].map((m) => m[1]!.trim());
      expect(current, path).toEqual(["Home"]);
    }
    nav.path = "/studio";
    const studio = renderToStaticMarkup(createElement(Sidebar, { wallet, adsOnly: true, homeHref: "/ads/app" }));
    expect([...studio.matchAll(/aria-current="page"[^>]*>(?:<svg[^>]*>.*?<\/svg>)?([^<]+)/g)].map((m) => m[1]!.trim())).toEqual(["Ozzy Studio"]);
  });

  it("the ad pages' own top bar draws nothing inside the shell, and still shows for a visitor", () => {
    const inside = renderToStaticMarkup(createElement(InShellContext.Provider, { value: true }, createElement(AdsNav, { signedIn: true })));
    expect(inside).toBe("");
    const outside = renderToStaticMarkup(createElement(AdsNav, { signedIn: false }));
    expect(outside).toContain("<header");
  });

  it("every /ads page gets the sidebar from the layout; /dashboard sends an ads customer to /ads/app; Studio has a way back Home", () => {
    const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
    expect(read("src/app/ads/layout.tsx")).toContain("SignedInShell");
    expect(read("src/components/hub/signed-in-shell.tsx")).toContain('scroll="page"');
    expect(read("src/app/dashboard/page.tsx")).toContain("redirect(ADS_HOME)");
    expect(read("src/components/studio-chat/rail.tsx")).toMatch(/href="\/dashboard"[^>]*>← Home/);
  });
});
