// The Autopilot teaser on the home: gone while Autopilot is paused for new buyers (AUTOPILOT_ON_SALE = false); a plain, honest link when it is on sale.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ads/autopilot-server", () => ({ loadAutopilot: async () => ({ eligible: false }) }));
vi.mock("@/lib/ads/weekly-drop-server", () => ({ loadWeeklyFail: async () => null }));

const ws = { id: "w1", adsPlan: "free", subscriptionStatus: "none", suspendedAt: null };

afterEach(() => {
  vi.doUnmock("@/lib/ads/billing-config");
  vi.resetModules();
});

describe("WeeklyDropCard for someone without Ozzy Ad Department", () => {
  it("renders nothing while Autopilot is not on sale (no purchase link to a paused plan)", async () => {
    const { AUTOPILOT_ON_SALE } = await import("@/lib/ads/billing-config");
    expect(AUTOPILOT_ON_SALE).toBe(false);
    const { WeeklyDropCard } = await import("../weekly-drop-card");
    expect(await WeeklyDropCard({ workspace: ws })).toBeNull();
  });
  it("when it is on sale again, shows the teaser with one link and no 'Turn on' wording", async () => {
    vi.doMock("@/lib/ads/billing-config", async (orig) => ({ ...(await orig<typeof import("@/lib/ads/billing-config")>()), AUTOPILOT_ON_SALE: true }));
    vi.resetModules();
    const { WeeklyDropCard } = await import("../weekly-drop-card");
    const out = renderToStaticMarkup(await WeeklyDropCard({ workspace: ws }) as React.ReactElement);
    expect(out).toContain("Ozzy Autopilot");
    expect(out).toContain("See what&#x27;s included");
    expect(out).not.toContain("Turn on Autopilot");
  });
});
