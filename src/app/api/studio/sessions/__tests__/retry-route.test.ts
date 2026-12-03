import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ autopilotWeek: null as string | null, balance: 0, lastReply: { status: "error", jobId: "j1" } as { status: string; jobId: string | null }, created: [] as unknown[], updated: [] as unknown[] }));

vi.mock("@/lib/prisma", () => {
  const tx = {
    studioSession: { updateMany: async () => ({ count: 1 }), count: async () => 0, findUniqueOrThrow: async () => ({ id: "s1", title: "t", status: "queued", model: "m", thinking: "h", freeVideo: false, createdAt: new Date(), updatedAt: new Date(), lastActivityAt: new Date(), archivedAt: null, autopilotWeek: state.autopilotWeek }) },
    studioMessage: {
      create: async (a: { data: Record<string, unknown> }) => { state.created.push(a.data); return { id: `new-${state.created.length}`, role: a.data.role, content: "", status: a.data.status, createdAt: new Date(), attachments: [], error: null, jobId: null }; },
      update: async (a: { where: { id: string }; data: Record<string, unknown> }) => { state.updated.push(a); return { id: a.where.id, role: "user", content: String(a.data.content ?? ""), status: "done", createdAt: new Date(), attachments: [], error: null, jobId: "nj" }; },
    },
    adJob: { create: async (a: { data: unknown }) => { state.created.push(a.data); return { id: "nj" }; } },
    studioUpload: { updateMany: async () => ({ count: 0 }) },
  };
  return {
    prisma: {
      studioUpload: { count: async () => 0 },
      studioSession: { count: async () => 0 },
      studioRender: { count: async () => 0, findMany: async () => [] },
      studioMessage: {
        findFirst: async (a: { where: { role: string } }) => (a.where.role === "user" ? { id: "u1", content: "Coming up: Cyber Monday today", role: "user" } : { id: "a1", ...state.lastReply, role: "assistant" }),
        count: async () => 1,
      },
      adJob: { findUnique: async () => ({ payload: {} }) },
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});
vi.mock("@/lib/ads/abuse", () => ({ rateLimit: async () => true }));
vi.mock("@/lib/ads/credits", () => ({ getBalance: async () => state.balance }));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: async () => undefined }));
vi.mock("@/lib/studio/analytics", () => ({ forwardStudioFirstRender: async () => undefined }));
vi.mock("@/lib/studio/retry-server", () => ({ freshAutopilotMessage: async () => ({ content: "FRESH: Cyber Monday is over, next up Christmas" }) }));
vi.mock("@/lib/studio/server", async () => {
  const actual = await vi.importActual<typeof import("@/lib/studio/server")>("@/lib/studio/server");
  return {
    ...actual,
    requireStudioSession: async () => ({
      user: { id: "u" },
      workspace: { id: "w", suspendedAt: null, adsPlan: "none", subscriptionStatus: "none", studioFreeVideos: 0, creditBalance: 0 },
      session: { id: "s1", status: "error", archivedAt: null, freeVideo: false, autopilotWeek: state.autopilotWeek },
    }),
  };
});

import { POST } from "../[id]/messages/route";

const call = (body: unknown) => POST(new Request("http://x/api/studio/sessions/s1/messages", { method: "POST", body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id: "s1" }) });

describe("POST messages {retry:true}", () => {
  beforeEach(() => { state.created = []; state.updated = []; state.autopilotWeek = null; state.balance = 0; state.lastReply = { status: "error", jobId: "j1" }; });

  it("reuses the original user message: no second user bubble, one new reply + job", async () => {
    state.balance = 50;
    const res = await call({ retry: true });
    expect(res.status).toBe(201);
    const roles = state.created.map((c) => (c as { role?: string }).role).filter(Boolean);
    expect(roles).toEqual(["assistant"]);
    expect(state.updated.some((u) => (u as { where: { id: string } }).where.id === "u1")).toBe(true);
  });

  it("an autopilot session gets through the credit gate with 0 credits, and the prompt is rebuilt fresh", async () => {
    state.autopilotWeek = "2026-W49";
    const res = await call({ retry: true });
    expect(res.status).toBe(201);
    const upd = state.updated.find((u) => (u as { where: { id: string } }).where.id === "u1") as { data: { content: string } };
    expect(upd.data.content).toContain("FRESH");
    expect(upd.data.content).not.toContain("today");
    const job = state.created.find((c) => (c as { type?: string }).type === "studio_turn") as { payload: { autopilot?: boolean } };
    expect(job.payload.autopilot).toBe(true);
  });

  it("a normal session with no credits still hits the paywall", async () => {
    const res = await call({ retry: true });
    expect(res.status).toBe(402);
  });

  it("nothing to retry after a good reply", async () => {
    state.balance = 50;
    state.lastReply = { status: "done", jobId: "j1" };
    const res = await call({ retry: true });
    expect(res.status).toBe(409);
  });
});
