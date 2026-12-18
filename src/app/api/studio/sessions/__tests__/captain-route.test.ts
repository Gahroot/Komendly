// Messages route + Captain Ozzy: flag off = unchanged; flag on + owner cookie + plain text = ONE transaction that writes the
// user message, the queued assistant message and the ozzy_captain_turn job. Uploads, retries and Bearer requests go the old way.
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  flag: false, cookieUser: { id: "u1" } as { id: string } | null, inTx: false,
  calls: [] as Array<{ op: string; inTx: boolean; data?: Record<string, unknown> }>,
}));
vi.mock("@/lib/prisma", () => {
  const log = (op: string, data?: Record<string, unknown>) => s.calls.push({ op, inTx: s.inTx, data });
  const session = () => ({ id: "s1", title: "t", status: "queued", model: "m", thinking: "h", freeVideo: true, createdAt: new Date(), updatedAt: new Date(), lastActivityAt: new Date(), archivedAt: null, autopilotWeek: null });
  const msg = (id: string, d: Record<string, unknown>) => ({ id, role: d.role ?? "assistant", content: d.content ?? "", status: d.status ?? "queued", createdAt: new Date(), attachments: [], error: null, jobId: d.jobId ?? null });
  const db = {
    adsFeatureFlag: { findUnique: async () => ({ enabled: s.flag }) },
    studioUpload: { count: async () => 1, updateMany: async () => ({ count: 1 }) },
    studioSession: {
      count: async () => 0, updateMany: async () => { log("claim"); return { count: 1 }; }, findUniqueOrThrow: async () => session(),
    },
    studioRender: { findMany: async () => [] },
    studioMessage: {
      create: async (a: { data: Record<string, unknown> }) => { log("message", a.data); return msg(`m${s.calls.length}`, a.data); },
      update: async (a: { where: { id: string }; data: Record<string, unknown> }) => { log("message_update", a.data); return msg(a.where.id, a.data.jobId ? { status: "queued", ...a.data } : { role: "user", status: "done", ...a.data }); },
      findFirst: async (a: { where: { role: string } }) => (a.where.role === "user" ? msg("mu", { role: "user", content: "a video please", status: "done" }) : msg("ma", { status: "error", jobId: "j0" })),
      count: async () => 1,
      // Video-chat check: no earlier assistant turns in this fresh chat.
      findMany: async () => [],
    },
    adJob: { count: async () => 0, create: async (a: { data: Record<string, unknown> }) => { log("job", a.data); return { id: "job1" }; }, findUnique: async () => ({ payload: {} }) },
    $transaction: async (fn: (t: unknown) => unknown) => { s.inTx = true; try { return await fn(db); } finally { s.inTx = false; } },
  };
  return { prisma: db };
});
vi.mock("@/lib/auth", () => ({ getCookieUser: async () => s.cookieUser, getCurrentUser: async () => s.cookieUser }));
vi.mock("@/lib/agent-keys/context", () => ({ currentAgent: () => null }));
vi.mock("@/lib/ads/abuse", () => ({ rateLimit: async () => true }));
vi.mock("@/lib/ads/credits", () => ({ getBalance: async () => 100 }));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: async () => undefined }));
vi.mock("@/lib/studio/analytics", () => ({ forwardStudioFirstRender: async () => undefined }));
vi.mock("@/lib/studio/server", async () => ({
  ...(await vi.importActual<typeof import("@/lib/studio/server")>("@/lib/studio/server")),
  requireStudioSession: async () => ({
    user: { id: "u1" },
    workspace: { id: "w1", ownerId: "u1", suspendedAt: null, adsPlan: "ad_department", subscriptionStatus: "active", studioFreeVideos: 1, creditBalance: 100 },
    session: { id: "s1", status: "idle", archivedAt: null, freeVideo: true, autopilotWeek: null },
  }),
}));

import { POST } from "../[id]/messages/route";
import { CAPTAIN_TURN_JOB_TYPE } from "@/lib/captain/contracts";
import { STUDIO_TURN_JOB_TYPE } from "@/lib/studio/contracts";

const send = (body: unknown, headers: Record<string, string> = {}) =>
  POST(new Request("http://x/api/studio/sessions/s1/messages", { method: "POST", headers, body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id: "s1" }) });
const jobTypes = () => s.calls.filter((c) => c.op === "job").map((c) => c.data!.type);

describe("messages route with Captain Ozzy", () => {
  beforeEach(() => { s.flag = false; s.cookieUser = { id: "u1" }; s.calls = []; });

  it("flag off: a text message is a Studio video turn, as before", async () => {
    const res = await send({ content: "Make me a 15 second roofing video" });
    expect(res.status).toBe(201);
    expect(jobTypes()).toEqual([STUDIO_TURN_JOB_TYPE]);
  });

  it("flag on + owner cookie + text: one transaction writes the user message, the queued reply and the ozzy_captain_turn job", async () => {
    s.flag = true;
    const res = await send({ content: "How are my ads doing?" });
    expect(res.status).toBe(201);
    expect(s.calls.map((c) => c.op)).toEqual(["claim", "message", "message", "job", "message_update"]);
    expect(s.calls.every((c) => c.inTx)).toBe(true);
    const job = s.calls.find((c) => c.op === "job")!.data!;
    expect(job).toMatchObject({ type: CAPTAIN_TURN_JOB_TYPE, workspaceId: "w1", payload: { sessionId: "s1", userId: "u1" } });
    expect(s.calls[1]!.data).toMatchObject({ role: "user", content: "How are my ads doing?" });
    expect((await res.json()).assistantMessage).toMatchObject({ status: "queued" });
  });

  it("flag on: uploads, a retry and a Bearer request go the old way", async () => {
    s.flag = true;
    expect((await send({ content: "Use this photo", uploadIds: ["up1"] })).status).toBe(201);
    expect((await send({ retry: true })).status).toBe(201);
    expect((await send({ content: "Make me a roofing video" }, { authorization: "Bearer kmd_test" })).status).toBe(201);
    expect(jobTypes()).toEqual([STUDIO_TURN_JOB_TYPE, STUDIO_TURN_JOB_TYPE, STUDIO_TURN_JOB_TYPE]);
  });

  it("flag on but the cookie user isn't the sender: old way", async () => {
    s.flag = true;
    s.cookieUser = null;
    expect((await send({ content: "Make me a video" })).status).toBe(201);
    expect(jobTypes()).toEqual([STUDIO_TURN_JOB_TYPE]);
  });
});
