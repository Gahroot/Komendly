// Captain Ozzy's tools: every tool in CAPTAIN_TOOLS over the CaptainStore. Reads return compact text for the model plus
// blocks (cards) built from the same real data; internal writes are AdsEvent rows; delegated work goes through the existing
// Studio turn / weekly pack; proposals are AdsEvent rows the owner approves on the web. NOTHING here executes a proposal or
// writes to Meta (the Graph client is used for GET reads only).
import {
  CAPTAIN_ACTIONS_FLAG, CAPTAIN_DECISION_EVENT, CAPTAIN_FOLLOWUP_EVENT, CAPTAIN_LIMITS_EVENT, CAPTAIN_MEMORY_EVENT, CAPTAIN_OBJECTIVE_EVENT,
  CAPTAIN_PROPOSAL_EVENT, CAPTAIN_PROPOSAL_TTL_HOURS, captainDecisionSchema, captainFollowupSchema, captainMemoryFactSchema, captainObjectiveSchema,
  captainProposalSchema, captainSalesFlagKeys, foldMemory, hardDailyPlan, ownerLimitsSchema, pickSalesPixel, salesLaunchPlan,
  APP_PAGES, appPageHref, adsPackArgsSchema, adsPackCredits, siteDomain,
  type CaptainBlock, type CaptainFollowup, type CaptainMemoryFact, type CaptainObjective, type CaptainProposal, type CaptainToolArgs,
  type CaptainToolName, type MetaReport, type OwnerLimits, type ReportGoal, type ReportRow,
} from "../../../src/lib/captain/contracts";
import { isDelivering, readCampaignTree, readLiveState, readObject, sameAdAccount, type CampaignTree, type LiveLevel } from "../../../src/lib/ads/meta/core/live";
import { planTurnOn, turnOnFingerprint } from "../../../src/lib/ads/team/turn-on";
import { TEAM_KILL_FLAG, TEAM_SYSTEM_KEY } from "../../../src/lib/ads/team/contracts";
import { systemFlagKey } from "../../../src/lib/growth/systems";
import { CREDIT_COST } from "../../../src/lib/ads/contracts";
import { STUDIO_PRICE } from "../../../src/lib/studio/contracts";
import { readAdDetail, readCampaigns, readMetaReport, readReportAccount, resolveRange, type AccountCampaign, type ReportAccount } from "../../../src/lib/ads/meta/core/reporting";
import { LEAD_STATUS_EVENT, isLeadStatus, type LeadStatus } from "../../../src/lib/ads/running/lead-inbox";
import { combineOutcomes, placementOutcomes } from "../../../src/lib/ads/team/outcomes";
import { authorizationText, MAX_MONTHLY_LIMIT_MINOR, MIN_MONTHLY_LIMIT_MINOR } from "../../../src/lib/ads/team/contracts";
import { listPixels } from "../../../src/lib/ads/meta/core/team-graph";
import { canSelfManage, isUnlimitedPlan } from "../../../src/lib/ads/billing-config";
import { isPaidWorkspace } from "../../../src/lib/ads/billing-gates";
import { isAdDepartment, isoWeekKey } from "../../../src/lib/ads/weekly-drop";
import { canStartStudioTurn } from "../../../src/lib/studio/contracts";
import type { CaptainSessionRow, CaptainStore, CaptainWorkspaceRow, CreativeRow, MetaAccess } from "./store";
import { editAdTool } from "./edit-ad";
import { googleStatus, proposeGoogleSearch, proposeGoogleState } from "./google-ads";
import { clip, count, daysBetween, delta, money, pct } from "./format";

export interface ToolEnv {
  store: CaptainStore;
  ws: CaptainWorkspaceRow;
  session: CaptainSessionRow;
  /** The owner (the turn refuses anyone else before a tool runs). */
  userId: string;
  /** The Captain reply this turn writes (proposals and delegated work point back to it; restart safety). */
  assistantMessageId: string;
  now: Date;
  signal?: AbortSignal;
  /** Block ids unique within the turn ("b1", "b2"...). */
  nextBlockId(): string;
  /** Per-turn memo (Meta access, account, limits): tools share one read. */
  cache: Map<string, Promise<unknown>>;
}
export interface ToolOutput { text: string; blocks: CaptainBlock[] }
/** An owner-facing refusal or problem: goes back to the model as text, the turn carries on. */
export class ToolRefusal extends Error {}

const DAY_MS = 86_400_000;
const NEWEST_TAKE = 200;
const stripAct = (id: string) => id.replace(/^act_/, "");

function memo<T>(env: ToolEnv, key: string, f: () => Promise<T>): Promise<T> {
  let p = env.cache.get(key) as Promise<T> | undefined;
  if (!p) {
    p = f();
    env.cache.set(key, p);
  }
  return p;
}

export function appUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.LIFECYCLE_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "");
}

/** One Komendly ad in an "ads" block. The edit id in the picture's address keeps a browser from showing the picture from before an edit. */
export function adItem(a: CreativeRow, badge?: "new" | "draft"): Extract<CaptainBlock, { kind: "ads" }>["items"][number] {
  const base = appUrl();
  return {
    id: a.id, name: clip(a.headline || "Untitled ad", 140), headline: clip(a.headline, 200), ...(a.body ? { body: clip(a.body, 600) } : {}),
    ...(a.previewAssetId && base.startsWith("https://") ? { imageUrl: `${base}/api/ads/assets/${encodeURIComponent(a.previewAssetId)}/preview${a.version ? `?v=${encodeURIComponent(a.version)}` : ""}` } : {}),
    status: a.status, ...(badge ? { badge } : {}), metrics: [],
  };
}

const metaAccess = (env: ToolEnv): Promise<MetaAccess> => memo(env, "meta", () => env.store.meta(env.ws.id, env.now));

/** Connected Meta + the account's name/currency/time zone, or a refusal the model can pass on. */
async function connectedAccount(env: ToolEnv): Promise<{ meta: Extract<MetaAccess, { connected: true }>; adAccountId: string; account: ReportAccount }> {
  const meta = await metaAccess(env);
  if (!meta.connected) throw new ToolRefusal(meta.needsReconnect ? `Meta needs reconnecting before I can read it (${meta.reason}).` : "Meta isn't connected, so I can't read ad results yet.");
  if (!meta.adAccountId) throw new ToolRefusal("Meta is connected but no ad account is picked yet.");
  const adAccountId = meta.adAccountId;
  const account = await memo(env, `account:${adAccountId}`, () => readReportAccount(meta.graph, adAccountId, env.signal));
  return { meta, adAccountId, account };
}

export async function newestProps(env: Pick<ToolEnv, "store" | "ws">, name: string): Promise<unknown> {
  return (await env.store.events(env.ws.id, [name], { take: 1 }))[0]?.props ?? null;
}
export async function loadOwnerLimits(env: Pick<ToolEnv, "store" | "ws">): Promise<OwnerLimits | null> {
  const p = ownerLimitsSchema.safeParse(await newestProps(env, CAPTAIN_LIMITS_EVENT));
  return p.success ? p.data : null;
}
export async function loadObjective(env: Pick<ToolEnv, "store" | "ws">): Promise<CaptainObjective | null> {
  const p = captainObjectiveSchema.safeParse(await newestProps(env, CAPTAIN_OBJECTIVE_EVENT));
  return p.success ? p.data : null;
}
export async function loadMemory(env: Pick<ToolEnv, "store" | "ws">): Promise<CaptainMemoryFact[]> {
  return foldMemory(await env.store.events(env.ws.id, [CAPTAIN_MEMORY_EVENT], { take: 500 }));
}

/** Safety switch for anything that spends credits, starts work or proposes a money change. Off unless the flag is explicitly on
 * (the web approve route uses the same rule, so Captain never proposes what the owner couldn't approve). */
export async function requireActions(env: ToolEnv): Promise<void> {
  if ((await env.store.flag(CAPTAIN_ACTIONS_FLAG)) !== true) {
    throw new ToolRefusal("My actions are switched off right now (safety switch), so I can't start work or prepare changes. I can still read and explain your results.");
  }
}

const rangeLabel = (r: { since: string; until: string; label: string }) => ({ since: r.since, until: r.until, label: clip(r.label, 60) });
export const blockList = (blocks: readonly CaptainBlock[]) => (blocks.length ? `\nBlocks you can attach: ${blocks.map((b) => `${b.id} (${b.kind})`).join(", ")}` : "");
const GOAL_NOUN: Record<ReportGoal, [string, string]> = {
  leads: ["lead", "leads"], purchases: ["purchase", "purchases"], traffic: ["link click", "link clicks"], awareness: ["impression", "impressions"],
  engagement: ["engagement", "engagements"], other: ["result", "results"],
};
const noun = (goal: ReportGoal, n: number) => GOAL_NOUN[goal][n === 1 ? 0 : 1];

// ---------------------------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------------------------

async function accountStatus(env: ToolEnv): Promise<ToolOutput> {
  const { store, ws } = env;
  const [meta, mandate, delegations, limits, actionsFlag] = await Promise.all([
    metaAccess(env), store.mandate(ws.id), store.delegations(ws.id), loadOwnerLimits(env), store.flag(CAPTAIN_ACTIONS_FLAG),
  ]);
  const lines: string[] = [];
  const blocks: CaptainBlock[] = [];
  lines.push(`Plan: ${ws.adsPlan} (${ws.subscriptionStatus}). Can manage campaigns through Ozzy: ${canSelfManage(ws) ? "yes" : "no"}.`);
  const unlimited = isUnlimitedPlan(ws, env.now);
  lines.push(`Credits: ${count(ws.creditBalance)}. Free videos left: ${count(ws.studioFreeVideos)}.`);
  lines.push(unlimited
    ? "What credits buy: this plan includes Ad Packs and Studio videos at 0 credits (fair use)."
    : `What credits buy: a static ad = ${CREDIT_COST.staticPerRatio} credit per size (10 statics in 4:5 = ${adsPackCredits({ count: 10, ratios: ["4:5"], motion: false, unlimited: false })}, in 3 sizes = ${adsPackCredits({ count: 10, ratios: ["1:1", "4:5", "9:16"], motion: false, unlimited: false })}); a motion ad = ${CREDIT_COST.motion}; a new Studio video = ${STUDIO_PRICE.newShort} credits (${STUDIO_PRICE.newLong} if over ${STUDIO_PRICE.longOverSeconds}s; first ${STUDIO_PRICE.includedRevisions} revisions included, then ${STUDIO_PRICE.revision} each; charged only when delivered). More credits: ${APP_PAGES.billing.href}.`);
  if (!meta.connected) {
    lines.push(meta.needsReconnect ? `Meta: needs reconnecting (${meta.reason}).` : "Meta: not connected.");
    blocks.push({ kind: "notice", id: env.nextBlockId(), tone: "warning", text: meta.needsReconnect ? "Meta needs reconnecting before I can read your results." : "Connect Meta so I can read your ad results.", action: { label: "Connect Meta", href: "/ads/meta" } });
  } else if (!meta.adAccountId) {
    lines.push("Meta: connected, but no ad account is picked.");
  } else {
    try {
      const { account } = await connectedAccount(env);
      lines.push(`Meta: connected to ad account "${account.name ?? account.id}" (${account.id}), billed in ${account.currency}, time zone ${account.timezone ?? "unknown"}.`);
    } catch (e) {
      lines.push(`Meta: connected (ad account ${meta.adAccountId}), but I couldn't read the account just now: ${e instanceof Error ? clip(e.message, 160) : "unknown error"}.`);
    }
  }
  lines.push(mandate
    ? `Ozzy's team lead campaign: ${mandate.status}, state ${mandate.state}${mandate.stateReason ? ` (${clip(mandate.stateReason, 160)})` : ""}, monthly limit ${money(mandate.monthlyLimitMinor, mandate.currency)}${mandate.campaignId ? `, campaign #${mandate.campaignId}` : ""}.`
    : "Ozzy's team lead campaign: none.");
  lines.push(delegations.length ? `Campaigns handed to Ozzy: ${delegations.map((d) => `#${d.metaCampaignId} (${d.status})`).join(", ")}.` : "Campaigns handed to Ozzy: none.");
  lines.push(limits
    ? `Owner-approved limits: at most ${money(limits.dailyMaxMinor, limits.currency)} a day and ${money(limits.monthlyMaxMinor, limits.currency)} a month, for the campaigns Ozzy runs only (not ones the owner runs themselves).`
    : "Owner-approved limits: none yet (anything that spends needs limits first: propose_limits).");
  lines.push(`My actions: ${actionsFlag === true ? "on" : "switched off (read-only)"}.`);
  return { text: lines.join("\n") + blockList(blocks), blocks };
}

interface GoalSplit { spend: number; count: number; value: number | null; rows: number }
function split(rows: readonly ReportRow[], goal: ReportGoal): GoalSplit {
  const own = rows.filter((r) => r.goal === goal);
  let value: number | null = 0;
  for (const r of own) value = value === null || r.purchaseValueMinor === null ? null : value + r.purchaseValueMinor;
  return {
    spend: own.reduce((s, r) => s + r.spendMinor, 0),
    count: own.reduce((s, r) => s + (goal === "leads" ? r.leads : goal === "purchases" ? r.purchases : r.results), 0),
    value, rows: own.length,
  };
}

type MetricItem = Extract<CaptainBlock, { kind: "metrics" }>["items"][number];

async function metaPerformance(env: ToolEnv, args: CaptainToolArgs<"meta_performance">): Promise<ToolOutput> {
  const { meta, adAccountId } = await connectedAccount(env);
  const fetchLevel = args.level === "ad" ? "ad" : "campaign";
  const r: MetaReport = await readMetaReport(meta.graph, {
    adAccountId, range: args.range, level: fetchLevel, compareToPrevious: args.compareToPrevious, now: env.now, signal: env.signal,
    ...(args.campaignIds?.length ? { campaignIds: args.campaignIds } : {}),
    ...(args.goal !== "all" ? { goal: args.goal } : {}),
    creatives: args.level === "ad" ? Math.min(args.limit, 12) : 0,
  });
  const cur = r.currency;
  const label = { since: r.since, until: r.until, label: r.since === r.until ? r.since : `${r.since} to ${r.until}` };
  const days = daysBetween(r.since, r.until);
  const prev = r.previous;
  const blocks: CaptainBlock[] = [];
  const lines: string[] = [];
  lines.push(`Meta ad account "${r.accountName ?? r.accountId}" (${cur}), ${label.label}${r.timezone ? ` (${r.timezone})` : ""}. Goal filter: ${args.goal}.`);
  lines.push(`Evidence: spend, impressions and clicks are measured by Meta; leads and purchases are Meta's own reported counts (Meta-reported purchases are not verified payments).`);

  const items: MetricItem[] = [];
  const withDelta = (item: MetricItem, curV: number, prevV: number | null | undefined, goodWhenUp: boolean): MetricItem => {
    const d = prev && prev.complete ? delta(curV, prevV, days) : null;
    if (!d) return item;
    return { ...item, delta: clip(d.text, 60), deltaTone: d.change === 0 ? "neutral" : (d.change > 0) === goodWhenUp ? "good" : "bad" };
  };
  const t = r.totals;
  items.push(withDelta({ label: "Spend", value: money(t.spendMinor, cur), raw: t.spendMinor, evidence: "measured", ...(r.rows.length ? {} : { hint: "Meta reported no delivery for these dates." }) }, t.spendMinor, prev?.totals.spendMinor, false));
  items.push(withDelta({ label: "Link clicks", value: count(t.clicks), raw: t.clicks, evidence: "measured" }, t.clicks, prev?.totals.clicks, true));
  lines.push(`Total spend ${money(t.spendMinor, cur)} (measured), impressions ${count(t.impressions)}, link clicks ${count(t.clicks)}.`);
  if (prev) lines.push(`Previous period ${prev.since} to ${prev.until}${prev.complete ? "" : " (incomplete)"}: spend ${money(prev.totals.spendMinor, cur)}, link clicks ${count(prev.totals.clicks)}, leads ${count(prev.totals.leads)}, purchases ${count(prev.totals.purchases)} (Meta-reported).`);

  const leads = split(r.rows, "leads");
  const buys = split(r.rows, "purchases");
  if (leads.rows && (args.goal === "all" || args.goal === "leads")) {
    items.push(withDelta({ label: "Leads (lead campaigns)", value: count(leads.count), raw: leads.count, evidence: "reported", hint: "Meta's count of lead form submissions." }, leads.count, args.goal === "leads" ? prev?.totals.leads : undefined, true));
    const cpl = leads.count > 0 ? Math.round(leads.spend / leads.count) : null;
    items.push({ label: "Cost per lead", value: cpl === null ? "Unknown" : money(cpl, cur), raw: cpl, evidence: cpl === null ? "unknown" : "reported", ...(cpl === null ? { hint: "No leads reported yet, so there is no cost per lead." } : { hint: "Spend on lead campaigns divided by Meta's lead count." }) });
    lines.push(`Lead campaigns: spend ${money(leads.spend, cur)}, ${count(leads.count)} leads (Meta-reported), cost per lead ${cpl === null ? "unknown (no leads)" : money(cpl, cur)}.`);
  }
  if (buys.rows && (args.goal === "all" || args.goal === "purchases")) {
    items.push(withDelta({ label: "Purchases (Meta)", value: count(buys.count), raw: buys.count, evidence: "reported", hint: "Meta's attribution, not verified payments." }, buys.count, args.goal === "purchases" ? prev?.totals.purchases : undefined, true));
    const cpp = buys.count > 0 ? Math.round(buys.spend / buys.count) : null;
    items.push({ label: "Cost per purchase", value: cpp === null ? "Unknown" : money(cpp, cur), raw: cpp, evidence: cpp === null ? "unknown" : "reported" });
    items.push({ label: "Purchase value (Meta)", value: buys.value === null ? "Unknown" : money(buys.value, cur), raw: buys.value, evidence: buys.value === null ? "unknown" : "reported" });
    lines.push(`Sales campaigns: spend ${money(buys.spend, cur)}, ${count(buys.count)} purchases (Meta-reported, not verified payments), cost per purchase ${cpp === null ? "unknown (no purchases)" : money(cpp, cur)}, purchase value ${buys.value === null ? "unknown" : money(buys.value, cur)}.`);
  }
  if (leads.rows && buys.rows) lines.push("These campaigns chase different goals: compare leads with leads and purchases with purchases, never one against the other.");
  for (const g of ["traffic", "awareness", "engagement", "other"] as const) {
    const s = split(r.rows, g);
    if (s.rows) lines.push(`${g} campaigns: spend ${money(s.spend, cur)}${g === "other" ? "" : `, ${count(s.count)} ${noun(g, s.count)}`}.`);
  }
  const coverage = r.complete ? undefined : { complete: false, note: clip(r.notes[0] ?? "Meta's report was incomplete, so totals are a minimum.", 200) };
  blocks.push({ kind: "metrics", id: env.nextBlockId(), title: "Your Meta results", range: rangeLabel(label), source: "meta", items: items.slice(0, 8), ...(coverage ? { coverage } : {}) });

  const shown = r.rows.slice(0, args.limit);
  const cpr = (row: ReportRow) => (row.costPerResultMinor === null ? "—" : money(row.costPerResultMinor, cur));
  const resultText = (row: ReportRow) => (row.goal === "other" ? "—" : `${count(row.results)} ${noun(row.goal, row.results)}${row.goal === "purchases" ? " (Meta)" : ""}`);
  if (args.level === "campaign" && shown.length) {
    blocks.push({
      kind: "table", id: env.nextBlockId(), title: "Campaigns", range: rangeLabel(label), source: "meta",
      columns: [
        { key: "name", label: "Campaign", align: "left" }, { key: "goal", label: "Goal", align: "left" }, { key: "spend", label: "Spend", align: "right" },
        { key: "results", label: "Results", align: "right" }, { key: "cpr", label: "Cost per result", align: "right" }, { key: "status", label: "Status", align: "left" },
      ],
      rows: shown.map((row) => ({ name: clip(`${row.name} (#${row.id})`, 120), goal: row.goal, spend: money(row.spendMinor, cur), results: resultText(row), cpr: cpr(row), status: (row.status ?? "Unknown").toLowerCase() })),
      note: "Results count each campaign's own goal. Purchases are Meta-reported, not verified payments.",
    });
  }
  if (args.level === "ad" && shown.length) {
    blocks.push({
      kind: "ads", id: env.nextBlockId(), title: "Your ads on Meta", range: rangeLabel(label), source: "meta",
      items: shown.slice(0, 12).map((row) => ({
        id: row.id, name: clip(row.name, 140), ...(row.campaignName ? { campaign: clip(row.campaignName, 140) } : {}),
        ...(row.thumbnailUrl ? { imageUrl: row.thumbnailUrl } : {}), ...(row.headline ? { headline: row.headline } : {}), ...(row.body ? { body: row.body } : {}),
        ...(row.status ? { status: clip(row.status.toLowerCase(), 40) } : {}),
        metrics: [
          { label: "Spend", value: money(row.spendMinor, cur), evidence: "measured" as const },
          ...(row.goal === "other" ? [] : [{ label: GOAL_NOUN[row.goal][1].replace(/^./, (c) => c.toUpperCase()), value: count(row.results), evidence: "reported" as const }]),
          ...(row.costPerResultMinor === null ? [] : [{ label: `Cost per ${GOAL_NOUN[row.goal][0]}`, value: money(row.costPerResultMinor, cur), evidence: "reported" as const }]),
        ],
      })),
    });
  }
  if (shown.length) {
    lines.push(`${args.level === "ad" ? "Ads" : "Campaigns"} (top ${shown.length} of ${r.rows.length} by spend):`);
    for (const row of shown) {
      lines.push(`- ${args.level === "ad" ? "Ad" : "Campaign"} "${clip(row.name, 80)}" #${row.id}${row.campaignName ? ` in "${clip(row.campaignName, 60)}"` : ""}, goal ${row.goal}${row.status ? `, ${row.status.toLowerCase()}` : ""}: spend ${money(row.spendMinor, cur)}, ${resultText(row)}, cost per result ${cpr(row)}, CTR ${row.ctr === null ? "unknown" : pct(row.ctr)}.`);
    }
  } else if (args.level !== "account") lines.push("No rows: Meta reported no delivery for these dates.");
  for (const n of r.notes) lines.push(`Note: ${n}`);
  if (!r.complete) lines.push("Coverage: INCOMPLETE. Say these totals are a minimum.");
  return { text: lines.join("\n") + blockList(blocks), blocks };
}

async function metaAdDetail(env: ToolEnv, args: CaptainToolArgs<"meta_ad_detail">): Promise<ToolOutput> {
  const { meta, adAccountId } = await connectedAccount(env);
  const d = await readAdDetail(meta.graph, args.adId, { ...(args.range ? { range: args.range } : {}), now: env.now, signal: env.signal });
  if (stripAct(d.accountId) !== stripAct(adAccountId)) throw new ToolRefusal(`Ad #${args.adId} isn't in the ad account you connected.`);
  const cur = d.currency;
  const row = d.row;
  const lines = [
    `Ad "${d.ad.name}" #${d.ad.id}${d.ad.campaignName ? ` in campaign "${d.ad.campaignName}" #${d.ad.campaignId}` : ""}, goal ${d.ad.goal}, status ${(d.ad.status ?? "unknown").toLowerCase()}. Dates ${d.since} to ${d.until}.`,
    d.ad.headline ? `Headline: ${clip(d.ad.headline, 200)}` : "Headline: none read.",
    d.ad.body ? `Text: ${clip(d.ad.body, 400)}` : "Text: none read.",
    row
      ? `Spend ${money(row.spendMinor, cur)} (measured), impressions ${count(row.impressions)}, link clicks ${count(row.clicks)}, CTR ${row.ctr === null ? "unknown" : pct(row.ctr)}, leads ${count(row.leads)}, purchases ${count(row.purchases)} (Meta-reported), cost per result ${row.costPerResultMinor === null ? "unknown" : money(row.costPerResultMinor, cur)}.`
      : "Results: unknown (Meta reported no delivery for these dates; that is not proof of zero).",
    ...d.notes.map((n) => `Note: ${n}`),
  ];
  const blocks: CaptainBlock[] = [{
    kind: "ads", id: env.nextBlockId(), title: "One ad up close", range: rangeLabel({ since: d.since, until: d.until, label: `${d.since} to ${d.until}` }), source: "meta",
    items: [{
      id: d.ad.id, name: clip(d.ad.name, 140), ...(d.ad.campaignName ? { campaign: clip(d.ad.campaignName, 140) } : {}), ...(d.ad.thumbnailUrl ? { imageUrl: d.ad.thumbnailUrl } : {}),
      ...(d.ad.headline ? { headline: d.ad.headline } : {}), ...(d.ad.body ? { body: d.ad.body } : {}), ...(d.ad.status ? { status: clip(d.ad.status.toLowerCase(), 40) } : {}),
      metrics: row ? [
        { label: "Spend", value: money(row.spendMinor, cur), evidence: "measured" as const },
        { label: "Link clicks", value: count(row.clicks), evidence: "measured" as const },
        ...(row.goal === "other" ? [] : [{ label: GOAL_NOUN[row.goal][1].replace(/^./, (c) => c.toUpperCase()), value: count(row.results), evidence: "reported" as const }]),
        ...(row.costPerResultMinor === null ? [] : [{ label: `Cost per ${GOAL_NOUN[row.goal][0]}`, value: money(row.costPerResultMinor, cur), evidence: "reported" as const }]),
      ] : [{ label: "Results", value: "Unknown", evidence: "unknown" as const }],
    }],
    ...(d.complete ? {} : { note: clip(d.notes[0] ?? "Meta's numbers for this ad were incomplete.", 240) }),
  }];
  return { text: lines.join("\n") + blockList(blocks), blocks };
}

/** Date bounds for a range in the owner's time zone (Autopilot setting; UTC when unknown). */
async function window(env: ToolEnv, range: CaptainToolArgs<"leads">["range"]) {
  const tz = await env.store.autopilotTimezone(env.ws.id).catch(() => null);
  const r = resolveRange(range, tz, env.now);
  return { ...r, from: new Date(`${r.since}T00:00:00Z`), to: new Date(Date.parse(`${r.until}T00:00:00Z`) + DAY_MS - 1) };
}

/** Captain's own lead statuses beyond the inbox's four ride on the same event as `detail` (the inbox reads `status`). */
type LeadMark = { status: LeadStatus; detail: "won" | "unqualified" | null };
function leadMarks(events: Array<{ createdAt: Date; props: unknown }>): Map<string, LeadMark> {
  const out = new Map<string, LeadMark>();
  for (const e of [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const p = e.props as { leadId?: unknown; status?: unknown; detail?: unknown } | null;
    if (typeof p?.leadId !== "string" || !isLeadStatus(p.status)) continue;
    out.set(p.leadId, { status: p.status, detail: p.detail === "won" || p.detail === "unqualified" ? p.detail : null });
  }
  return out;
}
const markOf = (m: LeadMark | undefined): string => m?.detail ?? m?.status ?? "new";

async function leadsTool(env: ToolEnv, args: CaptainToolArgs<"leads">): Promise<ToolOutput> {
  const w = await window(env, args.range);
  const [rows, events] = await Promise.all([env.store.leads(env.ws.id, { from: w.from, to: w.to, take: 500 }), env.store.leadStatusEvents(env.ws.id, w.from)]);
  const marks = leadMarks(events);
  const all = rows.map((l) => ({ ...l, mark: markOf(marks.get(l.id)) }));
  const byStatus = new Map<string, number>();
  for (const l of all) byStatus.set(l.mark, (byStatus.get(l.mark) ?? 0) + 1);
  const picked = all.filter((l) => args.status === "all" || l.mark === args.status).slice(0, args.limit);
  const lines = [
    `Inquiries from Meta lead forms, ${w.label} (${w.since} to ${w.until}): ${count(all.length)} received (measured).`,
    `By status (owner-reported): ${[...byStatus.entries()].map(([k, v]) => `${k} ${v}`).join(", ") || "none"}.`,
    ...picked.map((l) => `- inquiry ${l.id}: received ${l.receivedAt.toISOString().slice(0, 10)}, ${l.metaAdId ? `from Meta ad #${l.metaAdId}` : "ad unknown"}, status ${l.mark}.`),
    "Contact details stay in the inquiry list; refer to inquiries by date and ad, never by name.",
  ];
  const blocks: CaptainBlock[] = [];
  if (picked.length) {
    blocks.push({
      kind: "table", id: env.nextBlockId(), title: "Inquiries", range: rangeLabel(w), source: "komendly",
      columns: [{ key: "received", label: "Received", align: "left" }, { key: "name", label: "Name", align: "left" }, { key: "ad", label: "From ad", align: "left" }, { key: "status", label: "Status", align: "left" }],
      rows: picked.map((l) => ({ received: l.receivedAt.toISOString().slice(0, 10), name: clip(l.name ?? "No name", 120), ad: l.metaAdId ? `#${l.metaAdId}` : "Unknown", status: l.mark.replace(/_/g, " ") })),
    });
  }
  return { text: lines.join("\n") + blockList(blocks), blocks };
}

async function outcomesTool(env: ToolEnv, args: CaptainToolArgs<"outcomes">): Promise<ToolOutput> {
  const w = await window(env, args.range);
  const ev = await env.store.leadEvidence(env.ws.id, w.from, w.to);
  const byAd = placementOutcomes(ev.leads, ev.events, ev.opportunities);
  const sum = combineOutcomes([...byAd.values()]);
  const items: MetricItem[] = [
    { label: "Inquiries", value: count(sum.received), raw: sum.received, evidence: "measured" },
    { label: "Qualified", value: count(sum.qualified), raw: sum.qualified, evidence: "owner_reported" },
    { label: "Booked", value: count(sum.booked), raw: sum.booked, evidence: "owner_reported" },
    { label: "Won (you told us)", value: count(sum.ownerWins), raw: sum.ownerWins, evidence: "owner_reported" },
    { label: "Paid (linked payment)", value: count(sum.paid), raw: sum.paid, evidence: "linked_payment", hint: "A payment linked to the inquiry, after refunds." },
    { label: "Not interested", value: count(sum.declined), raw: sum.declined, evidence: "owner_reported" },
  ];
  const blocks: CaptainBlock[] = [{ kind: "metrics", id: env.nextBlockId(), title: "From inquiry to paying customer", range: rangeLabel(w), source: "komendly", items }];
  const ads = [...byAd.entries()].sort((a, b) => b[1].received - a[1].received).slice(0, 10);
  if (ads.length) {
    blocks.push({
      kind: "table", id: env.nextBlockId(), title: "By ad", range: rangeLabel(w), source: "komendly",
      columns: [{ key: "ad", label: "Meta ad", align: "left" }, { key: "received", label: "Inquiries", align: "right" }, { key: "booked", label: "Booked", align: "right" }, { key: "paid", label: "Paid", align: "right" }],
      rows: ads.map(([id, o]) => ({ ad: `#${id}`, received: count(o.received), booked: count(o.booked), paid: count(o.paid) })),
    });
  }
  const lines = [
    `Outcomes for inquiries received ${w.since} to ${w.until}: ${count(sum.received)} inquiries (measured), ${count(sum.qualified)} qualified, ${count(sum.booked)} booked, ${count(sum.ownerWins)} won as the owner reported, ${count(sum.paid)} paid with a linked payment (after refunds), ${count(sum.declined)} not interested.`,
    "Booked/won/not interested are what the owner marked; paid means a payment is linked to that exact inquiry. Unmarked inquiries are unknown, not lost.",
    ...ads.map(([id, o]) => `- Meta ad #${id}: ${o.received} inquiries, ${o.booked} booked, ${o.ownerWins} won, ${o.paid} paid.`),
  ];
  return { text: lines.join("\n") + blockList(blocks), blocks };
}

function objectiveBlock(env: ToolEnv, o: CaptainObjective, currency: string | null): CaptainBlock {
  return {
    kind: "objective", id: env.nextBlockId(), title: clip(o.title, 140),
    ...(o.target ? { target: clip(`${count(o.target)} ${o.outcome}`, 80) } : {}),
    ...(o.byDate ? { byDate: o.byDate } : {}),
    ...(o.monthlyBudgetMinor ? { budget: clip(`${money(o.monthlyBudgetMinor, currency ?? "USD")} a month`, 60) } : {}),
    progress: [],
  };
}
function objectiveLine(o: CaptainObjective, currency: string | null): string {
  return `Objective (${o.status}): ${o.title}; outcome ${o.outcome}${o.target ? `, target ${o.target}` : ""}${o.byDate ? ` by ${o.byDate}` : ""}${o.monthlyBudgetMinor ? `, budget ${money(o.monthlyBudgetMinor, currency ?? "USD")} a month` : ""}${o.service ? `, service ${o.service}` : ""}${o.area ? `, area ${o.area}` : ""}.`;
}

async function businessMemory(env: ToolEnv): Promise<ToolOutput> {
  const [brand, brief, memory, objective, limits] = await Promise.all([
    env.store.brand(env.ws.id), env.store.growthBrief(env.ws.id), loadMemory(env), loadObjective(env), loadOwnerLimits(env),
  ]);
  const lines: string[] = [];
  lines.push(brand ? `The owner's own business (${brand.source === "owner_memory" ? "the website the owner told you" : brand.source === "growth_brief" ? "their confirmed growth brief" : brand.source === "own_runs" ? "the site most of their own ad packs are for" : "newest brand read; not confirmed"}; other sites in this workspace are prospects/gifts, not the owner's business): ${[brand.name && `name ${brand.name}`, brand.domain && `domain ${brand.domain}`, brand.url && `site ${brand.url}`, brand.mainOffer && `main offer: ${clip(brand.mainOffer, 200)}`, brand.audience && `audience: ${clip(brand.audience, 200)}`, brand.voice && `voice: ${clip(brand.voice, 120)}`].filter(Boolean).join("; ")}.` : "Brand: not read yet.");
  if (brand?.facts?.length) lines.push(`What their website says${brand.readAt ? ` (read ${brand.readAt.toISOString().slice(0, 10)})` : ""}: ${brand.facts.map((f) => clip(f, 160)).join("; ")}.`);
  if (brief && brief.brief && typeof brief.brief === "object" && Object.keys(brief.brief).length) lines.push(`Growth brief (${brief.confirmed ? "confirmed by the owner" : "not confirmed"}): ${clip(JSON.stringify(brief.brief), 900)}`);
  lines.push(memory.length ? `What the owner told me (owner facts outrank the website):\n${memory.slice(0, 40).map((m) => `- ${m.key} [${m.kind}, ${m.source}]: ${m.value}`).join("\n")}` : "Memory: nothing saved yet.");
  lines.push(objective ? objectiveLine(objective, limits?.currency ?? null) : "Objective: none set.");
  const blocks: CaptainBlock[] = objective ? [objectiveBlock(env, objective, limits?.currency ?? null)] : [];
  return { text: lines.join("\n") + blockList(blocks), blocks };
}

async function myCreative(env: ToolEnv, args: CaptainToolArgs<"my_creative">): Promise<ToolOutput> {
  const rows = await env.store.creative(env.ws.id, { since: new Date(env.now.getTime() - args.sinceDays * DAY_MS), take: args.limit, ownOnly: !args.allBusinesses });
  const whose = args.allBusinesses ? "every business in this workspace (incl. demo packs for others)" : "the owner's own business only";
  if (!rows.length) return { text: `No ads for ${whose} in the last ${args.sinceDays} days.`, blocks: [] };
  const blocks: CaptainBlock[] = [{
    kind: "ads", id: env.nextBlockId(), title: "Ads I made you", source: "komendly",
    items: rows.slice(0, 12).map((a) => adItem(a, a.status === "ready" ? undefined : "draft")),
  }];
  const lines = [`Komendly ads for ${whose}, last ${args.sinceDays} days (newest first; ids usable in propose_launch adIds, make_ads/propose_ads_pack fromAdId, edit_ad):`,
    ...rows.map((a) => `- ad ${a.id} (${a.kind}, ${a.status}, ${a.createdAt.toISOString().slice(0, 10)}, run ${a.runId}): "${clip(a.headline, 120)}"${a.body ? ` / ${clip(a.body, 160)}` : ""}`)];
  return { text: lines.join("\n") + blockList(blocks), blocks };
}

async function activity(env: ToolEnv, args: CaptainToolArgs<"activity">): Promise<ToolOutput> {
  const since = new Date(env.now.getTime() - args.sinceDays * DAY_MS);
  const [actions, events] = await Promise.all([
    env.store.marketingActions(env.ws.id, since),
    env.store.events(env.ws.id, [CAPTAIN_PROPOSAL_EVENT, CAPTAIN_DECISION_EVENT], { since, take: NEWEST_TAKE }),
  ]);
  const items: Array<{ at: Date; who: string; what: string; outcome: string }> = actions.map((a) => ({ at: a.createdAt, who: a.role, what: a.summary, outcome: a.outcome }));
  for (const e of events) {
    if (e.name === CAPTAIN_PROPOSAL_EVENT) {
      const p = captainProposalSchema.safeParse(e.props);
      if (p.success) items.push({ at: e.createdAt, who: "ozzy", what: `Proposed: ${p.data.title}`, outcome: "proposed" });
    } else {
      const d = captainDecisionSchema.safeParse(e.props);
      if (d.success) items.push({ at: e.createdAt, who: "owner", what: d.data.note ?? `Proposal ${d.data.proposalId}`, outcome: d.data.status });
    }
  }
  items.sort((a, b) => b.at.getTime() - a.at.getTime());
  const shown = items.slice(0, 30);
  const blocks: CaptainBlock[] = shown.length ? [{
    kind: "table", id: env.nextBlockId(), title: "What happened", source: "komendly",
    columns: [{ key: "when", label: "When", align: "left" }, { key: "who", label: "Who", align: "left" }, { key: "what", label: "What", align: "left" }, { key: "outcome", label: "Outcome", align: "left" }],
    rows: shown.map((i) => ({ when: i.at.toISOString().slice(0, 10), who: i.who, what: clip(i.what, 120), outcome: i.outcome })),
  }] : [];
  const text = shown.length ? [`Activity in the last ${args.sinceDays} days (newest first):`, ...shown.map((i) => `- ${i.at.toISOString().slice(0, 16).replace("T", " ")} ${i.who}: ${clip(i.what, 200)} (${i.outcome})`)].join("\n") : `Nothing happened in the last ${args.sinceDays} days.`;
  return { text: text + blockList(blocks), blocks };
}

// ---------------------------------------------------------------------------------------------------------------
// Internal writes
// ---------------------------------------------------------------------------------------------------------------

async function remember(env: ToolEnv, args: CaptainToolArgs<"remember">): Promise<ToolOutput> {
  const fact = captainMemoryFactSchema.parse({ ...args, source: "owner", sessionId: env.session.id, deleted: false, at: env.now.toISOString() });
  await env.store.addEvent({ workspaceId: env.ws.id, userId: env.userId, name: CAPTAIN_MEMORY_EVENT, props: fact });
  return { text: `Saved "${args.key}" (${args.kind}): ${args.value}`, blocks: [] };
}

async function forget(env: ToolEnv, args: CaptainToolArgs<"forget">): Promise<ToolOutput> {
  const existing = (await loadMemory(env)).find((m) => m.key === args.key);
  if (!existing) throw new ToolRefusal(`Nothing is saved under "${args.key}".`);
  const fact = captainMemoryFactSchema.parse({ key: args.key, value: "", kind: existing.kind, source: "owner", sessionId: env.session.id, deleted: true, at: env.now.toISOString() });
  await env.store.addEvent({ workspaceId: env.ws.id, userId: env.userId, name: CAPTAIN_MEMORY_EVENT, props: fact });
  return { text: `Forgot "${args.key}".`, blocks: [] };
}

async function setObjective(env: ToolEnv, args: CaptainToolArgs<"set_objective">): Promise<ToolOutput> {
  const o = captainObjectiveSchema.parse({ ...args, status: "active", setAt: env.now.toISOString(), setByUserId: env.userId, sessionId: env.session.id });
  await env.store.addEvent({ workspaceId: env.ws.id, userId: env.userId, name: CAPTAIN_OBJECTIVE_EVENT, props: o });
  const limits = await loadOwnerLimits(env);
  const blocks = [objectiveBlock(env, o, limits?.currency ?? null)];
  return { text: `Saved. ${objectiveLine(o, limits?.currency ?? null)}` + blockList(blocks), blocks };
}

/** mark_lead statuses -> the inquiry list's four (LEAD_STATUS_EVENT props {leadId, status}); won/unqualified ride as `detail`. */
const LEAD_MAP: Record<CaptainToolArgs<"mark_lead">["status"], { status: LeadStatus; detail?: "won" | "unqualified" }> = {
  new: { status: "new" }, called: { status: "called" }, booked: { status: "booked" }, not_interested: { status: "not_interested" },
  won: { status: "booked", detail: "won" }, unqualified: { status: "not_interested", detail: "unqualified" },
};

async function markLead(env: ToolEnv, args: CaptainToolArgs<"mark_lead">): Promise<ToolOutput> {
  const lead = await env.store.lead(env.ws.id, args.leadId);
  if (!lead) throw new ToolRefusal(`I couldn't find inquiry ${args.leadId}. Use an id from the leads tool.`);
  const m = LEAD_MAP[args.status];
  await env.store.addEvent({ workspaceId: env.ws.id, userId: env.userId, name: LEAD_STATUS_EVENT, props: { leadId: lead.id, status: m.status, ...(m.detail ? { detail: m.detail } : {}), ...(args.note ? { note: args.note } : {}), source: "captain" } });
  return { text: `Inquiry ${lead.id} marked ${args.status.replace(/_/g, " ")}${m.detail ? ` (the inquiry list shows it as ${m.status.replace(/_/g, " ")})` : ""}.`, blocks: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// Delegated work
// ---------------------------------------------------------------------------------------------------------------

async function followupOf(env: ToolEnv, kind: CaptainFollowup["kind"]): Promise<CaptainFollowup | null> {
  const rows = await env.store.events(env.ws.id, [CAPTAIN_FOLLOWUP_EVENT], { since: new Date(env.now.getTime() - 2 * DAY_MS), take: NEWEST_TAKE });
  for (const r of rows) {
    const p = captainFollowupSchema.safeParse(r.props);
    if (p.success && p.data.kind === kind && (r.props as { byMessageId?: unknown }).byMessageId === env.assistantMessageId) return p.data;
  }
  return null;
}
export async function recordFollowup(env: ToolEnv, kind: CaptainFollowup["kind"], ref: string): Promise<void> {
  const f: CaptainFollowup = { kind, sessionId: env.session.id, ref, postedMessageId: null, at: env.now.toISOString() };
  await env.store.addEvent({ workspaceId: env.ws.id, userId: env.userId, name: CAPTAIN_FOLLOWUP_EVENT, props: { ...captainFollowupSchema.parse(f), byMessageId: env.assistantMessageId } });
}

async function makeVideo(env: ToolEnv, args: CaptainToolArgs<"make_video">): Promise<ToolOutput> {
  await requireActions(env);
  const { store, ws, session } = env;
  const work = (): CaptainBlock => ({ kind: "work", id: env.nextBlockId(), target: "video", label: "Your new video", status: "queued", ref: session.id, href: `/studio/${session.id}` });
  // A restarted turn: the studio already has this video; never queue (or charge) a second one.
  const prior = await store.existingVideo(session.id, env.assistantMessageId);
  if (prior) {
    const blocks = [work()];
    return { text: "The video studio already has this video (started earlier in this reply). It appears in this chat when it's done." + blockList(blocks), blocks };
  }
  const g = await store.studioGate(session.id);
  const gate = g.autopilot ? ({ ok: true } as const) : canStartStudioTurn({
    priorRenders: g.priorRenders, sessionFree: g.sessionFree, freeVideosLeft: ws.studioFreeVideos, balance: ws.creditBalance,
    isPaidWorkspace: isPaidWorkspace(ws), unlimited: isUnlimitedPlan(ws, env.now),
  });
  if (!gate.ok) {
    const blocks: CaptainBlock[] = [{ kind: "notice", id: env.nextBlockId(), tone: "blocked", text: `This video needs ${gate.neededCredits} credits and you have ${ws.creditBalance}. Nothing was started or charged.`, action: { label: "Get credits", href: "/ads/billing" } }];
    return { text: `NOT started: the video needs ${gate.neededCredits} credits (${gate.code}); the balance is ${ws.creditBalance}. Nothing was charged.` + blockList(blocks), blocks };
  }
  const v = await store.enqueueVideo({ workspaceId: ws.id, sessionId: session.id, brief: args.brief, byMessageId: env.assistantMessageId, paid: isPaidWorkspace(ws) });
  await recordFollowup(env, "video_ready", v.assistantMessageId);
  const blocks = [work()];
  return { text: "Handed to the video studio. It shows up in this chat when it's done; credits are only taken for a finished video." + blockList(blocks), blocks };
}

async function makeAds(env: ToolEnv, args: CaptainToolArgs<"make_ads">): Promise<ToolOutput> {
  await requireActions(env);
  const { store, ws } = env;
  if (!isAdDepartment(ws)) {
    return { text: "NOT started: no weekly pack is included in this plan. Use propose_ads_pack now (a credit-paid pack the owner approves on a card showing the exact credits). Nothing was charged.", blocks: [] };
  }
  const work = (runId: string): CaptainBlock => ({ kind: "work", id: env.nextBlockId(), target: "ads", label: "Fresh ads for you", status: "working", ref: runId, href: `/ads/runs/${runId}` });
  const prior = await followupOf(env, "ads_ready");
  if (prior?.ref) {
    const blocks = [work(prior.ref)];
    return { text: "This week's pack is already being made (started earlier in this reply)." + blockList(blocks), blocks };
  }
  const steer = [args.brief, args.fromMetaAdId ? `Build on what worked in Meta ad #${args.fromMetaAdId}.` : "", args.fromAdId ? `Revise Komendly ad ${args.fromAdId}.` : ""].filter(Boolean).join(" ");
  const tz = await store.autopilotTimezone(ws.id).catch(() => null);
  const r = await store.startAdsDrop({ workspaceId: ws.id, ownerId: ws.ownerId, week: isoWeekKey(env.now, tz), now: env.now, focus: clip(steer, 600) });
  if (!r.created) {
    return { text: `NOT started (${r.reason === "already_this_week" ? "this week's included pack is already used" : r.reason}). Nothing was charged. Don't stop here: call propose_ads_pack with the same brief so the owner gets a one-tap card with the exact credits.`, blocks: [] };
  }
  await recordFollowup(env, "ads_ready", r.runId);
  const blocks = [work(r.runId)];
  return { text: `Started this week's included ad pack (run ${r.runId}), steered by the brief. The pack size is fixed by the plan${args.count ? `, so it may not be exactly ${args.count} ads` : ""}. I'll post here when it's ready.` + blockList(blocks), blocks };
}

// ---------------------------------------------------------------------------------------------------------------
// Proposals (the owner approves on the web; nothing changes until then)
// ---------------------------------------------------------------------------------------------------------------

const META_CAVEAT = "Meta can still deliver differently from plan (it may spend up to 75% over a daily budget on some days); this is a safeguard, not a guarantee from Meta.";

interface ProposalCtx { adAccountId: string; account: ReportAccount; currency: string; limits: OwnerLimits | null }

async function proposalBase(env: ToolEnv, needLimits: boolean): Promise<ProposalCtx> {
  await requireActions(env);
  if (!canSelfManage(env.ws)) throw new ToolRefusal("Managing campaigns with Ozzy needs an active Ozzy Ad Department, Agency or Growth Autopilot plan, so I can't prepare this.");
  const { adAccountId, account } = await connectedAccount(env);
  const limits = await loadOwnerLimits(env);
  if (needLimits) {
    if (!limits) throw new ToolRefusal("No spending limits are approved yet. Propose limits first (propose_limits); nothing that spends can be proposed before that.");
    if (limits.currency !== account.currency) throw new ToolRefusal(`The approved limits are in ${limits.currency} but the ad account bills in ${account.currency}. Propose new limits in ${account.currency} first.`);
  }
  return { adAccountId, account, currency: account.currency, limits };
}

function withinDailyMax(c: ProposalCtx, dailyMaxMinor: number): void {
  if (c.limits && dailyMaxMinor > c.limits.dailyMaxMinor) throw new ToolRefusal(`${money(dailyMaxMinor, c.currency)} a day is above the owner's approved daily maximum of ${money(c.limits.dailyMaxMinor, c.currency)}.`);
}
function plan(dailyMaxMinor: number, days: number) {
  const p = hardDailyPlan(dailyMaxMinor, days);
  if (!p.ok) throw new ToolRefusal(p.reason ?? "That budget doesn't work.");
  return p;
}

async function liveCampaign(env: ToolEnv, c: ProposalCtx, id: string): Promise<AccountCampaign> {
  const { meta } = await connectedAccount(env);
  const list = await memo(env, `campaigns:${c.adAccountId}`, () => readCampaigns(meta.graph, c.adAccountId, { currency: c.currency, signal: env.signal }));
  const camp = list.campaigns.find((x) => x.id === id);
  if (!camp) throw new ToolRefusal(`Campaign #${id} isn't a live campaign in the connected ad account${list.complete ? "" : " (I couldn't read every campaign)"}.`);
  return camp;
}

const accountName = (c: ProposalCtx) => `"${c.account.name ?? c.account.id}" (${c.account.id})`;

/** Order-insensitive JSON equality (Postgres jsonb reorders object keys by length then ASCII). Treats undefined object properties as omitted. */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!jsonEqual(a[i], b[i])) return false;
    return true;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const aKeys = Object.keys(ao).filter((k) => ao[k] !== undefined);
  const bKeys = Object.keys(bo).filter((k) => bo[k] !== undefined);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) if (!Object.prototype.hasOwnProperty.call(bo, k) || bo[k] === undefined || !jsonEqual(ao[k], bo[k])) return false;
  return true;
}

export async function writeProposal(env: ToolEnv, c: { currency: string; adAccountId: string | null }, o: { action: CaptainProposal["action"]; title: string; summary: string; consentText: string; args: Record<string, unknown>; checks: Record<string, unknown>; details: Array<{ label: string; value: string }> }): Promise<ToolOutput> {
  if (o.consentText.length > 1600) throw new ToolRefusal("The approval text came out too long (the account or campaign name is very long). Ask the owner to make this change on the team page.");
  const expiresAt = new Date(env.now.getTime() + CAPTAIN_PROPOSAL_TTL_HOURS * 3_600_000).toISOString();
  const props = captainProposalSchema.parse({
    v: 1, action: o.action, sessionId: env.session.id, messageId: env.assistantMessageId, createdByUserId: env.userId, createdAt: env.now.toISOString(), expiresAt,
    title: clip(o.title, 120), summary: clip(o.summary, 600), consentText: o.consentText, args: o.args,
    // The owner-facing detail rows (names, not just ids) travel with the proposal so the web card shows the same lines.
    checks: { ...o.checks, details: o.details.slice(0, 10).map((d) => ({ label: clip(d.label, 60), value: clip(d.value, 160) })) },
    currency: c.currency, adAccountId: c.adAccountId,
  });
  // A restarted turn proposes the same thing again: reuse the first proposal instead of showing two cards.
  let same: { id: string; expiresAt: string } | undefined;
  for (const r of await env.store.events(env.ws.id, [CAPTAIN_PROPOSAL_EVENT], { since: new Date(env.now.getTime() - DAY_MS), take: NEWEST_TAKE })) {
    const p = captainProposalSchema.safeParse(r.props);
    if (p.success && p.data.messageId === env.assistantMessageId && p.data.action === props.action && jsonEqual(p.data.args, props.args)) {
      same = { id: r.id, expiresAt: p.data.expiresAt };
      break;
    }
  }
  const proposalId = same?.id ?? (await env.store.addEvent({ workspaceId: env.ws.id, userId: env.userId, name: CAPTAIN_PROPOSAL_EVENT, props: props as unknown as Record<string, unknown> }));
  const shownExpiry = same?.expiresAt ?? expiresAt;
  const blocks: CaptainBlock[] = [{
    kind: "proposal", id: env.nextBlockId(), proposalId, action: o.action, title: props.title, summary: props.summary,
    details: o.details.slice(0, 10).map((d) => ({ label: clip(d.label, 40), value: clip(d.value, 160) })), consentText: props.consentText, expiresAt: shownExpiry, status: "pending",
  }];
  return {
    text: `Proposal ready for the owner's OK (nothing has changed; it expires in ${CAPTAIN_PROPOSAL_TTL_HOURS} hours). Attach its block so the owner can approve it.\nTitle: ${props.title}\nWhat the owner agrees to: ${props.consentText}` + blockList(blocks),
    blocks,
  };
}

async function proposeLimits(env: ToolEnv, args: CaptainToolArgs<"propose_limits">): Promise<ToolOutput> {
  const c = await proposalBase(env, false);
  if (args.dailyMaxMinor > args.monthlyMaxMinor) throw new ToolRefusal("The daily maximum can't be above the monthly maximum.");
  const p = plan(args.dailyMaxMinor, 1);
  const mandate = await env.store.mandate(env.ws.id);
  if (mandate && mandate.currency !== c.currency) throw new ToolRefusal(`Ozzy's team campaign is billed in ${mandate.currency}, not ${c.currency}.`);
  const daily = money(args.dailyMaxMinor, c.currency), monthly = money(args.monthlyMaxMinor, c.currency), budget = money(p.dailyBudgetMinor, c.currency);
  const consentText = [
    `I set Ozzy's spending limits for my Meta ad account ${accountName(c)}: at most ${daily} a day and ${monthly} a month across everything Ozzy runs.`,
    `Daily budgets Ozzy sets stay at or under the daily maximum divided by 1.75, rounded down (${budget} at this maximum), and every launch or budget change still needs my OK.`,
    META_CAVEAT,
  ].join(" ");
  return writeProposal(env, c, {
    action: "limits", title: `Spending limits: ${daily} a day, ${monthly} a month`, summary: args.why, consentText, args: { ...args },
    checks: { currency: c.currency, adAccountId: c.adAccountId, dailyBudgetMinor: p.dailyBudgetMinor, worstCaseDayMinor: p.worstCaseDayMinor },
    details: [{ label: "Hard daily maximum", value: daily }, { label: "Monthly maximum", value: monthly }, { label: "Daily budget at that maximum", value: budget }, { label: "Ad account", value: c.account.name ?? c.account.id }],
  });
}

async function proposeLaunch(env: ToolEnv, args: CaptainToolArgs<"propose_launch">): Promise<ToolOutput> {
  const c = await proposalBase(env, true);
  if (args.goal === "purchases") {
    if (!(await salesLaunchesOn(env))) throw new ToolRefusal("I can't launch purchase campaigns for this account yet, only lead campaigns.");
    return proposeSalesLaunch(env, c, args);
  }
  withinDailyMax(c, args.dailyMaxMinor);
  const p = plan(args.dailyMaxMinor, args.days);
  const ids = [...new Set(args.adIds)];
  const ready = await env.store.readyAdIds(env.ws.id, ids);
  const missing = ids.filter((id) => !ready.includes(id));
  if (missing.length) throw new ToolRefusal(`These aren't ready ads in this workspace: ${missing.join(", ")}. Use ids from my_creative.`);
  const zips = [...new Set((args.area ?? "").match(/\b\d{5}\b/g) ?? [])];
  if (!zips.length) throw new ToolRefusal("A lead campaign needs the ZIP codes the owner serves (put them in area). Ask the owner for them.");
  const mandate = await env.store.mandate(env.ws.id);
  if (mandate?.status === "active") throw new ToolRefusal("Ozzy's team already runs the lead campaign. Propose a change to it instead.");
  if (mandate && stripAct(mandate.adAccountId) !== stripAct(c.adAccountId)) throw new ToolRefusal("The team's earlier campaign was in a different ad account than the one connected now.");
  const monthlyLimitMinor = Math.min(c.limits!.monthlyMaxMinor, p.campaignSpendCapMinor, MAX_MONTHLY_LIMIT_MINOR);
  if (monthlyLimitMinor < MIN_MONTHLY_LIMIT_MINOR) throw new ToolRefusal(`A lead campaign needs at least ${money(MIN_MONTHLY_LIMIT_MINOR, c.currency)} to spend so Meta can learn; this plan allows ${money(monthlyLimitMinor, c.currency)}. Raise the days or the daily maximum.`);
  const brand = await env.store.brand(env.ws.id);
  const businessName = brand?.name?.trim() || env.ws.name;
  const max = money(args.dailyMaxMinor, c.currency), budget = money(p.dailyBudgetMinor, c.currency), cap = money(p.campaignSpendCapMinor, c.currency);
  const consentText = [
    `I approve a new lead campaign "${args.title}" in my Meta ad account ${accountName(c)} for ${args.days} day${args.days === 1 ? "" : "s"}:`,
    `a hard daily maximum of ${max}, a daily budget of ${budget} (${max} divided by 1.75, rounded down), and a campaign spending limit of ${cap} (${max} x ${args.days} days).`,
    `Ozzy's team pauses it when a day's measured spend reaches ${max}. ${META_CAVEAT}`,
    authorizationText({ monthlyLimitMinor, currency: c.currency, adAccountName: c.account.name ?? c.account.id, businessName }),
  ].join(" ");
  return writeProposal(env, c, {
    action: "launch", title: args.title, summary: `${args.why} Stop rule: ${args.stopRule}`, consentText, args: { ...args, adIds: ids },
    checks: { currency: c.currency, adAccountId: c.adAccountId, dailyBudgetMinor: p.dailyBudgetMinor, campaignSpendCapMinor: p.campaignSpendCapMinor, monthlyLimitMinor, zips: zips.length, limits: c.limits },
    details: [
      { label: "Goal", value: "leads" }, { label: "Hard daily maximum", value: max }, { label: "Daily budget set on Meta", value: budget },
      { label: "Campaign spending limit", value: cap }, { label: "Days", value: String(args.days) }, { label: "Monthly limit", value: money(monthlyLimitMinor, c.currency) },
      { label: "Area", value: args.area ?? "" }, { label: "Ads", value: String(ids.length) }, { label: "Stop rule", value: args.stopRule }, { label: "Ad account", value: c.account.name ?? c.account.id },
    ].filter((d) => d.value),
  });
}

/** Sales launches (flag sys_ozzy_captain_sales, global or this workspace). Missing = off. */
export async function salesLaunchesOn(env: Pick<ToolEnv, "store" | "ws">): Promise<boolean> {
  return (await Promise.all(captainSalesFlagKeys(env.ws.id).map((k) => env.store.flag(k)))).some((v) => v === true);
}

/** A sales (purchases) campaign in the owner's own ad account, optimized for their pixel's Purchase event. The web approval re-checks all of it. */
async function proposeSalesLaunch(env: ToolEnv, c: ProposalCtx, args: CaptainToolArgs<"propose_launch">): Promise<ToolOutput> {
  withinDailyMax(c, args.dailyMaxMinor);
  const ids = [...new Set(args.adIds)];
  const ready = await env.store.readyAdIds(env.ws.id, ids);
  const missing = ids.filter((id) => !ready.includes(id));
  if (missing.length) throw new ToolRefusal(`These aren't ready ads in this workspace: ${missing.join(", ")}. Use ids from my_creative.`);
  const mandate = await env.store.mandate(env.ws.id);
  const active = mandate?.status === "active" ? mandate : null;
  if (active && (stripAct(active.adAccountId) !== stripAct(c.adAccountId) || active.currency !== c.currency)) throw new ToolRefusal("Ozzy's team runs ads in a different ad account or currency than the one connected now.");
  if (!active && mandate?.campaignId) throw new ToolRefusal("The owner's earlier campaign with Ozzy's team is paused. They turn it back on on the team page first.");
  const { meta } = await connectedAccount(env);
  let pixels;
  try { pixels = await listPixels(meta.graph, c.adAccountId, env.signal); }
  catch (e) { throw new ToolRefusal(`I couldn't read the ad account's pixels just now (${e instanceof Error ? clip(e.message, 120) : "unknown error"}).`); }
  const pick = pickSalesPixel(pixels, args.pixelId);
  if (!pick.ok) throw new ToolRefusal(pick.reason);
  const p = salesLaunchPlan({ dailyMaxMinor: args.dailyMaxMinor, days: args.days, ownerMonthlyMaxMinor: c.limits!.monthlyMaxMinor, sharedMonthlyLimitMinor: active?.monthlyLimitMinor ?? null, currency: c.currency });
  if (!p.ok) throw new ToolRefusal(p.reason ?? "That budget doesn't work.");
  const brand = await env.store.brand(env.ws.id);
  const businessName = brand?.name?.trim() || env.ws.name;
  const countries = args.countries ?? ["US"];
  const max = money(args.dailyMaxMinor, c.currency), budget = money(p.dailyBudgetMinor, c.currency), cap = money(p.campaignSpendCapMinor, c.currency);
  const consentText = [
    `I approve a new sales campaign "${args.title}" in my Meta ad account ${accountName(c)} for ${args.days} day${args.days === 1 ? "" : "s"}, shown in ${countries.join(", ")} and optimized for purchases on my website as reported by my Meta pixel "${clip(pick.pixel.name, 60)}" (${pick.pixel.id}):`,
    `a hard daily maximum of ${max}, a total daily budget of ${budget}, and a campaign spending limit of ${cap} (${max} x ${args.days} days).`,
    `Ozzy's team looks after it, pauses it when a day's measured spend reaches ${max}, and pauses it when I ask. Sales are not guaranteed. ${META_CAVEAT}`,
    authorizationText({ monthlyLimitMinor: p.monthlyLimitMinor, currency: c.currency, adAccountName: c.account.name ?? c.account.id, businessName }),
  ].join(" ");
  return writeProposal(env, c, {
    action: "launch", title: args.title, summary: `${args.why} Stop rule: ${args.stopRule}`, consentText, args: { ...args, adIds: ids, pixelId: pick.pixel.id, countries },
    checks: { currency: c.currency, adAccountId: c.adAccountId, dailyBudgetMinor: p.dailyBudgetMinor, campaignSpendCapMinor: p.campaignSpendCapMinor, monthlyLimitMinor: p.monthlyLimitMinor, pixelId: pick.pixel.id, limits: c.limits },
    details: [
      { label: "Goal", value: "sales (purchases on your website)" }, { label: "Hard daily maximum", value: max }, { label: "Daily budget set on Meta", value: budget },
      { label: "Campaign spending limit", value: cap }, { label: "Days", value: String(args.days) }, { label: "Monthly limit", value: money(p.monthlyLimitMinor, c.currency) },
      { label: "Pixel", value: `${pick.pixel.name} (${pick.pixel.id})` }, { label: "Countries", value: countries.join(", ") }, { label: "Ads", value: String(ids.length) },
      { label: "Stop rule", value: args.stopRule },
    ],
  });
}

async function proposeChange(env: ToolEnv, args: CaptainToolArgs<"propose_change">): Promise<ToolOutput> {
  if (args.change === "resume") {
    await requireActions(env);
    throw new ToolRefusal("Use propose_turn_on to restart it: name the campaign and exactly which ads run (read them with meta_live level ad). That card sets the budget inside the owner's daily maximum and hands it to Ozzy's team.");
  }
  const c = await proposalBase(env, args.change === "set_daily_max");
  const delegated = (await env.store.delegations(env.ws.id)).some((d) => d.metaCampaignId === args.metaCampaignId && d.status === "active");
  if (!delegated) throw new ToolRefusal(`Campaign #${args.metaCampaignId} isn't handed to Ozzy, so I can't change it. Propose a hand-over first (propose_delegate).`);
  const camp = await liveCampaign(env, c, args.metaCampaignId);
  const campText = `campaign "${camp.name}" (ID ${camp.id})`;
  if (args.change === "pause") {
    const consentText = `I approve pausing ${campText} in my Meta ad account ${accountName(c)}. Ozzy's team pauses only this campaign on its next check; until Meta confirms the pause, it may still spend.`;
    return writeProposal(env, c, {
      action: "change", title: `Pause ${clip(camp.name, 100)}`, summary: args.why, consentText, args: { ...args },
      checks: { currency: c.currency, adAccountId: c.adAccountId, campaignStatus: camp.status },
      details: [{ label: "Campaign", value: `${camp.name} (#${camp.id})` }, { label: "Change", value: "pause" }, { label: "Ad account", value: c.account.name ?? c.account.id }],
    });
  }
  if (!args.dailyMaxMinor) throw new ToolRefusal("set_daily_max needs dailyMaxMinor.");
  withinDailyMax(c, args.dailyMaxMinor);
  const p = plan(args.dailyMaxMinor, 1);
  const max = money(args.dailyMaxMinor, c.currency), budget = money(p.dailyBudgetMinor, c.currency);
  const consentText = [
    `I approve a hard daily maximum of ${max} for ${campText} in my Meta ad account ${accountName(c)}:`,
    `Ozzy's team keeps its daily budget at or under ${budget} (${max} divided by 1.75, rounded down), never raises a budget, and pauses it when a day's measured spend reaches ${max}.`,
    META_CAVEAT,
  ].join(" ");
  return writeProposal(env, c, {
    action: "change", title: `Daily maximum ${max} for ${clip(camp.name, 80)}`, summary: args.why, consentText, args: { ...args },
    checks: { currency: c.currency, adAccountId: c.adAccountId, dailyBudgetMinor: p.dailyBudgetMinor, campaignStatus: camp.status, currentDailyBudgetMinor: camp.dailyBudgetMinor },
    details: [{ label: "Campaign", value: `${camp.name} (#${camp.id})` }, { label: "Hard daily maximum", value: max }, { label: "Daily budget set on Meta", value: budget }, { label: "Ad account", value: c.account.name ?? c.account.id }],
  });
}

async function proposeDelegate(env: ToolEnv, args: CaptainToolArgs<"propose_delegate">): Promise<ToolOutput> {
  const c = await proposalBase(env, true);
  const mandate = await env.store.mandate(env.ws.id);
  if (!mandate || mandate.status !== "active") throw new ToolRefusal("Ozzy's team needs an approved lead campaign budget before it can look after existing campaigns. Propose a launch first.");
  if (stripAct(mandate.adAccountId) !== stripAct(c.adAccountId)) throw new ToolRefusal("The team's budget was approved for a different ad account than the one connected now.");
  if ((await env.store.delegations(env.ws.id)).some((d) => d.metaCampaignId === args.metaCampaignId && d.status === "active")) throw new ToolRefusal(`Campaign #${args.metaCampaignId} is already handed to Ozzy. Propose a change instead.`);
  withinDailyMax(c, args.dailyMaxMinor);
  const p = plan(args.dailyMaxMinor, 1);
  const camp = await liveCampaign(env, c, args.metaCampaignId);
  const max = money(args.dailyMaxMinor, c.currency), budget = money(p.dailyBudgetMinor, c.currency);
  const consentText = [
    `I hand my existing campaign "${camp.name}" (ID ${camp.id}) in my Meta ad account ${accountName(c)} to Ozzy's team with a hard daily maximum of ${max}.`,
    `The team may pause it, pause ads that clearly underperform and lower its daily budget, keeps the daily budget at or under ${budget} (${max} divided by 1.75, rounded down), never raises a budget, and pauses it when a day's measured spend reaches ${max}.`,
    `If I cancel or stop the team, it pauses this campaign first. ${META_CAVEAT}`,
  ].join(" ");
  return writeProposal(env, c, {
    action: "delegate", title: `Hand over ${clip(camp.name, 100)}`, summary: args.why, consentText, args: { ...args },
    checks: { currency: c.currency, adAccountId: c.adAccountId, dailyBudgetMinor: p.dailyBudgetMinor, campaignStatus: camp.status, goal: camp.goal },
    details: [{ label: "Campaign", value: `${camp.name} (#${camp.id})` }, { label: "Hard daily maximum", value: max }, { label: "Daily budget set on Meta", value: budget }, { label: "Ad account", value: c.account.name ?? c.account.id }],
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Live state, links, ad packs, pause, turn on
// ---------------------------------------------------------------------------------------------------------------

const LEVEL_NOUN: Record<LiveLevel, string> = { campaign: "campaigns", adset: "ad sets", ad: "ads" };
const statusWord = (s: string) => s.toLowerCase().replace(/_/g, " ");

async function metaLive(env: ToolEnv, args: CaptainToolArgs<"meta_live">): Promise<ToolOutput> {
  const { meta, adAccountId, account } = await connectedAccount(env);
  const live = await readLiveState(meta.graph, adAccountId, { level: args.level, currency: account.currency, timezone: account.timezone ?? null, now: env.now, campaignIds: args.campaignIds, signal: env.signal });
  const rows = (args.onlyDelivering ? live.rows.filter((r) => isDelivering(r.effectiveStatus)) : live.rows)
    .sort((a, b) => Number(isDelivering(b.effectiveStatus)) - Number(isDelivering(a.effectiveStatus)) || (b.todaySpendMinor ?? -1) - (a.todaySpendMinor ?? -1));
  const delivering = live.rows.filter((r) => isDelivering(r.effectiveStatus));
  const budget = (r: (typeof rows)[number]) => r.dailyBudgetMinor ? `${money(r.dailyBudgetMinor, account.currency)}/day` : r.lifetimeBudgetMinor ? `${money(r.lifetimeBudgetMinor, account.currency)} lifetime` : "set on ad sets";
  const spend = (r: (typeof rows)[number]) => (r.todaySpendMinor === null ? "unknown" : money(r.todaySpendMinor, account.currency));
  const shown = rows.slice(0, 50);
  const blocks: CaptainBlock[] = [{
    kind: "table", id: env.nextBlockId(), title: "What's running now", source: "meta",
    columns: [{ key: "name", label: args.level === "ad" ? "Ad" : args.level === "adset" ? "Ad set" : "Campaign", align: "left" }, { key: "status", label: "Status on Meta", align: "left" }, { key: "budget", label: "Budget", align: "right" }, { key: "today", label: `Spent today (${live.day})`, align: "right" }],
    rows: shown.map((r) => ({ name: clip(r.name || `#${r.id}`, 120), status: statusWord(r.effectiveStatus), budget: budget(r), today: spend(r) })),
    note: live.spendKnown ? "Measured just now from Meta (ad account time zone). Status = Meta's delivery status." : "Statuses read just now; Meta didn't return today's spend, so it's unknown (not zero).",
  }];
  const head = `${delivering.length} of ${live.rows.length} ${LEVEL_NOUN[args.level]} in "${account.name ?? account.id}" are delivering (ACTIVE) right now (measured from Meta just now; today = ${live.day}, account time zone; spend ${live.spendKnown ? "measured" : "unknown"}).`;
  const lines = shown.map((r) => `- ${args.level} #${r.id} "${clip(r.name, 80)}"${r.campaignId && args.level !== "campaign" ? ` (campaign #${r.campaignId}${r.adSetId && args.level === "ad" ? `, ad set #${r.adSetId}` : ""})` : ""}: ${r.effectiveStatus}${r.objective ? `, ${r.objective}` : ""}, budget ${budget(r)}, today ${spend(r)}`);
  return { text: [head, ...lines].join("\n") + blockList(blocks), blocks };
}

async function appLink(env: ToolEnv, args: CaptainToolArgs<"app_link">): Promise<ToolOutput> {
  const href = appPageHref(args.page, { runId: args.runId, adId: args.adId });
  if (!href) throw new ToolRefusal(`The ${args.page} link needs ${args.page === "edit_ad" ? "runId and adId (from my_creative)" : "runId"}.`);
  const page = APP_PAGES[args.page];
  const blocks: CaptainBlock[] = [{ kind: "notice", id: env.nextBlockId(), tone: "info", text: clip(args.text, 400), action: { label: page.label, href } }];
  return { text: `Link ready: ${page.label} -> ${href} (${page.what}). Attach the block.` + blockList(blocks), blocks };
}

async function proposeAdsPack(env: ToolEnv, args: CaptainToolArgs<"propose_ads_pack">): Promise<ToolOutput> {
  await requireActions(env);
  const { ws } = env;
  const own = await env.store.brand(ws.id);
  const named = args.url ? siteDomain(args.url) : null;
  if (args.url && !named) throw new ToolRefusal(`"${clip(args.url, 80)}" isn't a website address. Ask which site the ads are for.`);
  const domain = named ?? own?.domain ?? siteDomain(own?.url) ?? null;
  if (!domain) throw new ToolRefusal("I don't know the owner's website yet. Ask for it (and save it with remember kind website).");
  const url = named ? (/^https?:\/\//i.test(args.url!) ? args.url! : `https://${args.url}`) : own?.url && siteDomain(own.url) === domain ? own.url : `https://${domain}`;
  // The winner the pack builds on (names, not ids, on the card).
  let base = "";
  const seed: { angle: string; headline?: string; sourceAdId?: string } = { angle: clip(args.brief, 240) };
  if (args.fromAdId) {
    const ad = await env.store.adById(ws.id, args.fromAdId);
    if (!ad) throw new ToolRefusal(`Komendly ad ${args.fromAdId} isn't in this workspace. Use an id from my_creative.`);
    base = `your ad "${clip(ad.headline, 60)}"`;
    seed.headline = clip(ad.headline, 200);
    seed.sourceAdId = ad.id;
  } else if (args.fromMetaAdId) {
    const { meta, account } = await connectedAccount(env);
    const d = (await readAdDetail(meta.graph, args.fromMetaAdId, { now: env.now, signal: env.signal }).catch(() => null))?.ad;
    if (!d) throw new ToolRefusal(`I couldn't read Meta ad #${args.fromMetaAdId}.`);
    void account;
    base = `your winner "${clip(d.name || `#${d.id}`, 60)}"`;
    if (d.headline) seed.headline = clip(d.headline, 200);
    seed.angle = clip(`${args.brief} Build on what worked in "${d.name}": ${d.headline ?? ""} ${d.body ?? ""}`.trim(), 240);
  }
  const unlimited = isUnlimitedPlan(ws, env.now);
  const credits = adsPackCredits({ count: args.count, ratios: args.ratios, motion: args.motion, unlimited });
  if (!unlimited && credits > ws.creditBalance) {
    const blocks: CaptainBlock[] = [{ kind: "notice", id: env.nextBlockId(), tone: "blocked", text: `${args.count} ads in ${args.ratios.join(", ")} need ${count(credits)} credits and you have ${count(ws.creditBalance)}. Nothing was started or charged.`, action: { label: "Get credits", href: APP_PAGES.billing.href } }];
    return { text: `NOT proposed: needs ${credits} credits, balance ${ws.creditBalance}. Offer fewer ads or credits.` + blockList(blocks), blocks };
  }
  const kind = `${args.count} static ad${args.count === 1 ? "" : "s"}${args.motion ? " + 1 motion ad" : ""}`;
  const sizes = args.ratios.join(", ");
  const cost = unlimited ? "Uses 0 credits (your plan includes Ad Packs)" : `Uses ${count(credits)} credits; you have ${count(ws.creditBalance)}`;
  const title = `Make ${kind} for ${domain}${base ? `, built on ${base}` : ""} (${sizes})`;
  const consentText = `I approve making ${kind} for ${domain}${base ? `, built on ${base}` : ""}, in ${sizes}. ${cost}. The credits are taken from my balance when the pack starts.`;
  const packArgs = adsPackArgsSchema.parse({ url, domain, count: args.count, ratios: args.ratios, motion: args.motion, credits, unlimited, seed });
  return writeProposal(env, { currency: "USD", adAccountId: null }, {
    action: "ads_pack", title, summary: clip(args.brief, 600), consentText, args: packArgs,
    checks: { credits, balance: ws.creditBalance, unlimited, domain, ownBusiness: own?.domain ?? null },
    details: [
      { label: "Website", value: domain }, { label: "Ads", value: kind }, { label: "Sizes", value: sizes },
      ...(base ? [{ label: "Built on", value: base }] : []),
      { label: "Credits", value: unlimited ? "0 (included in your plan)" : `${count(credits)} of your ${count(ws.creditBalance)}` },
    ],
  });
}

async function proposePause(env: ToolEnv, args: CaptainToolArgs<"propose_pause">): Promise<ToolOutput> {
  await requireActions(env);
  const { meta, adAccountId, account } = await connectedAccount(env);
  const want: Array<{ id: string; level: LiveLevel }> = [
    ...args.campaignIds.map((id) => ({ id, level: "campaign" as const })), ...args.adSetIds.map((id) => ({ id, level: "adset" as const })), ...args.adIds.map((id) => ({ id, level: "ad" as const })),
  ];
  if (!want.length) throw new ToolRefusal("Name at least one campaign, ad set or ad to pause (ids from meta_live).");
  const objs = await Promise.all(want.map((w) => readObject(meta.graph, w.id, w.level, env.signal).catch(() => null)));
  const bad = want.filter((_, i) => !objs[i] || !sameAdAccount(objs[i]!.accountId, adAccountId));
  if (bad.length) throw new ToolRefusal(`Not found in the connected ad account: ${bad.map((b) => `${b.level} #${b.id}`).join(", ")}.`);
  const names = objs.map((o) => `${o!.level === "adset" ? "ad set" : o!.level} "${clip(o!.name || o!.id, 60)}"`);
  const already = objs.filter((o) => o!.status === "PAUSED").length;
  const consentText = `I approve pausing ${names.join(", ")} in my Meta ad account ${`"${account.name ?? account.id}" (${account.id})`}. Pausing only stops spend; nothing else changes. Ozzy reads each one back from Meta to confirm.`;
  if (consentText.length > 1600) throw new ToolRefusal("Too many items for one card. Split the pause in two.");
  return writeProposal(env, { currency: account.currency, adAccountId }, {
    action: "pause", title: clip(`Pause ${names.length === 1 ? names[0] : `${names.length} items`}`, 120), summary: args.why, consentText,
    args: { campaignIds: args.campaignIds, adSetIds: args.adSetIds, adIds: args.adIds, why: args.why },
    checks: { already },
    details: objs.slice(0, 9).map((o) => ({ label: o!.level === "adset" ? "Ad set" : o!.level === "ad" ? "Ad" : "Campaign", value: `${clip(o!.name || o!.id, 100)} (now ${statusWord(o!.effectiveStatus)})` })).concat([{ label: "Ad account", value: account.name ?? account.id }]),
  });
}

async function proposeTurnOn(env: ToolEnv, args: CaptainToolArgs<"propose_turn_on">): Promise<ToolOutput> {
  const c = await proposalBase(env, true);
  withinDailyMax(c, args.dailyMaxMinor);
  // The daily-max monitor (engine team ops) must be running, or nothing would enforce the maximum: refuse instead.
  const [teamOn, teamKilled, mandate] = await Promise.all([
    env.store.flag(systemFlagKey(TEAM_SYSTEM_KEY)),
    env.store.flag(TEAM_KILL_FLAG),
    env.store.mandate(env.ws.id),
  ]);
  if (teamOn !== true || teamKilled === true) {
    throw new ToolRefusal("Ozzy's team monitor is switched off right now, so nothing would hold these ads to the daily maximum. I can't turn them on until it's back; the owner can turn them on in Ads Manager themselves.");
  }
  if (mandate && stripAct(mandate.adAccountId) !== stripAct(c.adAccountId)) throw new ToolRefusal("Ozzy's team was set up for a different ad account than the one connected now, so it couldn't watch these campaigns.");
  if (mandate && mandate.status !== "active") throw new ToolRefusal(`Ozzy's team is ${mandate.status} on the team page. Turn the team back on there first (${APP_PAGES.team.href}), then I can prepare this.`);
  if (mandate && mandate.currency !== c.currency) throw new ToolRefusal(`Ozzy's team budget is in ${mandate.currency} but the ad account bills in ${c.currency}.`);
  const { meta } = await connectedAccount(env);
  const treeResults = await Promise.all(
    args.campaigns.map((w) => readCampaignTree(meta.graph, w.metaCampaignId, env.signal).then((tree) => ({ ok: true as const, tree }), () => ({ ok: false as const, id: w.metaCampaignId }))),
  );
  const trees: CampaignTree[] = [];
  for (const r of treeResults) {
    if (!r.ok) throw new ToolRefusal(`I couldn't read campaign #${r.id} from Meta.`);
    trees.push(r.tree);
  }
  const plan = planTurnOn(trees, args.campaigns, args.dailyMaxMinor, c.adAccountId);
  if (!plan.ok) throw new ToolRefusal(plan.reason);
  const cur = c.currency;
  const max = money(args.dailyMaxMinor, cur);
  const parts = plan.campaigns.map((p) => {
    const budget = p.budgets.map((b) => `${money(b.toMinor, cur)} a day on ${b.level === "campaign" ? "the campaign" : `ad set "${clip(b.name, 40)}"`}`).join(" and ");
    const stays = p.stayPaused.length + p.pause.ads.length;
    return `campaign "${clip(p.campaignName, 60)}": run ${p.run.ads.map((a) => `"${clip(a.name || a.id, 40)}"`).join(", ")}${stays ? `; ${stays} other ad${stays === 1 ? "" : "s"} in ${p.run.adSets.length === 1 ? "that ad set" : "those ad sets"} stay${stays === 1 ? "s" : ""} paused` : ""}${p.pause.adSets.length ? `; ${p.pause.adSets.length} other ad set${p.pause.adSets.length === 1 ? "" : "s"} paused` : ""}; budget ${budget}${plan.campaigns.length > 1 ? ` (its share of the maximum: ${money(p.shareMaxMinor, cur)})` : ""}`;
  });
  const newTeam = !mandate;
  const consentText = [
    `I approve turning these ads back on in my Meta ad account ${accountName(c)}, with a hard daily maximum of ${max} in total:`,
    parts.join(". ") + ".",
    `Each daily budget is at or under its share of ${max} divided by 1.75, rounded down. Ozzy's team watches ${plan.campaigns.length === 1 ? "this campaign" : "these campaigns"} every 15 minutes and pauses ${plan.campaigns.length === 1 ? "it" : "a campaign"} when a day's measured spend reaches ${plan.campaigns.length === 1 ? max : "its share"}; it never raises a budget.`,
    newTeam ? `This also sets up Ozzy's team for monitoring only (no new campaigns), with a monthly limit of ${money(c.limits!.monthlyMaxMinor, cur)}.` : "",
    META_CAVEAT,
  ].filter(Boolean).join(" ");
  const details: Array<{ label: string; value: string }> = [{ label: "Hard daily maximum", value: `${max} in total` }];
  for (const p of plan.campaigns) {
    details.push({ label: "Campaign", value: `${clip(p.campaignName, 90)} (${p.objective ? p.objective.replace(/^OUTCOME_/, "").toLowerCase() : "objective unknown"})` });
    details.push({ label: "Ads that run", value: clip(p.run.ads.map((a) => a.name || a.id).join(", "), 160) });
    details.push({ label: "Budget set on Meta", value: clip(p.budgets.map((b) => `${money(b.toMinor, cur)}/day${b.level === "adset" ? ` (${b.name})` : ""}`).join(", "), 160) });
  }
  details.push({ label: "Ad account", value: c.account.name ?? c.account.id });
  return writeProposal(env, c, {
    action: "turn_on", title: clip(`Turn on ${plan.campaigns.reduce((n, p) => n + p.run.ads.length, 0)} ads, at most ${max} a day`, 120), summary: args.why, consentText,
    args: { campaigns: args.campaigns, dailyMaxMinor: args.dailyMaxMinor, why: args.why },
    checks: { fingerprint: turnOnFingerprint(plan), newTeam, limits: c.limits },
    details: details.slice(0, 10),
  });
}

// ---------------------------------------------------------------------------------------------------------------

type Impl = (env: ToolEnv, args: never) => Promise<ToolOutput>;
export const TOOL_IMPLS: Record<CaptainToolName, Impl> = {
  account_status: accountStatus,
  meta_performance: metaPerformance,
  meta_ad_detail: metaAdDetail,
  leads: leadsTool,
  outcomes: outcomesTool,
  business_memory: businessMemory,
  my_creative: myCreative,
  activity,
  remember,
  forget,
  mark_lead: markLead,
  set_objective: setObjective,
  make_ads: makeAds,
  make_video: makeVideo,
  propose_launch: proposeLaunch,
  propose_change: proposeChange,
  propose_delegate: proposeDelegate,
  propose_limits: proposeLimits,
  meta_live: metaLive,
  app_link: appLink,
  propose_ads_pack: proposeAdsPack,
  propose_pause: proposePause,
  propose_turn_on: proposeTurnOn,
  edit_ad: (env: ToolEnv, args: CaptainToolArgs<"edit_ad">) => editAdTool(env, args),
  google_status: (env: ToolEnv) => googleStatus(env),
  propose_google_search: (env: ToolEnv, args: CaptainToolArgs<"propose_google_search">) => proposeGoogleSearch(env, args),
  propose_google_state: (env: ToolEnv, args: CaptainToolArgs<"propose_google_state">) => proposeGoogleState(env, args),
};

/** Run one validated tool call. */
export function runTool<T extends CaptainToolName>(env: ToolEnv, tool: T, args: CaptainToolArgs<T>): Promise<ToolOutput> {
  return (TOOL_IMPLS[tool] as (env: ToolEnv, args: CaptainToolArgs<T>) => Promise<ToolOutput>)(env, args);
}
