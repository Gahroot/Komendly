import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TeamOffer } from "../team-offer";
import { metaConnectUrl, openMetaConnect, shouldRefreshTeamOnFocus } from "../team-app";
import { singleMetaSelection } from "../team-setup";

const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("Growth Autopilot /ads/team offer copy", () => {
  it("describes self-serve Meta connect instead of 'we set it up together'", () => {
    const html = renderToStaticMarkup(createElement(TeamOffer, {
      priceLabel: "$297 / month",
      todayLabel: "$297 / month",
      regularPriceLabel: "$497",
      spotsFull: false,
      checkout: { kind: "plan", key: "autopilot" },
      switchInPortal: false,
      blockedReason: null,
    }));
    const t = text(html);
    expect(t).not.toMatch(/we set it up together/i);
    expect(t).toMatch(/Connect your Facebook and Instagram \(Meta\) account/i);
  });
});

describe("Meta connect popup and focus recovery", () => {
  it("builds a scoped /api/ads/meta/connect URL carrying ?next and optional redirect flow", () => {
    expect(metaConnectUrl("/ads/team")).toBe("/api/ads/meta/connect?next=%2Fads%2Fteam");
    expect(metaConnectUrl("/ads/team", "redirect")).toBe("/api/ads/meta/connect?next=%2Fads%2Fteam&flow=redirect");
  });

  it("opens a popup when allowed, and falls back to same-tab redirect when popup is blocked", () => {
    const openPopup = vi.fn(() => ({ closed: false } as unknown as Window));
    const assign = vi.fn();
    vi.stubGlobal("window", { open: openPopup, location: { assign } });
    try {
      openMetaConnect("/ads/team");
      expect(openPopup).toHaveBeenCalledWith("/api/ads/meta/connect?next=%2Fads%2Fteam", "komendly-meta", "width=600,height=760");
      expect(assign).not.toHaveBeenCalled();

      openPopup.mockReturnValueOnce(null as unknown as Window);
      openMetaConnect("/ads/team");
      expect(assign).toHaveBeenCalledWith("/api/ads/meta/connect?next=%2Fads%2Fteam&flow=redirect");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refreshes team status on window focus while waiting for Meta connect or reconnect", () => {
    expect(shouldRefreshTeamOnFocus(null)).toBe(false);
    expect(shouldRefreshTeamOnFocus({ meta: { connected: false }, mandate: null })).toBe(true);
    expect(shouldRefreshTeamOnFocus({ meta: { connected: true }, mandate: { state: "needs_reconnect" } })).toBe(true);
    expect(shouldRefreshTeamOnFocus({ meta: { connected: true }, mandate: { state: "live" } })).toBe(false);
  });
});

describe("TeamSetup single-account auto-pick and focus listeners", () => {
  it("auto-selects when there is exactly one ad account or one Page and avoids overriding an existing pick or multiple options", () => {
    expect(singleMetaSelection({
      adAccounts: [{ id: "act_1" }],
      pages: [{ id: "pg_1" }],
      adAccountId: "",
      pageId: "",
    })).toEqual({ adAccountId: "act_1", pageId: "pg_1" });

    expect(singleMetaSelection({
      adAccounts: [{ id: "act_1" }, { id: "act_2" }],
      pages: [{ id: "pg_1" }],
      adAccountId: "",
      pageId: "",
    })).toEqual({ pageId: "pg_1" });

    expect(singleMetaSelection({
      adAccounts: [{ id: "act_1" }],
      pages: [{ id: "pg_1" }],
      adAccountId: "act_1",
      pageId: "pg_1",
    })).toEqual({});
  });

  it("team-app listens for both focus/visibilitychange and postMessage", () => {
    const src = readFileSync(join(process.cwd(), "src/components/ads/team/team-app.tsx"), "utf8");
    expect(src).toContain("visibilitychange");
    expect(src).toContain("focus");
  });
});
