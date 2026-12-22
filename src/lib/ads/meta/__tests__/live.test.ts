import { describe, expect, it } from "vitest";
import { GraphClient } from "../core/graph-publisher";
import { dayIn, readLiveState } from "../core/live";

describe("meta/core/live", () => {
  it("formats account days consistently across cached calls and falls back on bad zones", () => {
    const now = new Date("2026-12-21T23:30:00Z");
    expect(dayIn(now, "America/New_York")).toBe("2026-12-21");
    expect(dayIn(now, "America/New_York")).toBe("2026-12-21");
    expect(dayIn(now, "Pacific/Auckland")).toBe("2026-12-22");
    expect(dayIn(now, "Invalid/Zone")).toBe("2026-12-21");
  });

  it("fetches campaigns, ad sets, ads, and insights concurrently for level=ad", async () => {
    let active = 0;
    let maxActive = 0;
    const graph = new GraphClient({
      accessToken: "tok",
      version: "v21.0",
      fetch: async (input) => {
        const url = String(input);
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 20));
        active--;
        if (url.includes("/campaigns")) return new Response(JSON.stringify({ data: [{ id: "100", name: "C", status: "ACTIVE", effective_status: "ACTIVE" }] }), { status: 200 });
        if (url.includes("/adsets")) return new Response(JSON.stringify({ data: [{ id: "200", campaign_id: "100", name: "S", status: "ACTIVE", effective_status: "ACTIVE", daily_budget: "1000" }] }), { status: 200 });
        if (url.includes("/ads")) return new Response(JSON.stringify({ data: [{ id: "300", campaign_id: "100", adset_id: "200", name: "A", status: "ACTIVE", effective_status: "ACTIVE" }] }), { status: 200 });
        if (url.includes("/insights")) return new Response(JSON.stringify({ data: [{ ad_id: "300", spend: "4.25" }] }), { status: 200 });
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      },
    });
    const state = await readLiveState(graph, "act_1", { level: "ad", currency: "USD", timezone: "UTC", now: new Date("2026-12-21T12:00:00Z") });
    expect(maxActive).toBe(4);
    expect(state.spendKnown).toBe(true);
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]?.todaySpendMinor).toBe(425);
  });

  it("marks todaySpendMinor null when insights fail without failing the state read", async () => {
    const graph = new GraphClient({
      accessToken: "tok",
      version: "v21.0",
      fetch: async (input) => {
        const url = String(input);
        if (url.includes("/insights")) return new Response("boom", { status: 500 });
        return new Response(JSON.stringify({ data: [{ id: "100", name: "C", status: "PAUSED", effective_status: "PAUSED" }] }), { status: 200 });
      },
    });
    const state = await readLiveState(graph, "act_1", { level: "campaign", currency: "USD", timezone: "UTC", now: new Date("2026-12-21T12:00:00Z") });
    expect(state.spendKnown).toBe(false);
    expect(state.rows[0]?.todaySpendMinor).toBeNull();
  });
});
