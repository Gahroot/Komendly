// Pure funnel-by-source math for the admin (no I/O): landed -> signed up -> trial finished -> paid -> still paying,
// plus Meta spend economics per campaign. Callers pass rows + an explicit `now`.
import { isInternalEmail } from "@/lib/internal-email";
import type { FirstTouch } from "@/lib/analytics/first-touch";
import { systemForTouch, type SystemKey } from "@/lib/growth/systems";

const DAY_MS = 24 * 3600 * 1000;
const META_SOURCES = new Set(["facebook", "instagram", "meta", "fb", "ig", "messenger"]);

/** `kly_email`: Kly cold email (utm_source=outbound). `sys_<key>`: an autopilot growth system (src/lib/growth/systems.ts). */
/** `organic`: no UTM, first landed on an /ad-examples or /tools page (search, shares); campaign = that page. */
export type Channel = "meta_paid" | "blog" | "organic" | "ref_link" | "gift" | "partner" | "referral" | "campaign" | "direct" | "kly_email" | `sys_${SystemKey}`;
export const KLY_UTM_SOURCE = "outbound";
/** Growth loops: /r/<code> redirects with utm_source=referral and utm_medium referral | gift | partner. */
function loopChannel(t: FirstTouch): Channel | null {
  const src = t.utm_source?.toLowerCase();
  const med = t.utm_medium?.toLowerCase();
  if (src !== "referral" && src !== "gift" && src !== "partner") return null;
  if (src === "gift" || med === "gift") return "gift";
  if (src === "partner" || med === "partner") return "partner";
  return "ref_link";
}
export type SourceKey = { channel: Channel; source: string; campaign: string; content: string };
export type GroupBy = "channel" | "source" | "campaign" | "content";

/** Which bucket a touch belongs to: Meta paid (fbclid or utm_source facebook/instagram/meta), blog, other UTM, organic content, referral, direct. */
const CONTENT_LANDING = /^\/(ad-examples|blog|tools)(\/|$)/;
/** Trade landing pages (/free-ads/<trade>, not /free-ads/from/<code>): the trade slug is the campaign. */
const FREE_ADS_TRADE_LANDING = /^\/free-ads\/(?!from(?:\/|$))([a-z0-9-]+)\/?$/;
export function freeAdsTradeLanding(landing: string | null | undefined): string | null {
  return FREE_ADS_TRADE_LANDING.exec((landing ?? "").split(/[?#]/)[0] ?? "")?.[1] ?? null;
}

export function classifyTouch(t: FirstTouch | null | undefined): SourceKey {
  const source = t?.utm_source?.toLowerCase() ?? (t?.referrer ? t.referrer.toLowerCase() : "(direct)");
  // Organic content (no UTM, landed on a content page): the page is the campaign.
  const noUtm = t && !t.utm_source && !t.utm_campaign;
  const contentPage = noUtm && t.landing && CONTENT_LANDING.test(t.landing) ? t.landing : noUtm ? freeAdsTradeLanding(t.landing) : null;
  const campaign = t?.utm_campaign ?? contentPage ?? "(none)";
  const content = t?.utm_content ?? "(none)";
  let channel: Channel = "direct";
  if (t?.fbclid || (t?.utm_source && META_SOURCES.has(t.utm_source.toLowerCase()))) channel = "meta_paid";
  else if (t && systemForTouch(t)) channel = `sys_${systemForTouch(t)}` as Channel;
  else if (t?.utm_source?.toLowerCase() === KLY_UTM_SOURCE) channel = "kly_email";
  else if (t && loopChannel(t)) channel = loopChannel(t) ?? "campaign";
  else if (t?.utm_source === "blog" || t?.utm_medium === "blog" || t?.landing?.startsWith("/blog")) channel = "blog";
  else if (t?.utm_source || t?.utm_campaign) channel = "campaign";
  else if (contentPage) channel = "organic";
  else if (t?.referrer) channel = "referral";
  return { channel, source, campaign, content };
}

export function groupKey(k: SourceKey, by: GroupBy): string {
  if (by === "channel") return k.channel;
  if (by === "source") return `${k.channel} · ${k.source}`;
  if (by === "campaign") return `${k.channel} · ${k.source} · ${k.campaign}`;
  return `${k.channel} · ${k.source} · ${k.campaign} · ${k.content}`;
}

/** `engaged`: the same visitor sent the engagement beacon (interacted or stayed 5 s) that day. */
export type VisitRow = { touch: FirstTouch | null; engaged?: boolean };

/** Ad review / crawler visits flagged by /api/ads/landed (props.bot) are not landings. */
export function isBotVisit(props: unknown): boolean {
  const b = (props as { bot?: unknown } | null)?.bot;
  return typeof b === "string" && b.length > 0;
}

/**
 * Landings recorded before /api/ads/landed stored `ipNet` (Meta-IP bot detection shipped 2026-11-09) can't be IP-checked.
 * Meta ad review crawled every new ad link in bursts (2026-11-08: ~1,000 landings in 2 h, one fresh fbclid each), so a
 * legacy landing in a UTC hour with >= LEGACY_BURST_PER_HOUR legacy landings is treated as a bot. Rows with `ipNet` are untouched.
 */
export const LEGACY_BURST_PER_HOUR = 10;
export function legacyBurstBots(rows: readonly { props: unknown; createdAt: Date }[]): Set<number> {
  const legacy = (p: unknown) => !p || typeof p !== "object" || !("ipNet" in p);
  const hour = (d: Date) => d.toISOString().slice(0, 13);
  const perHour = new Map<string, number>();
  rows.forEach((r) => { if (legacy(r.props)) perHour.set(hour(r.createdAt), (perHour.get(hour(r.createdAt)) ?? 0) + 1); });
  const out = new Set<number>();
  rows.forEach((r, i) => { if (legacy(r.props) && (perHour.get(hour(r.createdAt)) ?? 0) >= LEGACY_BURST_PER_HOUR) out.add(i); });
  return out;
}

type LandedProps = { anonId?: unknown; ipNet?: unknown; firstTouch?: { fbclid?: unknown } | null; lastTouch?: { fbclid?: unknown } | null };
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
/** Test clicks we make ourselves (e2e runs use fbclid E2E...). */
const TEST_FBCLID = /^e2e/i;

/**
 * Real visitors out of raw `visit_landed` rows (the beacon dedupes per browser per day, but over-counts):
 * - drops our own browsers (internal anonIds) and anything from the networks (ipNet) those browsers used, plus e2e test clicks;
 * - drops bot-flagged visits (Meta review IPs) and legacy no-ipNet bursts (Meta ad review, 2026-11-08);
 * - counts one visitor per UTC day per ad click: one fbclid opened in several in-app browsers/webviews (each with a
 *   fresh anonId cookie) is one person; without fbclid the anonId is the visitor.
 * Keeps the first row of each visitor-day, in input order. `dropped` = rows removed for any reason.
 */
export function realVisits<T extends { props: unknown; createdAt: Date }>(rows: readonly T[], internalAnonIds: ReadonlySet<string>): { visits: T[]; bots: number; dropped: number } {
  const p = (r: T) => (r.props ?? {}) as LandedProps;
  const internalNets = new Set(rows.filter((r) => internalAnonIds.has(String(p(r).anonId ?? ""))).map((r) => str(p(r).ipNet)).filter((x): x is string => !!x));
  const fbclidOf = (r: T) => str(p(r).lastTouch?.fbclid) ?? str(p(r).firstTouch?.fbclid);
  const outside = rows.filter((r) => {
    const net = str(p(r).ipNet);
    return !internalAnonIds.has(String(p(r).anonId ?? "")) && !(net !== null && internalNets.has(net)) && !TEST_FBCLID.test(fbclidOf(r) ?? "");
  });
  const bursts = legacyBurstBots(outside);
  const humans = outside.filter((r, i) => !isBotVisit(r.props) && !bursts.has(i));
  const seen = new Set<string>();
  const visits = humans.filter((r) => {
    const day = r.createdAt.toISOString().slice(0, 10);
    const fb = fbclidOf(r);
    const anon = str(p(r).anonId);
    if (!fb && !anon) return true;
    const key = fb ? `${day}|fb:${fb}` : `${day}|a:${anon}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { visits, bots: outside.length - humans.length, dropped: rows.length - visits.length };
}

export type PaymentEvent = { name: string; props: unknown; createdAt: Date };
const amountOf = (props: unknown): number => {
  const a = (props as { amountCents?: unknown } | null)?.amountCents;
  return typeof a === "number" ? a : 0;
};
/** Revenue-bearing payments: purchased (every checkout) + renewed; paid_converted only for history before `purchased` existed. */
export function revenuePayments<T extends PaymentEvent>(pays: readonly T[]): T[] {
  const p = pays.filter((x) => x.name === "purchased" || x.name === "renewed" || x.name === "paid_converted");
  return p.some((x) => x.name === "purchased") ? p.filter((x) => x.name !== "paid_converted") : p;
}
export function sumRevenueCents(pays: readonly PaymentEvent[]): number {
  return pays.reduce((t, p) => t + amountOf(p.props), 0);
}
export const ACQUISITION_CHANNELS = ["google_search", "bing_search", "ai_referral", "other_attributed", "unknown_direct"] as const;
export type AcquisitionChannel = typeof ACQUISITION_CHANNELS[number];
const AI_REFERRERS = new Set(["chatgpt.com", "chat.openai.com", "claude.ai", "perplexity.ai", "gemini.google.com", "copilot.microsoft.com"]);
const PAID_MEDIUM = /^(cpc|ppc|cpm|cpa|paid|paid[-_ ].*|display|retargeting)$/i;

export function classifyAcquisition(touch: FirstTouch | null | undefined): AcquisitionChannel {
  if (!touch) return "unknown_direct";
  const host = touch.referrer?.toLowerCase().replace(/^www\./, "");
  const source = touch.utm_source?.toLowerCase();
  if (touch.fbclid || META_SOURCES.has(source ?? "") || PAID_MEDIUM.test(touch.utm_medium ?? "")) return "other_attributed";
  if (host && AI_REFERRERS.has(host)) return "ai_referral";
  if (host && /^google\.(com|[a-z]{2}|(?:com|co)\.[a-z]{2})$/.test(host)) return "google_search";
  if (host === "bing.com") return "bing_search";
  if (host || source || touch.utm_campaign) return "other_attributed";
  return "unknown_direct";
}

export type AcquisitionEvent = PaymentEvent & { workspaceId: string };
export type AcquisitionRow = {
  channel: AcquisitionChannel;
  visits: number;
  signedUp: number;
  trialsStarted: number;
  firstPaidSubscriptions: number;
  oneOffBuyers: number;
};

export function firstPaidSubscriptions(events: readonly AcquisitionEvent[]): Map<string, Date> {
  const first = new Map<string, Date>();
  for (const event of events) {
    const mode = (event.props as { mode?: unknown } | null)?.mode;
    if (!(amountOf(event.props) > 0) || (event.name !== "paid_converted" && !(event.name === "purchased" && mode === "subscription"))) continue;
    const previous = first.get(event.workspaceId);
    if (!previous || event.createdAt < previous) first.set(event.workspaceId, event.createdAt);
  }
  return first;
}

export function acquisitionByChannel(
  visits: readonly VisitRow[],
  events: readonly AcquisitionEvent[],
  touches: ReadonlyMap<string, FirstTouch | null>,
  from: Date,
  to: Date,
): AcquisitionRow[] {
  const rows: AcquisitionRow[] = ACQUISITION_CHANNELS.map((channel) => ({ channel, visits: 0, signedUp: 0, trialsStarted: 0, firstPaidSubscriptions: 0, oneOffBuyers: 0 }));
  const byChannel = new Map(rows.map((row) => [row.channel, row]));
  const bucket = (id: string) => byChannel.get(classifyAcquisition(touches.get(id)))!;
  const inRange = (at: Date) => at >= from && at < to;
  for (const visit of visits) byChannel.get(classifyAcquisition(visit.touch))!.visits++;
  const ids = { signedUp: new Set<string>(), trialsStarted: new Set<string>(), oneOffBuyers: new Set<string>() };
  for (const event of events) {
    if (!inRange(event.createdAt)) continue;
    if (event.name === "signed_up") ids.signedUp.add(event.workspaceId);
    if (event.name === "trial_started") ids.trialsStarted.add(event.workspaceId);
    if (event.name === "purchased" && (event.props as { mode?: unknown } | null)?.mode === "payment" && amountOf(event.props) > 0) ids.oneOffBuyers.add(event.workspaceId);
  }
  for (const key of ["signedUp", "trialsStarted", "oneOffBuyers"] as const) for (const id of ids[key]) bucket(id)[key]++;
  for (const [id, at] of firstPaidSubscriptions(events)) if (inRange(at)) bucket(id).firstPaidSubscriptions++;
  return rows;
}

export type SignupRow = {
  workspaceId: string;
  touch: FirstTouch | null;
  signedUpAt: Date;
  trialFinished: boolean;
  firstPaidAt: Date | null;
  /** Subscription end (null = still on it); only meaningful when subscribed. */
  canceledAt: Date | null;
  subscribed: boolean;
  currentlyActive: boolean;
  revenueCents: number;
  /** Revenue within 30 days of sign-up, and provider cost (USD micros) in the same window. */
  revenue30dCents: number;
  cost30dMicros: number;
};

export type FunnelRow = {
  key: string;
  landed: number;
  engaged: number;
  signedUp: number;
  trialFinished: number;
  paid: number;
  active30d: number;
  /** Paid customers 30+ days past first payment: the denominator of active30d. */
  eligible30d: number;
  activeNow: number;
  revenueCents: number;
  grossProfit30dCents: number;
  rates: { signup: number | null; trial: number | null; paid: number | null; active30d: number | null };
};

const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);

/** Paid, 30+ days past first payment, and still subscribed then (canceled later or not at all). */
export function activeAt30d(r: SignupRow, now: Date): { eligible: boolean; active: boolean } {
  if (!r.firstPaidAt || !r.subscribed) return { eligible: false, active: false };
  const day30 = r.firstPaidAt.getTime() + 30 * DAY_MS;
  if (day30 > now.getTime()) return { eligible: false, active: false };
  return { eligible: true, active: !r.canceledAt || r.canceledAt.getTime() > day30 };
}

function emptyRow(key: string): FunnelRow {
  return { key, landed: 0, engaged: 0, signedUp: 0, trialFinished: 0, paid: 0, active30d: 0, eligible30d: 0, activeNow: 0, revenueCents: 0, grossProfit30dCents: 0, rates: { signup: null, trial: null, paid: null, active30d: null } };
}

function addSignup(row: FunnelRow, s: SignupRow, now: Date): void {
  row.signedUp += 1;
  if (s.trialFinished) row.trialFinished += 1;
  if (s.firstPaidAt) row.paid += 1;
  const a = activeAt30d(s, now);
  if (a.eligible) row.eligible30d += 1;
  if (a.active) row.active30d += 1;
  if (s.currentlyActive) row.activeNow += 1;
  row.revenueCents += s.revenueCents;
  row.grossProfit30dCents += s.revenue30dCents - Math.round(s.cost30dMicros / 1e4);
}

function finish(row: FunnelRow): FunnelRow {
  row.rates = { signup: ratio(row.signedUp, row.landed), trial: ratio(row.trialFinished, row.signedUp), paid: ratio(row.paid, row.trialFinished), active30d: ratio(row.active30d, row.eligible30d) };
  return row;
}

/** Funnel per source group, sorted by sign-ups then landings (desc), key asc for ties. */
export function funnelBySource(visits: readonly VisitRow[], signups: readonly SignupRow[], by: GroupBy, now: Date): FunnelRow[] {
  const rows = new Map<string, FunnelRow>();
  const get = (k: string) => rows.get(k) ?? rows.set(k, emptyRow(k)).get(k) ?? emptyRow(k);
  for (const v of visits) {
    const r = get(groupKey(classifyTouch(v.touch), by));
    r.landed += 1;
    if (v.engaged) r.engaged += 1;
  }
  for (const s of signups) addSignup(get(groupKey(classifyTouch(s.touch), by)), s, now);
  return [...rows.values()].map(finish).sort((a, b) => b.signedUp - a.signedUp || b.landed - a.landed || a.key.localeCompare(b.key));
}

export function funnelTotal(rows: readonly FunnelRow[]): FunnelRow {
  const t = emptyRow("Total");
  for (const r of rows) {
    t.landed += r.landed;
    t.engaged += r.engaged;
    t.signedUp += r.signedUp;
    t.trialFinished += r.trialFinished;
    t.paid += r.paid;
    t.active30d += r.active30d;
    t.eligible30d += r.eligible30d;
    t.activeNow += r.activeNow;
    t.revenueCents += r.revenueCents;
    t.grossProfit30dCents += r.grossProfit30dCents;
  }
  return finish(t);
}

/** Monday (UTC) of the week containing `d`, as YYYY-MM-DD. */
export function weekStart(d: Date): string {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/** Sign-up week cohorts (oldest first), each with the same funnel columns (landed = 0). */
export function cohortsByWeek(signups: readonly SignupRow[], now: Date): FunnelRow[] {
  const rows = new Map<string, FunnelRow>();
  for (const s of signups) {
    const k = weekStart(s.signedUpAt);
    const row = rows.get(k) ?? rows.set(k, emptyRow(k)).get(k) ?? emptyRow(k);
    addSignup(row, s, now);
  }
  return [...rows.values()].map(finish).sort((a, b) => a.key.localeCompare(b.key));
}

export type CampaignSpend = { campaignId: string; campaignName: string; spendCents: number; clicks: number; impressions: number };
export type CampaignEconomics = CampaignSpend & {
  signedUp: number;
  trialFinished: number;
  paid: number;
  grossProfit30dCents: number;
  cpcCents: number | null;
  costPerSignupCents: number | null;
  costPerTrialCents: number | null;
  cacCents: number | null;
  /** 30-day gross profit / spend (1 = paid back in 30 days); null without spend. */
  gp30ToCac: number | null;
};

const perUnit = (cents: number, n: number): number | null => (n > 0 ? Math.round(cents / n) : null);

/**
 * Join Meta spend to Meta-paid sign-ups by utm_campaign (matches campaign id or name, case-insensitive).
 * Campaigns with sign-ups but no spend row still appear (spend 0). Sorted by spend desc, name asc.
 */
export function campaignEconomics(spend: readonly CampaignSpend[], signups: readonly SignupRow[], now: Date): CampaignEconomics[] {
  const byKey = new Map<string, CampaignSpend>();
  for (const c of spend) {
    byKey.set(c.campaignId.toLowerCase(), c);
    byKey.set(c.campaignName.toLowerCase(), c);
  }
  const out = new Map<string, CampaignEconomics>();
  const row = (c: CampaignSpend) => out.get(c.campaignId) ?? out.set(c.campaignId, { ...c, signedUp: 0, trialFinished: 0, paid: 0, grossProfit30dCents: 0, cpcCents: null, costPerSignupCents: null, costPerTrialCents: null, cacCents: null, gp30ToCac: null }).get(c.campaignId);
  for (const c of spend) row(c);
  for (const s of signups) {
    const k = classifyTouch(s.touch);
    if (k.channel !== "meta_paid") continue;
    const c = byKey.get(k.campaign.toLowerCase()) ?? { campaignId: k.campaign, campaignName: k.campaign, spendCents: 0, clicks: 0, impressions: 0 };
    const r = row(c);
    if (!r) continue;
    const f = emptyRow("");
    addSignup(f, s, now);
    r.signedUp += f.signedUp;
    r.trialFinished += f.trialFinished;
    r.paid += f.paid;
    r.grossProfit30dCents += f.grossProfit30dCents;
  }
  return [...out.values()]
    .map((r) => ({
      ...r,
      cpcCents: perUnit(r.spendCents, r.clicks),
      costPerSignupCents: perUnit(r.spendCents, r.signedUp),
      costPerTrialCents: perUnit(r.spendCents, r.trialFinished),
      cacCents: perUnit(r.spendCents, r.paid),
      gp30ToCac: r.spendCents > 0 ? r.grossProfit30dCents / r.spendCents : null,
    }))
    .sort((a, b) => b.spendCents - a.spendCents || a.campaignName.localeCompare(b.campaignName));
}

export type AdSpend = { adId: string; adName: string; spendCents: number; impressions: number; linkClicks: number; ctr: number };
export type AdEconomics = AdSpend & { signedUp: number; trialFinished: number; paid: number; costPerSignupCents: number | null };

/**
 * Join Meta ad-level spend to Meta-paid sign-ups by utm_content (= ad id). Sign-ups whose ad isn't in `ads` are only
 * counted when `campaignId` matches their utm_campaign. Sorted by sign-ups, spend desc, then ad id.
 */
export function adEconomics(ads: readonly AdSpend[], signups: readonly SignupRow[], campaignId: string): AdEconomics[] {
  const out = new Map<string, AdEconomics>();
  for (const a of ads) out.set(a.adId, { ...a, signedUp: 0, trialFinished: 0, paid: 0, costPerSignupCents: null });
  for (const s of signups) {
    const k = classifyTouch(s.touch);
    if (k.channel !== "meta_paid" || k.content === "(none)") continue;
    let r = out.get(k.content);
    if (!r) {
      if (k.campaign !== campaignId) continue;
      r = { adId: k.content, adName: k.content, spendCents: 0, impressions: 0, linkClicks: 0, ctr: 0, signedUp: 0, trialFinished: 0, paid: 0, costPerSignupCents: null };
      out.set(k.content, r);
    }
    r.signedUp += 1;
    if (s.trialFinished) r.trialFinished += 1;
    if (s.firstPaidAt) r.paid += 1;
  }
  return [...out.values()]
    .map((r) => ({ ...r, costPerSignupCents: perUnit(r.spendCents, r.signedUp) }))
    .sort((a, b) => b.signedUp - a.signedUp || b.spendCents - a.spendCents || a.adId.localeCompare(b.adId));
}

// ---------------------------------------------------------------------------
// Ozzy Studio funnel (pure): signed up -> studio session -> message -> first render -> paywall/offer -> checkout -> paid.

/** Internal / test accounts never count (shared rule in src/lib/internal-email.ts). */
export function isFunnelTestEmail(email: string | null | undefined): boolean {
  return isInternalEmail(email);
}

export type StudioWorkspaceFacts = {
  workspaceId: string;
  sessionAt: Date | null;
  messageAt: Date | null;
  firstRenderAt: Date | null;
  paywallAt: Date | null;
  checkoutAt: Date | null;
  /** Payment times (purchased / paid_converted); paid counts only payments at/after the first render. */
  paymentsAt: readonly Date[];
};

export const STUDIO_FUNNEL_STEPS = [
  { key: "signedUp", label: "Signed up" },
  { key: "session", label: "Studio session" },
  { key: "message", label: "Message sent" },
  { key: "firstRender", label: "First render" },
  { key: "paywall", label: "Paywall / offer shown" },
  { key: "checkout", label: "Checkout" },
  { key: "paid", label: "Paid" },
] as const;
export type StudioFunnelStepKey = (typeof STUDIO_FUNNEL_STEPS)[number]["key"];
export type StudioFunnelStep = { key: StudioFunnelStepKey; label: string; count: number; fromPrev: number | null; fromStart: number | null };

/** Each step counts workspaces that reached it; % vs the previous step and vs sign-ups. */
export function studioFunnel(rows: readonly StudioWorkspaceFacts[]): StudioFunnelStep[] {
  const has: Record<StudioFunnelStepKey, (r: StudioWorkspaceFacts) => boolean> = {
    signedUp: () => true,
    session: (r) => !!r.sessionAt,
    message: (r) => !!r.messageAt,
    firstRender: (r) => !!r.firstRenderAt,
    paywall: (r) => !!r.paywallAt,
    checkout: (r) => !!r.checkoutAt,
    paid: (r) => !!r.firstRenderAt && r.paymentsAt.some((p) => p.getTime() >= (r.firstRenderAt as Date).getTime()),
  };
  const counts = STUDIO_FUNNEL_STEPS.map((s) => rows.filter(has[s.key]).length);
  const start = counts[0] ?? 0;
  return STUDIO_FUNNEL_STEPS.map((s, i) => {
    const count = counts[i] ?? 0;
    return { key: s.key, label: s.label, count, fromPrev: i === 0 ? null : ratio(count, counts[i - 1] ?? 0), fromStart: ratio(count, start) };
  });
}
