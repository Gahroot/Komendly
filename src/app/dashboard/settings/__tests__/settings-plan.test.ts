// /dashboard/settings: an ads customer sees their Ozzy plan and credits, never "Plan: None" / "incomplete" / "No subscription";
// the testimonial fields appear only for people who really have a testimonial plan or testimonial videos.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  user: { id: "u1", name: "Sam", email: "s@x.co", createdAt: "2026-11-01T00:00:00Z", plan: "none", subscriptionStatus: "incomplete", bonusMinutes: 0 } as Record<string, unknown>,
  ads: { data: undefined as Record<string, unknown> | undefined, error: undefined as unknown },
}));
vi.mock("@/hooks/useUser", () => ({ useUser: () => ({ user: hooks.user, isLoading: false, refresh: vi.fn() }) }));
vi.mock("@/hooks/useAdsWorkspace", () => ({ useAdsWorkspace: () => hooks.ads }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/dashboard/settings" }));

import SettingsPage from "../page";

const html = () => renderToStaticMarkup(createElement(SettingsPage));
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const paidAds = { isPaid: true, plan: "ad_department", balance: 600, status: "active" };

beforeEach(() => {
  hooks.user = { id: "u1", name: "Sam", email: "s@x.co", createdAt: "2026-11-01T00:00:00Z", plan: "none", subscriptionStatus: "incomplete", bonusMinutes: 0 };
  hooks.ads = { data: paidAds, error: undefined };
});

describe("settings for an ads customer", () => {
  it("shows the Ozzy plan and credits; no 'Plan: None', 'incomplete' or 'No subscription'", () => {
    const h = html();
    const t = text(h);
    expect(t).toContain("Ozzy Ad Department");
    expect(t).not.toMatch(/\bNone\b/);
    expect(t).not.toMatch(/incomplete/i);
    expect(t).not.toMatch(/No subscription/i);
    expect(t).not.toContain("Testimonial videos plan");
    expect(h).toContain('href="/ads/billing"');
  });
  it("a free-ads user sees 'Free trial' and their credits", () => {
    hooks.ads = { data: { isPaid: false, plan: "trial", balance: 10, status: "none" }, error: undefined };
    const t = text(html());
    expect(t).toContain("Free trial");
    expect(t).toContain("Credits left");
    expect(t).not.toMatch(/incomplete|No subscription/i);
  });
});

describe("settings for a testimonial customer", () => {
  it("keeps the testimonial plan fields and the old billing page link", () => {
    hooks.user = { ...hooks.user, plan: "pro", subscriptionStatus: "active", bonusMinutes: 0 };
    hooks.ads = { data: { isPaid: false, plan: "trial", balance: 10, status: "none" }, error: undefined };
    const h = html();
    expect(text(h)).toContain("Testimonial videos plan");
    expect(h).toContain('href="/dashboard/billing"');
  });
});
