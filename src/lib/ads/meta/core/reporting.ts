// Read-only Meta reporting for Captain Ozzy (engine) and the web. Pure TS: copied into the engine image with core/.
// Rules (see src/lib/captain/contracts.ts MetaReport):
//   - dates are resolved in the AD ACCOUNT's time zone (read first, with its name and currency);
//   - a row's goal comes from its campaign objective, never from which actions happened (one purchase must not turn a
//     lead account into a "purchases" account, the old history.ts mistake);
//   - purchases are deduplicated: omni_purchase when Meta sends it, else the pixel purchase, never both;
//   - money is minor units; missing or malformed numbers are dropped and the report is marked incomplete, never zeroed;
//   - cursor paging is capped; a cut-off report says so (complete=false) and its totals are a floor.
import type { CaptainRange, MetaReport, RangePreset, ReportGoal, ReportRow } from "../../../captain/contracts";
import type { GraphClient } from "./graph-publisher";
import { actId } from "./mapping";
import { teamLeads, toMinor } from "./team-graph";
import { MetaApiError } from "./types";

export type ReportLevel = MetaReport["level"];

/** Campaign objective (legacy and ODAX names) -> the goal results are counted against. */
export function goalFromObjective(objective: unknown): ReportGoal {
  switch (typeof objective === "string" ? objective.toUpperCase() : "") {
    case "OUTCOME_LEADS":
    case "LEAD_GENERATION":
      return "leads";
    case "OUTCOME_SALES":
    case "CONVERSIONS":
    case "PRODUCT_CATALOG_SALES":
      return "purchases";
    case "OUTCOME_TRAFFIC":
    case "LINK_CLICKS":
      return "traffic";
    case "OUTCOME_AWARENESS":
    case "REACH":
    case "BRAND_AWARENESS":
      return "awareness";
    case "OUTCOME_ENGAGEMENT":
    case "POST_ENGAGEMENT":
    case "VIDEO_VIEWS":
      return "engagement";
    default:
      return "other";
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Dates (account time zone)
// ---------------------------------------------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) => isoDay(dayMs(d) + n * DAY_MS);

const TZ_FORMAT_CACHE = new Map<string, Intl.DateTimeFormat>();
const MAX_TZ_CACHE = 128;

function dayFormatter(tz: string): Intl.DateTimeFormat {
  let fmt = TZ_FORMAT_CACHE.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    if (TZ_FORMAT_CACHE.size >= MAX_TZ_CACHE) TZ_FORMAT_CACHE.clear();
    TZ_FORMAT_CACHE.set(tz, fmt);
  }
  return fmt;
}

function validTz(tz: string | null | undefined): string | null {
  if (!tz) return null;
  if (TZ_FORMAT_CACHE.has(tz)) return tz;
  try {
    dayFormatter(tz);
    return tz;
  } catch {
    return null;
  }
}

/** Today's date (YYYY-MM-DD) in a time zone (UTC when unknown). */
export function localDay(now: Date, timeZone: string | null): string {
  return dayFormatter(validTz(timeZone) ?? "UTC").format(now);
}

const PRESET_LABEL: Record<RangePreset, string> = {
  today: "Today", yesterday: "Yesterday", last_7d: "Last 7 days", last_14d: "Last 14 days", last_30d: "Last 30 days",
  last_90d: "Last 90 days", this_month: "This month", last_month: "Last month", maximum: "All time",
};

export interface ResolvedRange { since: string; until: string; label: string; preset: RangePreset | null }

/**
 * A preset or explicit range -> concrete dates in the account's time zone. Meta's last_Nd presets end yesterday (the
 * last N complete days); this_month runs to today; maximum goes back 37 months (Meta's insights limit).
 */
export function resolveRange(range: CaptainRange, timeZone: string | null, now: Date): ResolvedRange {
  const today = localDay(now, timeZone);
  if ("since" in range) {
    const until = range.until > today ? today : range.until;
    const since = range.since > until ? until : range.since;
    return { since, until, label: since === until ? since : `${since} to ${until}`, preset: null };
  }
  const p = range.preset;
  const [y, m] = today.split("-").map(Number) as [number, number];
  const monthStart = (yy: number, mm: number) => isoDay(Date.UTC(yy, mm - 1, 1));
  let since: string;
  let until: string;
  switch (p) {
    case "today": since = until = today; break;
    case "yesterday": since = until = addDays(today, -1); break;
    case "last_7d": since = addDays(today, -7); until = addDays(today, -1); break;
    case "last_14d": since = addDays(today, -14); until = addDays(today, -1); break;
    case "last_30d": since = addDays(today, -30); until = addDays(today, -1); break;
    case "last_90d": since = addDays(today, -90); until = addDays(today, -1); break;
    case "this_month": since = monthStart(y, m); until = today; break;
    case "last_month": since = monthStart(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1); until = addDays(monthStart(y, m), -1); break;
    case "maximum": {
      const back = new Date(Date.UTC(y, m - 1 - 37, 1));
      since = isoDay(back.getTime());
      until = today;
      break;
    }
  }
  return { since, until, label: PRESET_LABEL[p], preset: p };
}

/** The window of the same length that ends the day before `since`. */
export function previousWindow(since: string, until: string): { since: string; until: string } {
  const days = Math.round((dayMs(until) - dayMs(since)) / DAY_MS) + 1;
  const prevUntil = addDays(since, -1);
  return { since: addDays(prevUntil, -(days - 1)), until: prevUntil };
}

// ---------------------------------------------------------------------------------------------------------------
// Row parsing
// ---------------------------------------------------------------------------------------------------------------

type Action = { action_type?: unknown; value?: unknown };
const NUMERIC = /^\d+(?:\.\d+)?$/;
const isNumeric = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0) || (typeof v === "string" && NUMERIC.test(v));
const ID = /^\d{1,30}$/;

const PURCHASE_TYPES = ["omni_purchase", "offsite_conversion.fb_pixel_purchase"] as const;
const ENGAGEMENT_TYPES = ["post_engagement", "page_engagement"] as const;

function findAction(actions: unknown, type: string): Action | undefined {
  return Array.isArray(actions) ? (actions as Action[]).find((a) => a && a.action_type === type) : undefined;
}

/** Deduplicated Meta-reported purchases: omni_purchase if present, else the pixel purchase. Never both. */
export function purchaseCount(actions: unknown): { count: number; type: (typeof PURCHASE_TYPES)[number] | null } {
  for (const t of PURCHASE_TYPES) {
    const a = findAction(actions, t);
    if (a && isNumeric(a.value)) return { count: Math.round(Number(a.value)), type: t };
  }
  return { count: 0, type: null };
}

/** Purchase value (minor units) for the SAME action type the count used. null = Meta sent purchases but no value. */
export function purchaseValue(actionValues: unknown, type: (typeof PURCHASE_TYPES)[number] | null, count: number, currency: string): number | null {
  if (!type) return count === 0 ? 0 : null;
  const v = findAction(actionValues, type);
  if (!v || !isNumeric(v.value)) return count === 0 ? 0 : null;
  return toMinor(v.value, currency);
}

function engagement(actions: unknown): number {
  for (const t of ENGAGEMENT_TYPES) {
    const a = findAction(actions, t);
    if (a && isNumeric(a.value)) return Math.round(Number(a.value));
  }
  return 0;
}

function resultsFor(goal: ReportGoal, r: { leads: number; purchases: number; clicks: number; impressions: number; engagement: number }): number {
  switch (goal) {
    case "leads": return r.leads;
    case "purchases": return r.purchases;
    case "traffic": return r.clicks;
    case "awareness": return r.impressions;
    case "engagement": return r.engagement;
    default: return 0;
  }
}

/** Cost per result in minor units; null when there are no results or the goal has no per-result cost (awareness, other). */
export function costPerResult(goal: ReportGoal, spendMinor: number, results: number): number | null {
  if (goal === "awareness" || goal === "other" || results <= 0) return null;
  return Math.round(spendMinor / results);
}

interface ParsedRow extends ReportRow { engagement: number; objective: string | null }

function parseRow(raw: Record<string, unknown>, level: "campaign" | "ad" | "account", currency: string): ParsedRow | null {
  const idKey = `${level}_id`;
  const id = raw[idKey];
  if (typeof id !== "string" || !ID.test(id)) return null;
  if (!isNumeric(raw.spend) || !isNumeric(raw.impressions)) return null;
  if (raw.inline_link_clicks !== undefined && !isNumeric(raw.inline_link_clicks)) return null;
  const spendMinor = toMinor(raw.spend, currency);
  const impressions = Math.round(Number(raw.impressions));
  // Meta leaves a metric out when it is zero for the row (no link clicks yet).
  const clicks = raw.inline_link_clicks === undefined ? 0 : Math.round(Number(raw.inline_link_clicks));
  const leads = teamLeads(raw.actions);
  const p = purchaseCount(raw.actions);
  const purchaseValueMinor = purchaseValue(raw.action_values, p.type, p.count, currency);
  const objective = typeof raw.objective === "string" ? raw.objective : null;
  const goal = goalFromObjective(objective);
  const eng = engagement(raw.actions);
  const results = resultsFor(goal, { leads, purchases: p.count, clicks, impressions, engagement: eng });
  const nameKey = `${level}_name`;
  const row: ParsedRow = {
    level, id, name: typeof raw[nameKey] === "string" && raw[nameKey] ? String(raw[nameKey]) : `${level === "ad" ? "Ad" : level === "campaign" ? "Campaign" : "Account"} ${id}`,
    goal, spendMinor, impressions, clicks, leads, purchases: p.count, purchaseValueMinor, results,
    costPerResultMinor: costPerResult(goal, spendMinor, results),
    ctr: impressions > 0 ? clicks / impressions : null,
    engagement: eng, objective,
  };
  if (level === "ad") {
    if (typeof raw.campaign_id === "string") row.campaignId = raw.campaign_id;
    if (typeof raw.campaign_name === "string") row.campaignName = raw.campaign_name;
  }
  return row;
}

function stripInternal(r: ParsedRow): ReportRow {
  const { engagement: _e, objective: _o, ...row } = r;
  return row;
}

export function totalsOf(rows: ReadonlyArray<ReportRow>): MetaReport["totals"] {
  let valueUnknown = false;
  const t = { spendMinor: 0, impressions: 0, clicks: 0, leads: 0, purchases: 0, purchaseValueMinor: 0 as number | null };
  for (const r of rows) {
    t.spendMinor += r.spendMinor;
    t.impressions += r.impressions;
    t.clicks += r.clicks;
    t.leads += r.leads;
    t.purchases += r.purchases;
    if (r.purchaseValueMinor === null) valueUnknown = true;
    else t.purchaseValueMinor = (t.purchaseValueMinor ?? 0) + r.purchaseValueMinor;
  }
  if (valueUnknown) t.purchaseValueMinor = null;
  return t;
}

// ---------------------------------------------------------------------------------------------------------------
// Graph reads
// ---------------------------------------------------------------------------------------------------------------

export interface ReportAccount { id: string; name: string | null; currency: string; timezone: string | null }

/** Account name, currency and time zone. Throws when the currency is missing (amounts can't be read safely). */
export async function readReportAccount(graph: GraphClient, adAccountId: string, signal?: AbortSignal): Promise<ReportAccount> {
  if (!/^(act_)?\d{1,30}$/.test(adAccountId)) throw new MetaApiError("That isn't a Meta ad account id.");
  const r = await graph.request<{ name?: unknown; currency?: unknown; timezone_name?: unknown }>("GET", actId(adAccountId), { fields: "name,currency,timezone_name" }, signal);
  if (typeof r.currency !== "string" || !/^[A-Z]{3}$/.test(r.currency)) throw new MetaApiError("Meta didn't say which currency this ad account uses, so amounts can't be read safely.");
  return { id: actId(adAccountId), name: typeof r.name === "string" && r.name ? r.name : null, currency: r.currency, timezone: validTz(typeof r.timezone_name === "string" ? r.timezone_name : null) };
}

interface Paged { rows: Array<Record<string, unknown>>; cutOff: boolean }

async function readPages(graph: GraphClient, path: string, params: Record<string, unknown>, maxPages: number, signal?: AbortSignal): Promise<Paged> {
  const rows: Array<Record<string, unknown>> = [];
  const cursors = new Set<string>();
  let after: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const r = await graph.request<{ data?: unknown; paging?: { next?: unknown; cursors?: { after?: unknown } } }>("GET", path, { ...params, ...(after ? { after } : {}) }, signal);
    if (!Array.isArray(r.data)) throw new MetaApiError("Meta sent a report without rows.");
    for (const x of r.data) rows.push(x && typeof x === "object" ? (x as Record<string, unknown>) : {});
    if (!r.paging?.next) return { rows, cutOff: false };
    const next = r.paging.cursors?.after;
    // A next page without a usable (new) cursor: stop and say the report is partial.
    if (typeof next !== "string" || !next || cursors.has(next)) return { rows, cutOff: true };
    cursors.add(next);
    after = next;
  }
  return { rows, cutOff: true };
}

const INSIGHT_FIELDS = "spend,impressions,inline_link_clicks,actions,action_values";

function insightParams(level: "campaign" | "ad" | "account", since: string, until: string, campaignIds?: readonly string[]): Record<string, unknown> {
  const fields = level === "ad" ? `ad_id,ad_name,campaign_id,campaign_name,objective,${INSIGHT_FIELDS}`
    : level === "campaign" ? `campaign_id,campaign_name,objective,${INSIGHT_FIELDS}`
    : `account_id,account_name,${INSIGHT_FIELDS}`;
  return {
    level, time_range: { since, until }, fields, limit: "200",
    ...(campaignIds?.length ? { filtering: [{ field: "campaign.id", operator: "IN", value: [...campaignIds] }] } : {}),
  };
}

type Creative = { thumbnail_url?: unknown; image_url?: unknown; title?: unknown; body?: unknown; object_story_spec?: { link_data?: { name?: unknown; message?: unknown; picture?: unknown }; video_data?: { title?: unknown; message?: unknown; image_url?: unknown } } };
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const https = (v: unknown) => (typeof v === "string" && /^https:\/\/\S+$/.test(v) && v.length <= 2000 ? v : undefined);

/** Thumbnail + headline + body from an ad creative's own fields (object_story_spec as the fallback). */
export function creativeView(c: Creative | undefined): { thumbnailUrl?: string; headline?: string; body?: string } {
  if (!c || typeof c !== "object") return {};
  const link = c.object_story_spec?.link_data;
  const video = c.object_story_spec?.video_data;
  const out: { thumbnailUrl?: string; headline?: string; body?: string } = {};
  const thumb = https(c.thumbnail_url) ?? https(c.image_url) ?? https(video?.image_url) ?? https(link?.picture);
  const headline = str(c.title, 200) ?? str(link?.name, 200) ?? str(video?.title, 200);
  const body = str(c.body, 600) ?? str(link?.message, 600) ?? str(video?.message, 600);
  if (thumb) out.thumbnailUrl = thumb;
  if (headline) out.headline = headline;
  if (body) out.body = body;
  return out;
}

const CREATIVE_FIELDS = "creative{thumbnail_url,image_url,title,body,object_story_spec}";

/** Several objects by id (Graph ?ids=), 50 at a time. Missing ids are simply absent. */
async function objectsById(graph: GraphClient, ids: readonly string[], fields: string, signal?: AbortSignal): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const r = await graph.request<Record<string, unknown>>("GET", "", { ids: chunk.join(","), fields }, signal);
    for (const id of chunk) {
      const v = r[id];
      if (v && typeof v === "object") out.set(id, v as Record<string, unknown>);
    }
  }
  return out;
}

export interface ReportOptions {
  adAccountId: string;
  range: CaptainRange;
  level: ReportLevel;
  campaignIds?: readonly string[];
  compareToPrevious?: boolean;
  now?: Date;
  signal?: AbortSignal;
  /** Insights pages read before the report is marked incomplete (default 10 x 200 rows). */
  maxPages?: number;
  /** Ad level: read thumbnails/headlines for this many top-spend ads (default 25, 0 = none). */
  creatives?: number;
  /** Only rows whose campaign objective maps to this goal (current and previous period alike). */
  goal?: ReportGoal;
}

/**
 * Spend and results for a date range at account, campaign or ad level. Account level is built from the campaign rows so
 * each campaign's goal is known: an account whose campaigns chase different goals reports goal "other" (no single
 * result count), and the caller shows leads and purchases side by side.
 */
export async function readMetaReport(graph: GraphClient, opts: ReportOptions): Promise<MetaReport> {
  const now = opts.now ?? new Date();
  const account = await readReportAccount(graph, opts.adAccountId, opts.signal);
  const range = resolveRange(opts.range, account.timezone, now);
  const notes: string[] = [];
  if (!account.timezone) notes.push("Meta didn't say the account's time zone, so dates are in UTC.");
  const maxPages = Math.max(1, opts.maxPages ?? 10);
  opts.campaignIds?.forEach((id) => { if (!ID.test(id)) throw new MetaApiError(`Bad campaign id ${id}`); });
  const fetchLevel = opts.level === "ad" ? "ad" : "campaign";
  const paged = await readPages(graph, `${account.id}/insights`, insightParams(fetchLevel, range.since, range.until, opts.campaignIds), maxPages, opts.signal);
  let complete = !paged.cutOff;
  if (paged.cutOff) notes.push("Meta had more rows than I read, so these totals are a minimum.");
  const parsed: ParsedRow[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const raw of paged.rows) {
    const row = parseRow(raw, fetchLevel, account.currency);
    if (!row || seen.has(row.id)) { dropped++; continue; }
    seen.add(row.id);
    if (!opts.goal || row.goal === opts.goal) parsed.push(row);
  }
  if (dropped) {
    complete = false;
    notes.push(`${dropped === 1 ? "One row" : `${dropped} rows`} from Meta had missing or unreadable numbers and ${dropped === 1 ? "was" : "were"} left out, so these totals are a minimum.`);
  }
  if (!paged.rows.length) notes.push("Meta reported no delivery for these dates.");

  const prevWindow = opts.compareToPrevious && range.preset !== "maximum" ? previousWindow(range.since, range.until) : null;
  const prevPromise = prevWindow
    ? readPages(graph, `${account.id}/insights`, insightParams("campaign", prevWindow.since, prevWindow.until, opts.campaignIds), maxPages, opts.signal)
    : null;
  // Prevent unhandledRejection warnings if anything unexpected throws before prevPromise is awaited.
  prevPromise?.catch(() => undefined);

  let rows: ReportRow[];
  if (opts.level === "account") {
    const goals = new Set(parsed.filter((r) => r.spendMinor > 0 || r.impressions > 0).map((r) => r.goal));
    const goal: ReportGoal = goals.size === 1 ? [...goals][0]! : "other";
    if (goals.size > 1) notes.push("Your campaigns have different goals, so results are counted per goal, not added together.");
    if (!parsed.length) rows = [];
    else {
      const t = totalsOf(parsed);
      const eng = parsed.reduce((s, r) => s + r.engagement, 0);
      const results = goals.size === 1 ? resultsFor(goal, { leads: t.leads, purchases: t.purchases, clicks: t.clicks, impressions: t.impressions, engagement: eng }) : 0;
      rows = [{
        level: "account", id: account.id.replace(/^act_/, ""), name: account.name ?? account.id, goal,
        spendMinor: t.spendMinor, impressions: t.impressions, clicks: t.clicks, leads: t.leads, purchases: t.purchases, purchaseValueMinor: t.purchaseValueMinor,
        results, costPerResultMinor: costPerResult(goal, t.spendMinor, results), ctr: t.impressions > 0 ? t.clicks / t.impressions : null,
      }];
    }
  } else {
    parsed.sort((a, b) => b.spendMinor - a.spendMinor);
    rows = parsed.map(stripInternal);
    // Status (and for ads, the creative) for the rows shown. A failed lookup loses decoration, never numbers.
    const want = opts.level === "ad" ? rows.slice(0, Math.max(0, opts.creatives ?? 25)) : rows.slice(0, 50);
    if (want.length) {
      try {
        const objs = await objectsById(graph, want.map((r) => r.id), opts.level === "ad" ? `effective_status,${CREATIVE_FIELDS}` : "effective_status", opts.signal);
        for (const r of want) {
          const o = objs.get(r.id);
          if (!o) continue;
          if (typeof o.effective_status === "string") r.status = o.effective_status;
          if (opts.level === "ad") Object.assign(r, creativeView(o.creative as Creative | undefined));
        }
      } catch {
        notes.push(opts.level === "ad" ? "I couldn't load the ad pictures and statuses just now." : "I couldn't load campaign statuses just now.");
      }
    }
  }

  const report: MetaReport = {
    accountId: account.id, accountName: account.name, currency: account.currency, timezone: account.timezone,
    since: range.since, until: range.until, level: opts.level, rows, totals: totalsOf(opts.level === "account" ? parsed : rows), complete, notes,
  };
  if (report.totals.purchaseValueMinor === null) notes.push("Meta reported purchases without a value for some rows, so purchase value is unknown.");

  if (opts.compareToPrevious) {
    if (!prevWindow || !prevPromise) notes.push("All-time results have no earlier period to compare with.");
    else {
      const pp = await prevPromise;
      let prevComplete = !pp.cutOff;
      const prevRows: ParsedRow[] = [];
      const prevSeen = new Set<string>();
      for (const raw of pp.rows) {
        const row = parseRow(raw, "campaign", account.currency);
        if (!row || prevSeen.has(row.id)) { prevComplete = false; continue; }
        prevSeen.add(row.id);
        if (!opts.goal || row.goal === opts.goal) prevRows.push(row);
      }
      if (!prevComplete) notes.push("The earlier period is incomplete, so the comparison is rough.");
      report.previous = { since: prevWindow.since, until: prevWindow.until, totals: totalsOf(prevRows), complete: prevComplete };
    }
  }
  return report;
}

export interface AdDetail {
  accountId: string;
  accountName: string | null;
  currency: string;
  timezone: string | null;
  since: string;
  until: string;
  ad: { id: string; name: string; status: string | null; campaignId: string | null; campaignName: string | null; goal: ReportGoal; thumbnailUrl?: string; headline?: string; body?: string };
  /** null = Meta reported no delivery for this ad in the range (not proof of zero spend). */
  row: ReportRow | null;
  complete: boolean;
  notes: string[];
}

/** One ad: its creative (picture, headline, text), campaign goal and results for a range (default last 30 days). */
export async function readAdDetail(graph: GraphClient, adId: string, opts: { range?: CaptainRange; now?: Date; signal?: AbortSignal } = {}): Promise<AdDetail> {
  if (!ID.test(adId)) throw new MetaApiError("That isn't a Meta ad id.");
  const ad = await graph.request<{ id?: unknown; name?: unknown; effective_status?: unknown; account_id?: unknown; campaign?: { id?: unknown; name?: unknown; objective?: unknown }; creative?: Creative }>(
    "GET", adId, { fields: `id,name,effective_status,account_id,campaign{id,name,objective},${CREATIVE_FIELDS}` }, opts.signal);
  if (typeof ad.account_id !== "string" || !ID.test(ad.account_id)) throw new MetaApiError("Meta didn't say which ad account this ad belongs to.");
  const account = await readReportAccount(graph, ad.account_id, opts.signal);
  const range = resolveRange(opts.range ?? { preset: "last_30d" }, account.timezone, opts.now ?? new Date());
  const notes: string[] = [];
  const ins = await graph.request<{ data?: unknown }>("GET", `${adId}/insights`, { ...insightParams("ad", range.since, range.until), level: "ad" }, opts.signal);
  const raws = Array.isArray(ins.data) ? (ins.data as Array<Record<string, unknown>>) : null;
  let complete = raws !== null;
  let row: ReportRow | null = null;
  if (!raws) notes.push("Meta sent no readable results for this ad.");
  else if (!raws.length) notes.push("Meta reported no delivery for this ad in these dates.");
  else {
    const parsed = parseRow(raws[0]!, "ad", account.currency);
    if (!parsed || raws.length > 1) { complete = false; notes.push("Meta's numbers for this ad were incomplete, so I left them out."); }
    else {
      row = stripInternal(parsed);
      if (parsed.objective === null && typeof ad.campaign?.objective === "string") {
        const goal = goalFromObjective(ad.campaign.objective);
        row.goal = goal;
        row.results = resultsFor(goal, { ...parsed });
        row.costPerResultMinor = costPerResult(goal, row.spendMinor, row.results);
      }
    }
  }
  const view = creativeView(ad.creative);
  if (row) Object.assign(row, view, typeof ad.effective_status === "string" ? { status: ad.effective_status } : {});
  return {
    accountId: account.id, accountName: account.name, currency: account.currency, timezone: account.timezone, since: range.since, until: range.until,
    ad: {
      id: adId, name: str(ad.name, 140) ?? `Ad ${adId}`, status: typeof ad.effective_status === "string" ? ad.effective_status : null,
      campaignId: typeof ad.campaign?.id === "string" ? ad.campaign.id : null, campaignName: str(ad.campaign?.name, 140) ?? null,
      goal: goalFromObjective(ad.campaign?.objective), ...view,
    },
    row, complete, notes,
  };
}

export interface AccountCampaign { id: string; name: string; status: string | null; objective: string | null; goal: ReportGoal; dailyBudgetMinor: number | null }

/** The ad account's campaigns (any status but deleted/archived), for checking a proposal names a real one. */
export async function readCampaigns(graph: GraphClient, adAccountId: string, opts: { signal?: AbortSignal; currency: string; maxPages?: number }): Promise<{ campaigns: AccountCampaign[]; complete: boolean }> {
  if (!/^(act_)?\d{1,30}$/.test(adAccountId)) throw new MetaApiError("That isn't a Meta ad account id.");
  const paged = await readPages(graph, `${actId(adAccountId)}/campaigns`, { fields: "id,name,effective_status,objective,daily_budget", limit: "200" }, Math.max(1, opts.maxPages ?? 5), opts.signal);
  const campaigns: AccountCampaign[] = [];
  let complete = !paged.cutOff;
  for (const r of paged.rows) {
    if (typeof r.id !== "string" || !ID.test(r.id)) { complete = false; continue; }
    const status = typeof r.effective_status === "string" ? r.effective_status : null;
    if (status === "DELETED" || status === "ARCHIVED") continue;
    const objective = typeof r.objective === "string" ? r.objective : null;
    campaigns.push({
      id: r.id, name: str(r.name, 140) ?? `Campaign ${r.id}`, status, objective, goal: goalFromObjective(objective),
      dailyBudgetMinor: isNumeric(r.daily_budget) ? Math.round(Number(r.daily_budget)) : null,
    });
  }
  return { campaigns, complete };
}
