// In-memory CaptainStore + scripted provider + fake Meta Graph for the Captain tests. No network, no database.
import { GraphClient } from "../../../src/lib/ads/meta/core/graph-publisher";
import { captainAttachment, type CaptainStepOutput } from "../../../src/lib/captain/contracts";
import type { AIProvider, TextRequest } from "../../src/providers/types";
import type { AdEditProgress, EditableAd, EditQueued, GoogleAccess, GoogleCampaignRow, AdsEventRow, CaptainMessageRow, CaptainSessionRow, CaptainStore, CaptainWorkspaceRow, CreativeRow, EventInput, MandateRow, MetaAccess } from "../../src/captain/store";

export const NOW = new Date("2026-12-17T18:00:00Z");

/** Fake Graph: answers GETs by path (+ `@since` of time_range); fails the test on any POST. */
export function fakeGraph(routes: Record<string, unknown>) {
  const calls: URL[] = [];
  const posts: string[] = [];
  const fetch = async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (init?.method !== "GET") { posts.push(url.pathname); return Response.json({ error: { message: "no writes" } }, { status: 400 }); }
    calls.push(url);
    const path = url.pathname.replace(/^\/v\d+\.\d+\/?/, "");
    const tr = url.searchParams.get("time_range");
    const since = tr ? (JSON.parse(tr) as { since: string }).since : null;
    const key = since && routes[`${path}@${since}`] !== undefined ? `${path}@${since}` : path;
    const r = routes[key];
    if (r === undefined) return Response.json({ error: { message: `no fixture for ${key}` } }, { status: 400 });
    return Response.json(r);
  };
  return { graph: new GraphClient({ accessToken: "t", fetch }), calls, posts };
}

export const ACCOUNT = { name: "Joe's Plumbing", currency: "USD", timezone_name: "America/Los_Angeles" };
export const leadCampaign = { campaign_id: "111", campaign_name: "Leads", objective: "OUTCOME_LEADS", spend: "100.50", impressions: "10000", inline_link_clicks: "200", actions: [{ action_type: "lead", value: "10" }] };
export const salesCampaign = {
  campaign_id: "222", campaign_name: "Shop", objective: "OUTCOME_SALES", spend: "50", impressions: "5000", inline_link_clicks: "100",
  actions: [{ action_type: "omni_purchase", value: "4" }], action_values: [{ action_type: "omni_purchase", value: "400.00" }],
};
export const metaRoutes = (): Record<string, unknown> => ({
  act_77: ACCOUNT,
  "act_77/insights": { data: [leadCampaign, salesCampaign] },
  "act_77/campaigns": { data: [{ id: "111", name: "Leads", effective_status: "ACTIVE", objective: "OUTCOME_LEADS", daily_budget: "3000" }] },
  "": { 111: { effective_status: "ACTIVE" }, 222: { effective_status: "PAUSED" } },
});

export interface FakeState {
  editable: Map<string, EditableAd>;
  creatives: Map<string, CreativeRow>;
  editJobs: Array<{ type: "edit" | "convert"; adId: string; id: string; patch: unknown }>;
  /** Job progress by edit/convert id (default: done). */
  jobProgress: Map<string, AdEditProgress>;
  queueResult: EditQueued;
  google: GoogleAccess;
  googleRows: GoogleCampaignRow[];
  hostRun: { runId: string; adId: string | null } | null;
  jobStates: Map<string, { status: string; payload: Record<string, unknown> }>;
  sessions: Map<string, CaptainSessionRow>;
  messages: Map<string, CaptainMessageRow & { attachments?: unknown; error?: string | null; jobId?: string | null }>;
  workspaces: Map<string, CaptainWorkspaceRow>;
  flags: Map<string, boolean>;
  adsEvents: AdsEventRow[];
  studioEvents: Array<{ sessionId: string; messageId: string; type: string; data: Record<string, unknown> }>;
  meta: MetaAccess;
  mandate: MandateRow | null;
  delegations: Array<{ metaCampaignId: string; status: string }>;
  gate: { priorRenders: number; sessionFree: boolean; autopilot: boolean };
  videos: Array<{ byMessageId: string; brief: string; assistantMessageId: string }>;
  drops: Array<{ week: string; focus: string }>;
  runs: Map<string, { status: string; workspaceId: string; ads: CreativeRow[] }>;
  readyAds: string[];
  finishCalls: number;
  posted: Array<{ followupId: string; content: string; attachments: unknown[] }>;
  /** AdJob rows the store created (check-ins). */
  jobs: Array<{ id: string; type: string; workspaceId: string; payload: Record<string, unknown> }>;
}

export function fakeStore(over: Partial<FakeState> = {}) {
  let n = 0;
  const id = (p: string) => `${p}${++n}`;
  const s: FakeState = {
    sessions: new Map([["sess1", { id: "sess1", workspaceId: "ws1", userId: "owner1", status: "queued", archivedAt: null }]]),
    messages: new Map([
      ["u1", { id: "u1", sessionId: "sess1", role: "user", content: "How are my ads doing this month?", status: "done", createdAt: new Date(NOW.getTime() - 2000) }],
      ["a1", { id: "a1", sessionId: "sess1", role: "assistant", content: "", status: "queued", createdAt: new Date(NOW.getTime() - 1000) }],
    ]),
    workspaces: new Map([["ws1", { id: "ws1", name: "Joe's", ownerId: "owner1", adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null, unlimitedUntil: null, creditBalance: 0, studioFreeVideos: 0 }]]),
    flags: new Map([["sys_ozzy_captain_actions", true]]),
    adsEvents: [],
    studioEvents: [],
    meta: { connected: true, adAccountId: "77", graph: fakeGraph(metaRoutes()).graph },
    mandate: null,
    delegations: [],
    gate: { priorRenders: 0, sessionFree: false, autopilot: false },
    videos: [],
    drops: [],
    runs: new Map(),
    readyAds: [],
    finishCalls: 0,
    posted: [],
    jobs: [],
    editable: new Map(), creatives: new Map(), editJobs: [], jobProgress: new Map(), queueResult: { ok: true },
    google: { connected: false, reason: "Google Ads isn't connected yet." }, googleRows: [], hostRun: { runId: "run1", adId: "ad1" }, jobStates: new Map(),
    ...over,
  };
  let clock = 0;
  const store: CaptainStore = {
    async session(sid) { return s.sessions.get(sid) ?? null; },
    async message(mid) { return s.messages.get(mid) ?? null; },
    async startTurn({ sessionId, assistantMessageId, jobId }) {
      const m = s.messages.get(assistantMessageId);
      if (!m || !["queued", "streaming"].includes(m.status)) return false;
      m.status = "streaming"; m.jobId = jobId;
      s.sessions.get(sessionId)!.status = "working";
      return true;
    },
    async countEvents(messageId, types) { return s.studioEvents.filter((e) => e.messageId === messageId && types.includes(e.type)).length; },
    async writeEvents(sessionId, messageId, rows: readonly EventInput[]) { for (const r of rows) s.studioEvents.push({ sessionId, messageId, type: r.type, data: r.data }); },
    async finishTurn({ sessionId, assistantMessageId, status, content, attachments, error }) {
      s.finishCalls++;
      const m = s.messages.get(assistantMessageId);
      if (!m || !["queued", "streaming"].includes(m.status)) return false;
      Object.assign(m, { status, content, attachments, error: error ?? null });
      const latest = [...s.messages.values()].filter((x) => x.sessionId === sessionId && x.role === "assistant").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      if (!latest || latest.id === assistantMessageId) s.sessions.get(sessionId)!.status = "idle";
      return true;
    },
    async recentMessages(sessionId, before, limit) {
      return [...s.messages.values()].filter((m) => m.sessionId === sessionId && m.createdAt < before).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).slice(-limit);
    },
    async workspace(wid) { return s.workspaces.get(wid) ?? null; },
    async flag(key) { return s.flags.has(key) ? s.flags.get(key)! : null; },
    async events(workspaceId, names, q = {}) {
      return s.adsEvents.filter((e) => e.workspaceId === workspaceId && names.includes(e.name) && (!q.since || e.createdAt >= q.since))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, q.take ?? 200);
    },
    async event(eid) { return s.adsEvents.find((e) => e.id === eid) ?? null; },
    async addEvent(e) {
      const row: AdsEventRow = { id: id("ev"), name: e.name, workspaceId: e.workspaceId, userId: e.userId, props: JSON.parse(JSON.stringify(e.props)), createdAt: new Date(NOW.getTime() + ++clock) };
      s.adsEvents.push(row);
      return row.id;
    },
    async meta() { return s.meta; },
    async mandate() { return s.mandate; },
    async delegations() { return s.delegations; },
    async autopilotTimezone() { return null; },
    async leads() { return []; },
    async lead() { return null; },
    async leadStatusEvents() { return []; },
    async leadEvidence() { return { leads: [], events: [], opportunities: [] }; },
    async brand() { return { name: "Joe's Plumbing", url: "https://joes.example", mainOffer: null, audience: null, voice: null, domain: "joes.example", source: "own_runs" as const }; },
    async growthBrief() { return null; },
    async creative() { return []; },
    async adById(_w, aid) { return s.creatives.get(aid) ?? null; },
    newId() { return id("e"); },
    async editableAd(_w, aid) { return s.editable.get(aid) ?? null; },
    async editPass() { return { boughtAt: null, refundedAt: null }; },
    async queueEdit(_w, e) { if (s.queueResult.ok) s.editJobs.push({ type: "edit", adId: e.adId, id: e.editId, patch: e.patch }); return s.queueResult; },
    async queueConvert(_w, e) { if (s.queueResult.ok) s.editJobs.push({ type: "convert", adId: e.adId, id: e.convertId!, patch: null }); return s.queueResult; },
    async editState(_w, _a, eid) { return s.editJobs.some((j) => j.id === eid) ? s.jobProgress.get(eid) ?? { state: "done" } : null; },
    async convertState(_w, _a, cid) { return s.jobProgress.get(cid) ?? { state: "done" }; },
    async google() { return s.google; },
    async googleCampaigns() { return s.googleRows; },
    async googleHostRun() { return s.hostRun; },
    async jobState(jid) { return s.jobStates.get(jid) ?? null; },
    async readyAdIds(_w, ids) { return ids.filter((x) => s.readyAds.includes(x)); },
    async marketingActions() { return []; },
    async studioGate() { return s.gate; },
    async existingVideo(_sid, by) { const v = s.videos.find((x) => x.byMessageId === by); return v ? { assistantMessageId: v.assistantMessageId } : null; },
    async enqueueVideo(o) {
      const v = { byMessageId: o.byMessageId, brief: o.brief, assistantMessageId: id("va") };
      s.videos.push(v);
      return { assistantMessageId: v.assistantMessageId, jobId: id("job") };
    },
    async startAdsDrop(o) {
      if (s.drops.some((d) => d.week === o.week)) return { created: false, week: o.week, reason: "already_this_week" };
      s.drops.push({ week: o.week, focus: o.focus });
      return { created: true, runId: id("run"), week: o.week };
    },
    async followups(since) { return s.adsEvents.filter((e) => e.name === "captain_followup" && e.createdAt >= since).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()); },
    async run(runId) { return s.runs.get(runId) ?? null; },
    async replyStatus(mid) { const m = s.messages.get(mid); if (!m) return null; const ids = [...s.messages.values()].filter((x) => x.sessionId === m.sessionId && x.role === "assistant"); return { status: m.status, sessionId: m.sessionId, newerReply: ids.indexOf(m) < ids.length - 1 }; },
    async postFollowup(o) {
      if (s.adsEvents.some((e) => e.name === "captain_followup" && (e.props as { followupId?: string }).followupId === o.followupId)) return null;
      const sess = s.sessions.get(o.sessionId);
      if (!sess || sess.archivedAt || ["queued", "working"].includes(sess.status)) return null;
      const mid = id("fm");
      s.messages.set(mid, { id: mid, sessionId: o.sessionId, role: "assistant", content: o.content, status: "done", createdAt: new Date(NOW.getTime() + ++clock), attachments: o.attachments });
      s.posted.push({ followupId: o.followupId, content: o.content, attachments: o.attachments });
      await store.addEvent({ workspaceId: o.workspaceId, userId: null, name: "captain_followup", props: { ...o.marker, followupId: o.followupId, postedMessageId: mid } });
      return mid;
    },
    async captainHomes() {
      // Per workspace: the owner's non-archived session with a Captain reply, the one with the newest message.
      const best = new Map<string, { sessionId: string; workspaceId: string; status: string; at: number; lastActivityAt: Date }>();
      for (const sess of s.sessions.values()) {
        const ws = s.workspaces.get(sess.workspaceId);
        if (!ws || sess.archivedAt || sess.userId !== ws.ownerId) continue;
        const msgs = [...s.messages.values()].filter((m) => m.sessionId === sess.id);
        if (!msgs.some((m) => m.role === "assistant" && captainAttachment(m.attachments))) continue;
        const at = Math.max(...msgs.map((m) => m.createdAt.getTime()));
        const cur = best.get(sess.workspaceId);
        if (!cur || at > cur.at) best.set(sess.workspaceId, { sessionId: sess.id, workspaceId: sess.workspaceId, status: sess.status, at, lastActivityAt: new Date(at) });
      }
      return [...best.values()].map(({ at: _at, ...r }) => r);
    },
    async startCheckin(o) {
      if (s.adsEvents.some((e) => e.workspaceId === o.workspaceId && e.name === "captain_followup" && (e.props as { kind?: string }).kind === o.kind && (e.props as { ref?: string }).ref === o.ref)) return { started: false, reason: "exists" };
      const sess = s.sessions.get(o.sessionId);
      if (!sess || sess.workspaceId !== o.workspaceId || sess.archivedAt) return { started: false, reason: "gone" };
      if (["queued", "working"].includes(sess.status)) return { started: false, reason: "busy" };
      sess.status = "queued";
      const mid = id("ca");
      s.messages.set(mid, { id: mid, sessionId: o.sessionId, role: "assistant", content: "", status: "queued", createdAt: new Date(o.now.getTime() + ++clock) });
      const followupId = await store.addEvent({ workspaceId: o.workspaceId, userId: null, name: "captain_followup", props: { kind: o.kind, sessionId: o.sessionId, ref: o.ref, postedMessageId: mid, at: o.now.toISOString() } });
      const job = { id: id("job"), type: "ozzy_captain_turn", workspaceId: o.workspaceId, payload: { sessionId: o.sessionId, assistantMessageId: mid, userId: o.ownerId, followupId } };
      s.jobs.push(job);
      s.messages.get(mid)!.jobId = job.id;
      return { started: true, followupId, assistantMessageId: mid, jobId: job.id };
    },
  };
  return { store, state: s };
}

type Step = Partial<CaptainStepOutput> | ((req: TextRequest) => Partial<CaptainStepOutput>);
/** Scripted provider: each text() call returns the next step (progress/calls default to empty, reply to null). */
export function scriptedProvider(steps: Step[]) {
  const prompts: TextRequest[] = [];
  let i = 0;
  const provider: AIProvider = {
    name: "openai",
    async text(req) {
      prompts.push(req);
      const s = steps[Math.min(i++, steps.length - 1)]!;
      const out = typeof s === "function" ? s(req) : s;
      const json = { progress: "Working", calls: [], reply: null, ...out };
      return { text: JSON.stringify(json), json, usage: { costMicros: 1, latencyMs: 1 } };
    },
    async image() { throw new Error("no images"); },
    async health() { return { ok: true }; },
  };
  return { provider, prompts, calls: () => i };
}

export const call = (tool: string, args: unknown = {}) => ({ tool, argsJson: JSON.stringify(args) }) as CaptainStepOutput["calls"][number];
export const reply = (text: string, attach: string[] = [], suggestions: string[] = []) => ({ reply: { text, attach, suggestions } });
