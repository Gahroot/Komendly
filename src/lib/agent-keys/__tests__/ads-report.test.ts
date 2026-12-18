// ads_report MCP tool: read-only Meta results for the key's workspace, from its own encrypted connection and SELECTED ad account
// only. Access, the token and the Graph API are mocked (no network); the real reporting code runs on the fake Graph answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdsHttpError } from "@/lib/ads/workspace";

const s = vi.hoisted(() => ({
  access: vi.fn(), entitlement: vi.fn(), conn: vi.fn(), token: vi.fn(),
  graph: [] as Array<{ method: string; path: string; params: URLSearchParams; auth: string | null }>,
  insights: [] as unknown[], accountName: "Roof Co Ads" as string, accountId: "act_9876543210123456" as string,
}));
vi.mock("@/lib/ads/team/server", () => ({ requireTeamAccess: s.access }));
vi.mock("@/lib/growth-workspace/workspace-server", () => ({
  requireEntitlement: s.entitlement, loadWorkspaceView: vi.fn(), pauseGrowth: vi.fn(), previewForAccess: vi.fn(), requestAuthorization: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { metaConnection: { findUnique: s.conn } } }));
vi.mock("@/lib/ads/meta/connection", () => ({ loadMetaToken: s.token }));

import { registerGrowthTools } from "../growth-tools";
import { isRefusedForApiKey } from "../policy";
import { TOOL_HINTS } from "../assistant";

type Handler = (args: Record<string, unknown>) => Promise<{ isError?: boolean; structuredContent: Record<string, any>; content: { text: string }[] }>; // eslint-disable-line @typescript-eslint/no-explicit-any
const tools = new Map<string, { config: { annotations?: Record<string, unknown> }; handler: Handler }>();
const fakeServer = { registerTool: (name: string, config: never, handler: Handler) => { tools.set(name, { config, handler }); } };
registerGrowthTools(fakeServer as never, {
  origin: "https://www.komendly.com",
  ok: (text, data) => ({ content: [{ type: "text", text }], structuredContent: data }),
  fail: (message, extra) => ({ content: [{ type: "text", text: message }], structuredContent: { error: message, ...extra }, isError: true }),
  // Same as mcp-server.ts run(): an AdsHttpError becomes a tool error with its code.
  run: async (fn) => { try { return await fn(); } catch (e) { if (e instanceof AdsHttpError) return { content: [{ type: "text", text: e.message }], structuredContent: { error: e.message, code: e.code }, isError: true }; throw e; } },
});
const call = (args: Record<string, unknown> = {}) => tools.get("ads_report")!.handler(args);

const SELECTED = "9876543210123456";
const access = { user: { id: "u1" }, workspace: { id: "w1", ownerId: "u1" }, role: "owner" };
const row = (id: string, spend: string, leads: number, extra: Record<string, unknown> = {}) => ({
  campaign_id: id, campaign_name: `Campaign ${id}`, objective: "OUTCOME_LEADS", spend, impressions: "1000", inline_link_clicks: "20",
  actions: leads ? [{ action_type: "lead", value: String(leads) }] : [], ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  s.graph = [];
  s.accountName = "Roof Co Ads";
  s.insights = [row("120200000000000001", "120.00", 6), row("120200000000000002", "30.50", 0)];
  s.access.mockResolvedValue(access);
  s.entitlement.mockReturnValue(undefined);
  s.conn.mockResolvedValue({ workspaceId: "w1", adAccountId: `act_${SELECTED}` });
  s.token.mockResolvedValue({ mode: "graph", accessToken: "WORKSPACE_TOKEN_SECRET" });
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const path = u.pathname.replace(/^\/v[\d.]+\/?/, "");
    s.graph.push({ method: init?.method ?? "GET", path, params: u.searchParams, auth: new Headers(init?.headers).get("authorization") });
    const body = path === `act_${SELECTED}` ? { name: s.accountName, currency: "USD", timezone_name: "America/New_York" }
      : path === `act_${SELECTED}/insights` ? { data: s.insights }
      : path === "" ? {}
      : { error: { message: "unexpected", code: 100 } };
    return new Response(JSON.stringify(body), { status: path === "" || path.startsWith(`act_${SELECTED}`) ? 200 : 400 });
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("ads_report", () => {
  it("is registered read-only, and /api/mcp is not refused for agent keys", () => {
    expect(tools.get("ads_report")!.config.annotations).toMatchObject({ readOnlyHint: true });
    expect(TOOL_HINTS.ads_report).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(isRefusedForApiKey("/api/mcp")).toBe(false);
  });

  it("checks access like the other read tools (team access + paid entitlement)", async () => {
    s.entitlement.mockImplementationOnce(() => { throw new AdsHttpError(402, "needs_plan", "This needs a paid plan."); });
    const r = await call();
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ blocker_type: "plan", code: "needs_plan" });
    expect(s.entitlement).toHaveBeenCalledWith(access, "paid");
    expect(s.token).not.toHaveBeenCalled();
    expect(s.graph).toEqual([]);
  });

  it("needs the workspace's own connection with an ad account selected", async () => {
    s.conn.mockResolvedValueOnce(null);
    expect((await call()).structuredContent).toMatchObject({ blocker_type: "connection", code: "meta_not_connected" });
    s.conn.mockResolvedValueOnce({ workspaceId: "w1", adAccountId: null });
    expect((await call()).structuredContent).toMatchObject({ blocker_type: "connection", code: "meta_selection" });
    expect(s.conn).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: "w1" } }));
    expect(s.graph).toEqual([]);
  });

  it("reads only the selected ad account with the workspace's own token, GETs only, and labels evidence and coverage", async () => {
    const r = await call({ range: "last_7d", level: "campaign", limit: 1 });
    expect(r.isError).toBeUndefined();
    expect(s.token).toHaveBeenCalledWith("w1");
    expect(s.graph.every((c) => c.method === "GET")).toBe(true);
    expect(s.graph.every((c) => c.auth === "Bearer WORKSPACE_TOKEN_SECRET")).toBe(true);
    expect(s.graph.filter((c) => c.path.startsWith("act_")).map((c) => c.path)).toEqual([`act_${SELECTED}`, `act_${SELECTED}/insights`]);
    const d = r.structuredContent;
    expect(d).toMatchObject({ ad_account_id: `act_${SELECTED}`, currency: "USD", timezone: "America/New_York", level: "campaign", rows_total: 2 });
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0]).toMatchObject({ id: "120200000000000001", label: "Campaign 120200000000000001", spend_minor: 12000, leads: 6, results: 6, cost_per_result_minor: 2000 });
    expect(d.totals).toMatchObject({ spend_minor: 15050, leads: 6 });
    expect(d.coverage).toEqual({ complete: true, notes: expect.any(Array) });
    expect(d.evidence).toMatchObject({ spend: "measured", leads: "reported", purchases: "reported", cost_per_result: "estimate", missing: "unknown" });
    expect(JSON.stringify(r)).not.toContain("WORKSPACE_TOKEN_SECRET");
  });

  it("a malformed Meta row marks the report incomplete instead of counting it as zero", async () => {
    s.insights = [row("120200000000000001", "120.00", 6), row("120200000000000003", "not-a-number", 0)];
    const d = (await call({ range: { since: "2026-12-01", until: "2026-12-10" } })).structuredContent;
    expect(d).toMatchObject({ since: "2026-12-01", until: "2026-12-10", level: "account" });
    expect(d.coverage.complete).toBe(false);
    expect(d.totals.spend_minor).toBe(12000);
    expect(d.rows[0].id).toBe(`act_${SELECTED}`);
  });

  it("never returns lead names or contact details", async () => {
    s.accountName = "Call Pia Lead at (555) 010-4242 or pia.lead@example.com";
    s.insights = [row("120200000000000001", "10.00", 1, { campaign_name: "Leads for pia.lead@example.com (555) 010-4242" })];
    const out = JSON.stringify((await call({ level: "campaign" })).structuredContent);
    expect(out).not.toContain("pia.lead@example.com");
    expect(out).not.toContain("010-4242");
  });

  it("Meta errors become blockers, never numbers", async () => {
    s.token.mockRejectedValueOnce(new AdsHttpError(409, "meta_expired", "Your Meta connection expired. Reconnect to continue."));
    expect((await call()).structuredContent).toMatchObject({ blocker_type: "connection", code: "needs_reconnect" });
    s.insights = "nope" as never;
    const r = await call();
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ code: "meta_unreachable" });
    expect(r.structuredContent.totals).toBeUndefined();
  });

  it("rejects a backwards date range", async () => {
    const r = await call({ range: { since: "2026-12-10", until: "2026-12-01" } });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ code: "invalid_input" });
    expect(s.graph).toEqual([]);
  });
});
