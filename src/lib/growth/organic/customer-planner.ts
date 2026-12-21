// Customer organic planner (pure, no I/O). Picks what to post from (a) the customer's OWN sourced facts and creative and (b) MEASURED
// results only (paid ad performance, organic post insights), builds a calendar inside the owner's policy, and SKIPS when there is
// no evidence-backed idea (cadence is a ceiling, never a quota). Coordinates with paid: repurposes measured paid winners, never
// reuses a measured loser or a paused campaign's creative, and never posts the same creative twice close together.
// Captions are deterministic restatements of facts; the engine may have an AI polish them, but every caption goes through
// customer-guard.ts + the review gate before it can be scheduled.
import { type Channel, type Format, type Policy, itemIdempotencyKey } from "./customer-contracts";
import { touchesProhibited } from "./customer-guard";

export const MIN_IMPRESSIONS = 1000;
export const MIN_REACH = 100;
export const ASSET_COOLDOWN_DAYS = 14;
export const REPEAT_COOLDOWN_DAYS = 21;
export const MAX_FACT_CHARS = 300;

export interface PlannerAsset {
  adId: string;
  assetId: string;
  ratio: string;
  mime: string;
  storageKey: string;
  headline: string;
  body: string | null;
  cta: string | null;
}
export interface PaidAdPerf { adId: string; impressions: number; clicks: number; leads: number }
export interface OrganicMeasure { ideaKey: string; ideaKind: string; channel: Channel; reach: number; engagements: number }
export interface RecentItem { ideaKey: string; adId: string | null; scheduledFor: Date; status: string }
export interface PlannerBrief {
  businessName: string;
  services: string[];
  facts: string[];
  offer?: string;
  bookingUrl?: string;
  serviceArea?: string;
}
export interface PlannerInput {
  now: Date;
  workspaceId: string;
  brief: PlannerBrief;
  /** Facts extracted from the website (BrandProfile.facts claims). */
  websiteFacts: string[];
  /** Ready, QC-passed ads with a publishable asset (the existing creative pipeline). */
  assets: PlannerAsset[];
  paid: { paused: boolean; perf: PaidAdPerf[] };
  measures: OrganicMeasure[];
  recent: RecentItem[];
  policy: Policy;
  /** Channels the connection can really publish to right now (scopes + linked account). */
  publishable: Channel[];
  /** Reels are built on the existing publisher but not live-verified: off unless the operator turns them on. */
  allowReels: boolean;
}

export type IdeaKind = "paid_winner" | "fact" | "service" | "proven_repeat";
export interface PlannedIdea {
  ideaKey: string;
  ideaKind: IdeaKind;
  /** What the post says, one or two sentences from the customer's facts (the caption seed). */
  text: string;
  asset: PlannerAsset;
  format: Format;
  channels: Channel[];
  day: string; // local YYYY-MM-DD
  scheduledFor: Date;
  idempotencyKey: string;
  rationale: string;
  evidence: Record<string, unknown>;
  score: number;
}
export interface PlanResult {
  status: "planned" | "nothing_to_post";
  rationale: string;
  ideas: PlannedIdea[];
  skipped: Array<{ idea: string; reason: string }>;
}

// ---------- time ----------
/** ISO week label "2026-W50" (UTC date given). */
export function weekLabel(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  return `${y}-W${String(Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7)).padStart(2, "0")}`;
}
const DAY_FMTS = new Map<string, Intl.DateTimeFormat>();
const PARTS_FMTS = new Map<string, Intl.DateTimeFormat>();

function cachedFmt(cache: Map<string, Intl.DateTimeFormat>, tz: string, build: () => Intl.DateTimeFormat): Intl.DateTimeFormat {
  let fmt = cache.get(tz);
  if (!fmt) {
    fmt = build();
    if (cache.size >= 128) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(tz, fmt);
  }
  return fmt;
}

export function localDay(d: Date, tz: string): string {
  return cachedFmt(DAY_FMTS, tz, () => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })).format(d); // YYYY-MM-DD
}
/** UTC instant for local `day` (YYYY-MM-DD) at `hour`:00 in `tz` (DST-safe by iterating the offset). */
export function zonedToUtc(day: string, hour: number, tz: string): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const fmt = cachedFmt(PARTS_FMTS, tz, () => new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }));
  let guess = Date.UTC(y, m - 1, d, hour, 0, 0);
  for (let i = 0; i < 3; i++) {
    const parts = fmt.formatToParts(new Date(guess));
    const g = (t: string) => Number(parts.find((x) => x.type === t)?.value ?? 0);
    const seen = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"));
    const want = Date.UTC(y, m - 1, d, hour, 0);
    if (seen === want) break;
    guess += want - seen;
  }
  return new Date(guess);
}
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const ymdDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

// ---------- evidence ----------
const ctr = (p: PaidAdPerf) => (p.impressions > 0 ? p.clicks / p.impressions : 0);
export interface PaidVerdict { winners: Map<string, { ctr: number; impressions: number; leads: number }>; losers: Set<string> }
/** Measured paid winners / losers (only ads with >= MIN_IMPRESSIONS). Winner: CTR >= 1.1x the average of measured ads (>= 2 measured ads),
 *  or any lead with a single measured ad. Loser: CTR < 0.5x the average. Nothing is invented for ads with too little data. */
export function paidVerdict(perf: readonly PaidAdPerf[]): PaidVerdict {
  const byAd = new Map<string, PaidAdPerf>();
  for (const p of perf) {
    const cur = byAd.get(p.adId) ?? { adId: p.adId, impressions: 0, clicks: 0, leads: 0 };
    byAd.set(p.adId, { adId: p.adId, impressions: cur.impressions + p.impressions, clicks: cur.clicks + p.clicks, leads: cur.leads + p.leads });
  }
  const measured = [...byAd.values()].filter((p) => p.impressions >= MIN_IMPRESSIONS);
  const winners: PaidVerdict["winners"] = new Map();
  const losers = new Set<string>();
  if (measured.length >= 2) {
    const avg = measured.reduce((a, p) => a + ctr(p), 0) / measured.length;
    for (const p of measured) {
      if (avg > 0 && ctr(p) >= avg * 1.1) winners.set(p.adId, { ctr: ctr(p), impressions: p.impressions, leads: p.leads });
      else if (ctr(p) < avg * 0.5) losers.add(p.adId);
    }
  } else if (measured.length === 1 && measured[0]!.leads > 0) {
    const p = measured[0]!;
    winners.set(p.adId, { ctr: ctr(p), impressions: p.impressions, leads: p.leads });
  }
  return { winners, losers };
}

export interface TopicStat { ideaKey: string; ideaKind: string; rate: number; reach: number; posts: number }
/** Organic topic performance: engagements / reach per idea, only posts with >= MIN_REACH measured reach. A topic "performs" when it beats
 *  the median of the measured topics (needs >= 2 measured topics: with one there is nothing to compare against). */
export function topicStats(measures: readonly OrganicMeasure[]): { stats: TopicStat[]; performing: TopicStat[] } {
  const by = new Map<string, { kind: string; reach: number; eng: number; posts: number }>();
  for (const m of measures) {
    if (!(m.reach >= MIN_REACH)) continue;
    const cur = by.get(m.ideaKey) ?? { kind: m.ideaKind, reach: 0, eng: 0, posts: 0 };
    by.set(m.ideaKey, { kind: cur.kind, reach: cur.reach + m.reach, eng: cur.eng + Math.max(0, m.engagements), posts: cur.posts + 1 });
  }
  const stats = [...by.entries()].map(([ideaKey, v]) => ({ ideaKey, ideaKind: v.kind, rate: v.reach ? v.eng / v.reach : 0, reach: v.reach, posts: v.posts })).sort((a, b) => b.rate - a.rate);
  if (stats.length < 2) return { stats, performing: [] };
  const rates = stats.map((s) => s.rate).sort((a, b) => a - b);
  const median = rates[Math.floor(rates.length / 2)]!;
  return { stats, performing: stats.filter((s) => s.rate > median && s.rate > 0) };
}

/** Normalise Graph insight metrics to {reach, engagements}. Metric names are not verified against a live account: unknown names are ignored. */
export function normalizeMetrics(channel: Channel, m: Record<string, number>): { reach: number | null; engagements: number } {
  if (channel === "instagram") {
    const reach = m.reach ?? null;
    return { reach, engagements: (m.likes ?? 0) + (m.comments ?? 0) + (m.shares ?? 0) + (m.saved ?? 0) };
  }
  const reach = m.post_total_media_view_unique ?? m.post_impressions_unique ?? null;
  const eng = Object.entries(m).filter(([k]) => /click|reaction|comment|share|social_actions/.test(k)).reduce((a, [, v]) => a + (Number.isFinite(v) ? v : 0), 0);
  return { reach, engagements: eng };
}

// ---------- ideas ----------
const clip = (s: string, n = MAX_FACT_CHARS) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const ideaSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const isImage = (a: PlannerAsset) => /^image\/(png|jpeg)$/.test(a.mime) && (a.ratio === "1:1" || a.ratio === "4:5");
const isReel = (a: PlannerAsset) => a.mime === "video/mp4" && a.ratio === "9:16";

/** All facts the business may state (owner-confirmed brief first, then the website's). De-duplicated, clipped. */
export function allowedFacts(i: Pick<PlannerInput, "brief" | "websiteFacts">): string[] {
  const b = i.brief;
  const base = [...b.facts, ...(b.offer ? [b.offer] : []), ...(b.serviceArea ? [`We serve ${b.serviceArea}`] : []), ...b.services, ...i.websiteFacts].map((f) => clip(f.trim())).filter(Boolean);
  return [...new Set(base)];
}

/** Deterministic caption seed for an idea (restates the fact; adds nothing). */
export function ideaText(kind: IdeaKind, fact: string, brief: PlannerBrief, asset: PlannerAsset): string {
  if (kind === "paid_winner") return [asset.headline, asset.body].filter((x): x is string => Boolean(x && x.trim())).join("\n\n");
  if (kind === "service") return `${brief.businessName} offers ${fact}.`;
  return `${fact.replace(/[.]*$/, "")}.`;
}

export function trackedLink(url: string, channel: Channel, ideaKey: string): string {
  const u = new URL(url);
  if (!u.searchParams.has("utm_source")) u.searchParams.set("utm_source", channel);
  if (!u.searchParams.has("utm_medium")) u.searchParams.set("utm_medium", "organic");
  if (!u.searchParams.has("utm_campaign")) u.searchParams.set("utm_campaign", "ozzy-organic");
  if (!u.searchParams.has("utm_content")) u.searchParams.set("utm_content", ideaSlug(ideaKey));
  return u.toString();
}

/** Deterministic per-channel captions: the idea text, a link on Facebook only (the business's own booking URL). */
export function seedCaptions(idea: Pick<PlannedIdea, "text" | "ideaKey" | "channels">, brief: PlannerBrief): Partial<Record<Channel, string>> {
  const out: Partial<Record<Channel, string>> = {};
  for (const c of idea.channels) {
    const link = c === "facebook" && brief.bookingUrl ? `\n\n${trackedLink(brief.bookingUrl, c, idea.ideaKey)}` : "";
    out[c] = `${idea.text}${link}`.trim();
  }
  return out;
}

interface Candidate { key: string; kind: IdeaKind; fact: string; asset: PlannerAsset; score: number; rationale: string; evidence: Record<string, unknown> }

export function planWeek(i: PlannerInput): PlanResult {
  const skipped: PlanResult["skipped"] = [];
  const policy = i.policy;
  const none = (why: string): PlanResult => ({ status: "nothing_to_post", rationale: why, ideas: [], skipped });
  if (policy.paused) return none("Content is paused.");
  if (policy.channels.length === 0) return none("No channel is opted in.");
  const channels = policy.channels.filter((c) => i.publishable.includes(c));
  if (channels.length === 0) return none("None of the opted-in channels can publish yet (see the missing permissions).");
  if (policy.postsPerWeek <= 0) return none("Cadence is 0 posts a week.");
  const tz = policy.timezone;
  const today = localDay(i.now, tz);
  const weekEnd = addDays(today, ((7 - new Date(`${today}T00:00:00Z`).getUTCDay()) % 7)); // coming Sunday (or today)
  const days: string[] = [];
  for (let d = today; ymdDiff(weekEnd, d) >= 0; d = addDays(d, 1)) {
    if (zonedToUtc(d, policy.postHour, tz).getTime() - i.now.getTime() >= 2 * 3_600_000) days.push(d); // leave time to review
  }
  const week = weekLabel(zonedToUtc(today, 12, tz));
  const inWeek = i.recent.filter((r) => r.status !== "skipped" && weekLabel(r.scheduledFor) === week);
  const room = Math.max(0, policy.postsPerWeek - inWeek.length);
  if (room === 0) return none("This week's cadence is already planned.");
  const takenDays = new Set(inWeek.map((r) => localDay(r.scheduledFor, tz)));
  const freeDays = days.filter((d) => !takenDays.has(d));
  if (freeDays.length === 0) return none("No free day left this week.");

  const facts = allowedFacts(i);
  const verdict = paidVerdict(i.paid.perf);
  const topics = topicStats(i.measures);
  const usedKeys = new Map<string, Date>();
  const usedAds = new Map<string, Date>();
  for (const r of i.recent) {
    if (r.status === "skipped") continue;
    usedKeys.set(r.ideaKey, new Date(Math.max(usedKeys.get(r.ideaKey)?.getTime() ?? 0, r.scheduledFor.getTime())));
    if (r.adId) usedAds.set(r.adId, new Date(Math.max(usedAds.get(r.adId)?.getTime() ?? 0, r.scheduledFor.getTime())));
  }
  const daysSince = (d: Date | undefined) => (d ? (i.now.getTime() - d.getTime()) / 86_400_000 : Infinity);
  const usable = i.assets.filter((a) => (isImage(a) || (i.allowReels && isReel(a))));
  const assetOk = (a: PlannerAsset): string | null => {
    if (verdict.losers.has(a.adId)) return "its paid results are measured poor, so it is not reused";
    if (daysSince(usedAds.get(a.adId)) < ASSET_COOLDOWN_DAYS) return `this creative was used in the last ${ASSET_COOLDOWN_DAYS} days`;
    return null;
  };

  const cands: Candidate[] = [];
  // 1) measured organic topics that performed: say it again, with a cooldown.
  for (const t of topics.performing) {
    const m = /^(fact|service):(.+)$/.exec(t.ideaKey);
    if (!m || daysSince(usedKeys.get(t.ideaKey)) < REPEAT_COOLDOWN_DAYS) continue;
    const fact = facts.find((f) => `${m[1]}:${ideaSlug(f)}` === t.ideaKey);
    const asset = usable.find((a) => !assetOk(a));
    if (!fact || !asset) continue;
    cands.push({ key: `${t.ideaKey}:r${Math.floor(i.now.getTime() / (REPEAT_COOLDOWN_DAYS * 86_400_000))}`, kind: "proven_repeat", fact, asset, score: 300 + t.rate * 100,
      rationale: `This topic got ${(t.rate * 100).toFixed(1)}% engagement per person reached across ${t.posts} measured post(s), above your other topics. Repeating it after ${REPEAT_COOLDOWN_DAYS}+ days.`, evidence: { source: "organic_insights", rate: t.rate, reach: t.reach, posts: t.posts } });
  }
  // 2) measured paid winners, repurposed (never when the paid side is paused).
  if (!i.paid.paused) {
    for (const a of usable) {
      const w = verdict.winners.get(a.adId);
      const key = `ad:${a.adId}`;
      if (!w) continue;
      if (usedKeys.has(key)) { skipped.push({ idea: key, reason: "already posted organically" }); continue; }
      const why = assetOk(a);
      if (why) { skipped.push({ idea: key, reason: why }); continue; }
      cands.push({ key, kind: "paid_winner", fact: a.headline, asset: a, score: 200 + w.ctr * 1000, rationale: `This ad is one of your measured paid winners (${(w.ctr * 100).toFixed(2)}% click rate over ${w.impressions} impressions${w.leads ? `, ${w.leads} lead(s)` : ""}). Reusing the message organically.`, evidence: { source: "paid_performance", ctr: w.ctr, impressions: w.impressions, leads: w.leads } });
    }
  } else if (usable.length) skipped.push({ idea: "paid winners", reason: "paid campaign is paused: not promoting its creative organically" });
  // 3) sourced facts and services, one not yet posted, each paired with an unused creative. Sourced, not measured: labelled so.
  const unusedAssets = usable.filter((a) => !assetOk(a));
  let ai = 0;
  for (const kind of ["fact", "service"] as const) {
    for (const f of kind === "fact" ? [...i.brief.facts, ...(i.brief.offer ? [i.brief.offer] : []), ...i.websiteFacts].map((x) => clip(x.trim())).filter(Boolean) : i.brief.services.map((x) => clip(x.trim())).filter(Boolean)) {
      const key = `${kind}:${ideaSlug(f)}`;
      if (!ideaSlug(f) || usedKeys.has(key) || cands.some((c) => c.key === key)) continue;
      const asset = unusedAssets[ai % Math.max(1, unusedAssets.length)];
      if (!asset) { skipped.push({ idea: key, reason: "no unused creative to pair it with" }); continue; }
      ai++;
      cands.push({ key, kind, fact: f, asset, score: kind === "fact" ? 100 : 80, rationale: `${kind === "fact" ? "A fact from your confirmed business brief" : "One of your services from your confirmed brief"} that has not been posted yet. Sourced from you, not a measured result.`, evidence: { source: "brief", kind } });
    }
  }

  // Apply policy + guard-level exclusions, then pick up to `room` with distinct creatives, paid share <= half.
  const picked: Candidate[] = [];
  const maxPaid = Math.max(1, Math.ceil(room / 2));
  for (const c of cands.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))) {
    if (picked.length >= Math.min(room, freeDays.length)) break;
    const hit = touchesProhibited(`${c.fact} ${c.asset.headline} ${c.asset.body ?? ""}`, policy.prohibitedTopics);
    if (hit) { skipped.push({ idea: c.key, reason: `touches a prohibited topic: ${hit}` }); continue; }
    if (picked.some((p) => p.asset.adId === c.asset.adId)) { skipped.push({ idea: c.key, reason: "same creative already picked this week" }); continue; }
    if (c.kind === "paid_winner" && picked.filter((p) => p.kind === "paid_winner").length >= maxPaid) { skipped.push({ idea: c.key, reason: "paid-winner share for the week reached" }); continue; }
    picked.push(c);
  }
  if (picked.length === 0) return none(cands.length ? "Every candidate idea was excluded by your policy or the creative rules." : "No evidence-backed idea to post this week: no unposted brief fact or service with a creative to show, no measured winner. Skipping instead of filling the calendar.");

  // Spread evenly over the free days, never two on one day.
  const ideas: PlannedIdea[] = picked.map((c, n) => {
    const dayIdx = picked.length === 1 ? Math.floor((freeDays.length - 1) / 2) : Math.round((n * (freeDays.length - 1)) / (picked.length - 1));
    const day = freeDays[Math.min(freeDays.length - 1, dayIdx)]!;
    const format: Format = isReel(c.asset) ? "reel" : "image";
    return {
      ideaKey: c.key, ideaKind: c.kind, text: ideaText(c.kind, c.fact, i.brief, c.asset), asset: c.asset, format, channels, day,
      scheduledFor: zonedToUtc(day, policy.postHour, tz), idempotencyKey: itemIdempotencyKey(i.workspaceId, c.key, day), rationale: c.rationale, evidence: c.evidence, score: c.score,
    };
  });
  const measuredBasis = topics.stats.length || verdict.winners.size ? "using measured results where they exist" : "no measured results yet, so these come from your confirmed brief";
  return { status: "planned", rationale: `${ideas.length} of up to ${policy.postsPerWeek} posts planned for ${week} (${measuredBasis}).`, ideas, skipped };
}

// ---------- AI caption prompt (the engine calls the provider; output is always re-checked by the guard + review gate) ----------
export const CAPTION_JSON_SCHEMA = { type: "object", additionalProperties: false, required: ["caption"], properties: { caption: { type: "string" } } } as const;
export function captionPrompt(idea: Pick<PlannedIdea, "text" | "ideaKind">, channel: Channel, brief: PlannerBrief, facts: readonly string[], rules: { brandRules: readonly string[]; prohibitedTopics: readonly string[] }): { system: string; prompt: string } {
  return {
    system: [
      `You write one ${channel === "facebook" ? "Facebook Page" : "Instagram"} caption for the small business "${brief.businessName}", in its own voice.`,
      "Use ONLY the FACTS given. Never invent or imply a price, discount, offer, guarantee, number, year, credential, award, review, rating, customer name or result.",
      "Plain, warm, specific, under 450 characters. No hype, no exclamation chains, no promises of results. Do not add hashtags unless one is in the facts.",
      channel === "instagram" ? "No links, no URLs." : "Do not write any URL; one is added for you.",
      ...rules.brandRules.map((r) => `Owner rule: ${r}`),
      ...rules.prohibitedTopics.map((t) => `Never mention: ${t}`),
      'Reply as JSON: {"caption": string}.',
    ].join("\n"),
    prompt: `FACTS (the only allowed source):\n${facts.map((f) => `- ${f}`).join("\n") || "(none)"}\n\nPOST IDEA (rewrite it naturally, add nothing):\n${idea.text}`,
  };
}
