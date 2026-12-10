// No DB: workspace scoping for keys / OAuth grants, with a user who belongs to two workspaces, and the growth tool surface.
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  members: [] as { workspaceId: string; userId: string; role: string; createdAt: number }[],
  workspaces: {} as Record<string, { id: string; name: string; ownerId: string }>,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    adsWorkspaceMember: {
      findUnique: vi.fn(async ({ where }: { where: { workspaceId_userId: { workspaceId: string; userId: string } } }) => {
        const m = db.members.find((x) => x.workspaceId === where.workspaceId_userId.workspaceId && x.userId === where.workspaceId_userId.userId);
        return m ? { ...m, workspace: db.workspaces[m.workspaceId] } : null;
      }),
      // Oldest membership first: what an unbound session gets.
      findFirst: vi.fn(async ({ where }: { where: { userId: string } }) => {
        const m = db.members.filter((x) => x.userId === where.userId).sort((a, b) => a.createdAt - b.createdAt)[0];
        return m ? { ...m, workspace: db.workspaces[m.workspaceId] } : null;
      }),
    },
  },
}));
const auth = vi.hoisted(() => ({ cookieUser: null as unknown }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(async () => auth.cookieUser), getCookieUser: vi.fn(async () => auth.cookieUser) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn() }));
vi.mock("@/lib/ads/meta/connection", () => ({ publisherForWorkspace: vi.fn() }));

import type { User } from "@prisma/client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { getOrCreateWorkspace, AdsHttpError } from "@/lib/ads/workspace";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { runAsAgent, type AgentContext } from "../context";
import { buildOzzyServer } from "../mcp-server";
import { TOOL_HINTS } from "../assistant";

const user = { id: "u1", email: "u1@example.com", name: "U One" } as User;
const stranger = { id: "u2", email: "u2@example.com", name: "U Two" } as User;
const agent = (over: Partial<AgentContext> = {}): AgentContext => ({ user, keyId: "k1", via: "mcp", auth: "key", ...over });

beforeEach(() => {
  db.workspaces = { wsA: { id: "wsA", name: "Alpha", ownerId: "u1" }, wsB: { id: "wsB", name: "Beta", ownerId: "u1" } };
  // u1 is in BOTH workspaces; wsA is the oldest. u2 is in neither.
  db.members = [{ workspaceId: "wsA", userId: "u1", role: "owner", createdAt: 1 }, { workspaceId: "wsB", userId: "u1", role: "owner", createdAt: 2 }];
  auth.cookieUser = user;
});

describe("workspace scoping (key / grant bound to one workspace)", () => {
  it("web session (no agent): unchanged, the user's oldest workspace", async () => {
    expect((await requireTeamAccess()).workspace.id).toBe("wsA");
    expect((await getOrCreateWorkspace(user)).id).toBe("wsA");
  });
  it("a key bound to B resolves B (not the oldest), with the user's role there", async () => {
    const a = await runAsAgent(agent({ workspaceId: "wsB" }), () => requireTeamAccess());
    expect(a.workspace.id).toBe("wsB");
    expect(a.role).toBe("owner");
    expect((await runAsAgent(agent({ workspaceId: "wsB" }), () => getOrCreateWorkspace(user))).id).toBe("wsB");
  });
  it("a key bound to A cannot reach B, and a key for a workspace the user isn't in fails closed (403)", async () => {
    expect((await runAsAgent(agent({ workspaceId: "wsA" }), () => requireTeamAccess())).workspace.id).toBe("wsA");
    for (const ctx of [agent({ workspaceId: "wsNope" }), agent({ user: stranger, workspaceId: "wsA" })]) {
      auth.cookieUser = ctx.user;
      const e = await runAsAgent(ctx, () => requireTeamAccess()).catch((x) => x);
      expect(e).toBeInstanceOf(AdsHttpError);
      expect(e).toMatchObject({ status: 403, code: "workspace_forbidden" });
    }
  });
  it("revoked membership is honoured immediately (no cached workspace)", async () => {
    db.members = db.members.filter((m) => m.workspaceId !== "wsB");
    const e = await runAsAgent(agent({ workspaceId: "wsB" }), () => requireTeamAccess()).catch((x) => x);
    expect(e).toMatchObject({ status: 403, code: "workspace_forbidden" });
  });
  it("an agent without a workspace fails closed instead of falling back to the oldest one", async () => {
    const e = await runAsAgent(agent({ workspaceId: undefined }), () => requireTeamAccess()).catch((x) => x);
    expect(e).toMatchObject({ status: 403, code: "workspace_unbound" });
  });
  it("human-only gate refuses every agent, bound or not", async () => {
    for (const ws of ["wsA", "wsB"]) {
      const e = await runAsAgent(agent({ workspaceId: ws }), () => requireTeamAccess({ human: true })).catch((x) => x);
      expect(e).toMatchObject({ status: 403, code: "api_key_refused" });
    }
  });
});

describe("growth tool surface", () => {
  it("registers the growth tools with honest annotations and no approve/resume/limit/authorize tool", async () => {
    const server = buildOzzyServer({ origin: "https://www.komendly.com", headers: new Headers() });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1" });
    await Promise.all([server.connect(a), client.connect(b)]);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ["growth_status", "growth_results", "growth_activity", "growth_pending", "growth_pause", "growth_request_authorization", "growth_preview_action"]) expect(names).toContain(n);
    expect(names.filter((n) => n.startsWith("growth_")).sort()).toEqual(["growth_activity", "growth_pause", "growth_pending", "growth_preview_action", "growth_request_authorization", "growth_results", "growth_status"]);
    // Nothing lets an assistant grant itself authority.
    expect(names.filter((n) => /approve|resume|authorize(?!_request)|set_limit|grant|launch_(campaign|meta)/.test(n.replace("growth_request_authorization", "")))).toEqual([]);
    const by = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    for (const n of ["growth_status", "growth_results", "growth_activity", "growth_pending", "growth_preview_action"]) expect(by[n]?.readOnlyHint, n).toBe(true);
    expect(by.growth_pause?.readOnlyHint).toBe(false);
    expect(by.growth_pause?.destructiveHint).toBe(false);
    expect(by.growth_request_authorization?.readOnlyHint).toBe(false);
    // The 16 existing tools are still there.
    expect(names.length).toBeGreaterThanOrEqual(16 + 7);
    for (const n of Object.keys(TOOL_HINTS)) expect(names, n).toContain(n);
    const instr = client.getInstructions() ?? "";
    expect(instr).toContain("growth_request_authorization");
    expect(instr).not.toContain("Ozzy doesn't publish to Meta");
  });
});
