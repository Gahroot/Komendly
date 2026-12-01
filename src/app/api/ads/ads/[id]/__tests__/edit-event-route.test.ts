// The Edit panel's funnel beacon: members only, known events only, always a quiet 204 (analytics never shows an error).
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  member: true,
  rateOk: true,
  tracked: [] as Array<{ name: string; data: Record<string, unknown> }>,
  rateKeys: [] as string[],
}));
const { AdsHttpError } = vi.hoisted(() => ({
  AdsHttpError: class AdsHttpError extends Error {
    constructor(public status: number, public code: string, message: string) { super(message); }
  },
}));
vi.mock("@/lib/ads/workspace", () => ({
  AdsHttpError,
  adsErrorResponse: (e: unknown) => (e instanceof AdsHttpError ? Response.json({ code: e.code }, { status: e.status }) : Response.json({ code: "internal" }, { status: 500 })),
}));
vi.mock("@/lib/ads/edit-server", () => ({
  requireAdMember: vi.fn(async () => {
    if (!h.member) throw new AdsHttpError(404, "not_found", "Not found.");
    return { user: { id: "u1" }, workspace: { id: "w1" }, ad: { id: "ad1", runId: "r1" } };
  }),
}));
vi.mock("@/lib/ads/abuse", () => ({ rateLimit: vi.fn(async (key: string) => { h.rateKeys.push(key); return h.rateOk; }) }));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn(async (name: string, data: Record<string, unknown>) => { h.tracked.push({ name, data }); }) }));

import { POST } from "../edit-event/route";

const call = (body: unknown) => POST(new Request("http://x/api/ads/ads/ad1/edit-event", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ id: "ad1" }) });

beforeEach(() => { h.member = true; h.rateOk = true; h.tracked.length = 0; h.rateKeys.length = 0; });

describe("POST /api/ads/ads/[id]/edit-event", () => {
  it("records a known event with the ad, workspace and run", async () => {
    const res = await call({ event: "edit_panel_opened", locked: true, source: "button" });
    expect(res.status).toBe(204);
    expect(h.tracked).toEqual([{ name: "edit_panel_opened", data: { workspaceId: "w1", userId: "u1", runId: "r1", props: { adId: "ad1", locked: true, source: "button" } } }]);
    expect(h.rateKeys).toEqual(["edit_event:w1"]);
  });
  it("records a tab view and an unlock click", async () => {
    await call({ event: "edit_tab_viewed", tab: "look", locked: false });
    await call({ event: "edit_unlock_clicked", where: "footer" });
    expect(h.tracked.map((t) => t.name)).toEqual(["edit_tab_viewed", "edit_unlock_clicked"]);
    expect((h.tracked[0]!.data.props as Record<string, unknown>).tab).toBe("look");
  });
  it("ignores unknown events, extra fields and junk quietly (204, nothing recorded)", async () => {
    for (const body of [{ event: "purchased" }, { event: "edit_changed", tab: "nope" }, { event: "edit_changed", extra: 1 }, "not json", null]) {
      expect((await call(body)).status).toBe(204);
    }
    expect(h.tracked).toEqual([]);
  });
  it("stops recording past the hourly cap, still 204", async () => {
    h.rateOk = false;
    expect((await call({ event: "edit_changed", tab: "words" })).status).toBe(204);
    expect(h.tracked).toEqual([]);
  });
  it("refuses someone who is not a member of the ad's workspace (404, nothing recorded)", async () => {
    h.member = false;
    const res = await call({ event: "edit_panel_opened" });
    expect(res.status).toBe(404);
    expect(h.tracked).toEqual([]);
  });
});
