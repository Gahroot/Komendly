// Ozzy MCP tools for the shared growth workspace (src/lib/growth-workspace): read it (redacted), pause it, preview an action,
// and ask the owner to authorize something. The same records, plan checks and rules as the web app. An assistant can never
// grant itself spend, approve a reply, raise a limit or resume: those stay behind requireTeamAccess({ human: true }) on the web.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { AdsHttpError } from "@/lib/ads/workspace";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { MAX_MONTHLY_LIMIT_MINOR, MIN_MONTHLY_LIMIT_MINOR, formatMoney } from "@/lib/ads/team/contracts";
import { blockerFor } from "@/lib/growth-workspace/blockers";
import { previewInputSchema } from "@/lib/growth-workspace/contracts";
import { redactForModel } from "@/lib/growth-workspace/redact";
import { AUTH_REQUEST_KINDS } from "@/lib/growth-workspace/workspace";
import { loadWorkspaceView, pauseGrowth, previewForAccess, requestAuthorization, requireEntitlement } from "@/lib/growth-workspace/workspace-server";
import { currentAgent } from "./context";
import { linkForAgent } from "./assistant";

type Structured = Record<string, unknown>;
export type GrowthToolResult = { content: { type: "text"; text: string }[]; structuredContent: Structured; isError?: boolean };

/** Helpers the MCP server already has (passed in so this file doesn't import mcp-server.ts). */
export interface GrowthToolHelpers {
  origin: string;
  ok: (text: string, data: Structured) => GrowthToolResult;
  fail: (message: string, extra?: Structured) => GrowthToolResult;
  run: (fn: () => Promise<GrowthToolResult>) => Promise<GrowthToolResult>;
}

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
/** Redacted (second layer; the builders already copy only allow-listed fields) and snake_case like the other Ozzy tools. */
export function modelOut<T>(data: T): Structured {
  const walk = (v: unknown): unknown => Array.isArray(v) ? v.map(walk) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [snake(k), walk(x)])) : v;
  return walk(redactForModel(data)) as Structured;
}

export function registerGrowthTools(server: McpServer, h: GrowthToolHelpers): void {
  const link = (u: string) => linkForAgent(u);
  /** Plan / permission / connection / approval problems come back as { blocker_type, code, message, self_service_url }. */
  const guard = (fn: () => Promise<GrowthToolResult>) =>
    h.run(async () => {
      try {
        return await fn();
      } catch (e) {
        if (e instanceof AdsHttpError) {
          const b = blockerFor(e.code, e.message, link);
          if (b) return h.fail(b.message, { ...b });
        }
        throw e;
      }
    });
  const access = () => requireTeamAccess();
  /** Read tools: the plan is checked at call time (402 needs_plan -> structured plan blocker). */
  const readAccess = async () => {
    const a = await requireTeamAccess();
    requireEntitlement(a, "paid");
    return a;
  };

  server.registerTool(
    "growth_status",
    { title: "Growth status", description: "The customer's one growth workspace in a single read: business and brief, plan, connection health (Meta, forms, Stripe...), objective, what authority the owner has delegated (monthly ad limit, reply rules), spend this month, pause state, anything waiting on the owner, upcoming work and what's blocking. Counts and stages only; never lead names, emails, phones or messages.", inputSchema: {}, annotations: { readOnlyHint: true, openWorldHint: true } },
    () =>
      guard(async () => {
        const a = await readAccess();
        const v = await loadWorkspaceView(a, h.origin, { link });
        const data = { workspace_id: v.workspaceId, generated_at: v.generatedAt, business: v.business, plan: v.plan, connections: v.connections, objective: v.objective, authority: v.authority, spend: v.spend, pause: v.pause, pending_count: v.pending.length, upcoming: v.upcoming, blockers: v.blockers };
        const line = `${v.business.businessName}: ${v.pause.paused ? "paused" : "running"}, plan ${v.plan.entitlement}, ${v.pending.length} waiting on the owner, ${v.blockers.length} blocker${v.blockers.length === 1 ? "" : "s"}.`;
        return h.ok(line, modelOut(data));
      }),
  );

  server.registerTool(
    "growth_results",
    { title: "Growth results", description: "Business results for the last 30 days with an evidence class on every number: verified (a provider payment), owner_entered, platform_reported (Meta), system_recorded (Komendly received/handled it), estimated, test, unknown. Plus ad spend and the open pipeline by stage. Never present owner_entered or estimated numbers as verified.", inputSchema: {}, annotations: { readOnlyHint: true, openWorldHint: true } },
    () =>
      guard(async () => {
        const v = await loadWorkspaceView(await readAccess(), h.origin, { link });
        return h.ok(`${v.results.metrics.length} results over ${v.results.windowDays} days. Each has an evidence class; only "verified" is proven by a payment.`, modelOut({ window_days: v.results.windowDays, metrics: v.results.metrics, pipeline: v.results.pipeline, spend: v.spend }));
      }),
  );

  server.registerTool(
    "growth_activity",
    { title: "Growth activity", description: "What Ozzy's team and the owner did, newest first: kind, role, plain label, outcome, time. Lead and inquiry rows are fixed sentences (no names, contact details or message text).", inputSchema: { limit: z.number().int().min(1).max(50).optional(), kind: z.string().max(60).optional().describe("Only this kind, e.g. campaign_launched, ad_paused, inquiry_replied.") }, annotations: { readOnlyHint: true, openWorldHint: true } },
    ({ limit, kind }) =>
      guard(async () => {
        const v = await loadWorkspaceView(await readAccess(), h.origin, { link });
        const items = v.activity.filter((x) => !kind || x.kind === kind).slice(0, limit ?? 20);
        return h.ok(`${items.length} recent action${items.length === 1 ? "" : "s"}.`, modelOut({ activity: items }));
      }),
  );

  server.registerTool(
    "growth_pending",
    { title: "Waiting on the owner", description: "Decisions only the owner can make: reply drafts awaiting approval (state and stage only, no message text), and authorization requests assistants have made. Each has a self_service_url where the owner decides on komendly.com.", inputSchema: {}, annotations: { readOnlyHint: true, openWorldHint: true } },
    () =>
      guard(async () => {
        const v = await loadWorkspaceView(await readAccess(), h.origin, { link });
        return h.ok(v.pending.length ? `${v.pending.length} decision${v.pending.length === 1 ? "" : "s"} waiting on the owner. Only they can approve, on komendly.com.` : "Nothing is waiting on the owner.", modelOut({ pending: v.pending, blockers: v.blockers }));
      }),
  );

  server.registerTool(
    "growth_pause",
    { title: "Pause Ozzy", description: "Stop Ozzy's growth work right now: scope \"ads\" pauses the Meta campaign, \"inquiry_replies\" stops automatic replies, \"all\" (default) does both. Always safe. Turning things back on is the owner's: they resume on komendly.com (an assistant can't).", inputSchema: { scope: z.enum(["all", "ads", "inquiry_replies"]).optional() }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
    ({ scope }) =>
      guard(async () => {
        const a = await access();
        const r = await pauseGrowth(a, scope ?? "all", h.origin);
        const text = r.changed.length ? `Paused: ${r.changed.join(", ").replace("inquiry_replies", "inquiry replies")}. Only the owner can turn it back on (komendly.com).` : "Already paused; nothing changed.";
        return h.ok(text, modelOut({ paused: true, ads_paused: r.adsPaused, inquiry_replies_paused: r.inquiryRepliesPaused, changed: r.changed, resume_by: "owner_on_web", self_service_url: link("https://www.komendly.com/ads/team") }));
      }),
  );

  server.registerTool(
    "growth_request_authorization",
    { title: "Ask the owner to authorize", description: "Ask the owner to approve something only they can grant: an ad spend limit (kind spend_limit, with monthly_limit_usd), turning ads back on (resume) or automatic replies (send_policy). Creates a pending request the owner sees on komendly.com and returns a self_service_url to give them. Nothing changes until they act themselves; this never grants, raises or approves anything.", inputSchema: { kind: z.enum(AUTH_REQUEST_KINDS), monthly_limit_usd: z.number().positive().max(1_000_000).optional().describe(`For spend_limit: dollars a month (${formatMoney(MIN_MONTHLY_LIMIT_MINOR)} to ${formatMoney(MAX_MONTHLY_LIMIT_MINOR)}).`), reason: z.string().trim().max(400).optional().describe("Why, in one or two plain sentences.") }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
    ({ kind, monthly_limit_usd, reason }) =>
      guard(async () => {
        const a = await access();
        let minor: number | null = null;
        if (kind === "spend_limit") {
          if (monthly_limit_usd === undefined) throw new AdsHttpError(400, "invalid", "Give monthly_limit_usd for a spend limit request.");
          minor = Math.round(monthly_limit_usd * 100);
          if (minor < MIN_MONTHLY_LIMIT_MINOR || minor > MAX_MONTHLY_LIMIT_MINOR) throw new AdsHttpError(400, "invalid", `Monthly limit must be between ${formatMoney(MIN_MONTHLY_LIMIT_MINOR)} and ${formatMoney(MAX_MONTHLY_LIMIT_MINOR)}.`);
        }
        const r = await requestAuthorization(a, { requestKind: kind, monthlyLimitMinor: minor, reason: reason ?? null }, currentAgent()?.clientName ?? (currentAgent()?.auth === "key" ? "API key" : null), link);
        return h.ok(r.created ? "Request sent. The owner has to approve it on komendly.com; nothing changes until they do." : "That request is already waiting for the owner.", modelOut({ decision_id: r.id, status: "pending", created: r.created, needs: "owner", self_service_url: r.url, note: "Give the owner this link. You cannot approve it, and nothing is authorized yet." }));
      }),
  );

  server.registerTool(
    "growth_preview_action",
    { title: "Preview an action", description: "Draft and validate a proposed change without doing it: scope, cost, impact, required approvals, whether it's reversible and how to undo, and any blockers (plan, connection, approval). kind: pause_ads, pause_inquiry_replies, pause_all, resume, set_monthly_limit, authorize_spend, launch_meta_campaign, set_autopilot_focus, create_ad_pack, create_video, send_inquiry_reply. No side effects.", inputSchema: previewInputSchema.shape, annotations: { readOnlyHint: true, openWorldHint: true } },
    (input) =>
      guard(async () => {
        const a = await readAccess();
        const r = await previewForAccess(a, input, h.origin, link);
        if (!r.ok) throw new AdsHttpError(400, "invalid", r.error);
        const e = r.envelope;
        return h.ok(e.status === "blocked" ? `Can't run yet: ${e.blockers[0]?.message ?? "needs the owner"}` : "Valid. Nothing has been run.", modelOut({ action: e }));
      }),
  );
}
