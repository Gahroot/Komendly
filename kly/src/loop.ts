// Kly tick orchestration. Every step is isolated (try/catch + log); ticks never overlap; all state that matters lives
// in Postgres (settings, arms, decisions, leads), so a restart just resumes. In-memory state is only for timing/health.
import { WARM_SOURCE } from "./adlib";
import { signalTick, type SignalRuntime } from "./signal-tick";
import { seasonalPriority } from "./seasonal";
import { activeNiches, audienceOf, ONLINE_SOURCES } from "./targets";
import type { Db } from "./db";
import { errMsg, log } from "./log";
import type { KlyAI } from "./ai";
import { codexWeeklyUsage } from "./ai";
import { governorTick } from "./governor";
import { rewriteStoreCopy } from "./store-rewrite";
import { pauseNextStep, readNotices, writeNotices } from "./notices";
import { chooseArm, ensureSeeds, pickArm, promoteAndRetire, refreshArmStats, seededRng, type Rng } from "./arms";
import { autoscaleTick, currentVolume, warmupCapacity } from "./autoscale";
import { syncConversions } from "./conversions";
import { findLeads, type FinderDeps, type Qualifier } from "./finder";
import { assignGiftTiming, OUTBOUND_GIFT_SOURCE, prebuiltWaiting, startHookAds, syncLeadAds, syncEncoreCosts } from "./hook";
import { pollDue, type AlertFn } from "./imap";
import { createMailRuntime, loadMailboxes, MAILDOSO_SYNC_EVERY_MS, type MailRuntime, type StoredMailbox } from "./mailboxes";
import { syncMaildoso } from "./maildoso";
import { domainHealthTick } from "./domains";
import { domainCapTick } from "./domain-caps";
import { pageText, qualifyLead } from "./qualify";
import { purgeStaleLeads } from "./retention";
import { outboundEnv, senderTick } from "./sender";
import { createHotRuntime, hotFollowupStep, type HotRuntime } from "./hot-followup";
import { strategistTick } from "./strategist";
import { socialTick } from "./social";
import { reelInsightsTick, reelsTick } from "./reels";
import { voiceTick } from "./voice";
import { warmupSecretOf, warmupTick } from "./warmup";
import { createVerifyRuntime, verifyEnabled, verifyTick, type VerifyRuntime } from "./verify";
import { createSourceRuntime, type SourceRuntime } from "./sources";
import { cycleDue, KLY_SYSTEMS, SYSTEM_EVENTS, type KlySystem } from "./growth";
import { systemEnabled } from "../../src/lib/growth/systems";
import { reviewGiftsCycle } from "./review-gifts";
import { refillCycle } from "./refill";
import { createNewBizRuntime, newBusinessCycle, type NewBizRuntime } from "./new-business";
import { dayStart, decide, getSettings, killSwitchReason, overBudget, upsertDaily, type KlySettingsRow } from "./settings";

export const TICK_MS = 60_000;
export const CODEX_USAGE_EVERY_MS = 15 * 60_000;
export const BUFFER_DAYS = 2;
/** Nov 21: 10 -> 25 (verified-only sending needs ~10 stored leads per checker-"valid" address). */
export const MAX_FIND_PER_TICK = 25;
export const MAX_GIFTS_PER_TICK = 5;
/** Cities tried per discovery tick (sources exhaust a niche|city quickly). */
export const CITIES_PER_DISCOVERY = 3;
/** Discovery stops starting new candidates after this, so sending/voice steps keep their cadence. */
export const DISCOVERY_DEADLINE_MS = 4 * 60_000;

// ---------------------------------------------------------------------------
// Pure decisions (unit-tested)

export interface GiftGate {
  dailyGiftCap: number;
  giftsToday: number;
  overBudget: boolean;
  codexPct: number | null;
  maxCodexWeeklyPct: number;
}

/** AI spend stop shared by discovery (qualification) and gift starts. Null = go. */
export function spendStop(g: Pick<GiftGate, "overBudget" | "codexPct" | "maxCodexWeeklyPct">): string | null {
  if (g.overBudget) return "monthly budget reached";
  if (g.codexPct !== null && g.codexPct >= g.maxCodexWeeklyPct) return `Codex weekly usage ${g.codexPct}% >= ${g.maxCodexWeeklyPct}%`;
  return null;
}

/** How many gifts may start this tick, and why not when 0. */
export function giftAllowance(g: GiftGate, perTick = MAX_GIFTS_PER_TICK): { allowed: number; reason: string | null } {
  const stop = spendStop(g);
  if (stop) return { allowed: 0, reason: stop };
  const left = Math.max(0, g.dailyGiftCap - g.giftsToday);
  if (left === 0) return { allowed: 0, reason: "daily gift cap reached" };
  return { allowed: Math.min(left, perTick), reason: null };
}

export const IDLE_GIFT_STOCK = 6;

/** Gifts that may still start given unsent gifted leads: ~bufferDays of volume when live, a small stock otherwise. */
export function giftHeadroom(sendingLive: boolean, dailyVolume: number, unsent: number, bufferDays = BUFFER_DAYS): number {
  return Math.max(0, (sendingLive ? dailyVolume * bufferDays : IDLE_GIFT_STOCK) - unsent);
}

// Surplus mode ("Sunday top-up"): in the last hours before the Codex weekly window resets, unused plan capacity is lost,
// so prebuilt-arm gifts are made further ahead. Still prebuilt-arm leads only, still stopped by spendStop.
export const SURPLUS_BUFFER_DAYS = 7;
export const SURPLUS_GIFTS_PER_TICK = 10;
export const SURPLUS_DEFAULTS = { windowHours: 24, maxPct: 60, giftCap: 300 };

/** Env knobs (read per call): KLY_SURPLUS=0 disables; KLY_SURPLUS_WINDOW_HOURS, KLY_SURPLUS_MAX_PCT, KLY_SURPLUS_GIFT_CAP. */
export function surplusConfig(env: NodeJS.ProcessEnv = process.env): { enabled: boolean; windowHours: number; maxPct: number; giftCap: number } {
  const num = (v: string | undefined, d: number) => {
    const n = Number(v);
    return v !== undefined && v.trim() !== "" && Number.isFinite(n) && n > 0 ? n : d;
  };
  return {
    enabled: env.KLY_SURPLUS !== "0",
    windowHours: num(env.KLY_SURPLUS_WINDOW_HOURS, SURPLUS_DEFAULTS.windowHours),
    maxPct: num(env.KLY_SURPLUS_MAX_PCT, SURPLUS_DEFAULTS.maxPct),
    giftCap: Math.floor(num(env.KLY_SURPLUS_GIFT_CAP, SURPLUS_DEFAULTS.giftCap)),
  };
}

/** True when the weekly reset is known, `now` is within `windowHours` before it, and usage is below `maxPct`. */
export function surplusMode(o: { pct: number | null; resetAt: Date | null; now: Date; windowHours?: number; maxPct?: number }): boolean {
  const windowHours = o.windowHours ?? SURPLUS_DEFAULTS.windowHours;
  const maxPct = o.maxPct ?? SURPLUS_DEFAULTS.maxPct;
  if (!o.resetAt || o.pct === null) return false;
  const left = o.resetAt.getTime() - o.now.getTime();
  return left > 0 && left <= windowHours * 3_600_000 && o.pct < maxPct;
}

/** Gift pacing for this tick: normal (BUFFER_DAYS, dailyGiftCap, MAX_GIFTS_PER_TICK) or surplus. */
export function giftPlan(surplus: boolean, dailyGiftCap: number, env: NodeJS.ProcessEnv = process.env): { bufferDays: number; dailyCap: number; perTick: number } {
  if (!surplus) return { bufferDays: BUFFER_DAYS, dailyCap: dailyGiftCap, perTick: MAX_GIFTS_PER_TICK };
  return { bufferDays: SURPLUS_BUFFER_DAYS, dailyCap: Math.max(dailyGiftCap, surplusConfig(env).giftCap), perTick: SURPLUS_GIFTS_PER_TICK };
}

/** Standing lead stock (Nov 16): discovery keeps at least this many sendable leads waiting even while today's volume
 * is small, so the jump when rented mailboxes go live (and each +30% domain step) never waits on discovery. */
export const LEAD_FLOOR = 5000;
/** Leads to discover now so the buffer holds ~BUFFER_DAYS of sending capacity (never below `floor`). */
export function discoveryNeed(dailyVolume: number, buffered: number, perTick = MAX_FIND_PER_TICK, floor = 0): number {
  return Math.max(0, Math.min(perTick, Math.max(dailyVolume * BUFFER_DAYS, floor) - buffered));
}

// ---------------------------------------------------------------------------

export interface LoopDeps {
  db: Db;
  ai: KlyAI | null;
  alert: AlertFn;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  rng?: Rng;
}

export interface LoopState {
  ticks: number;
  lastTickAt: Date | null;
  lastTickMs: number | null;
  lastImapAt: number;
  lastRetentionDay: string | null;
  codexPct: number | null;
  /** Codex weekly window reset time (from the same usage read as codexPct). */
  codexResetAt: Date | null;
  /** Surplus mode this tick (spare weekly Codex capacity before the reset; see surplusMode). */
  surplus: boolean;
  codexPctAt: number;
  lastStop: string | null;
  killSwitch: string | null;
  dailyVolume: number | null;
  /** Health alerts: KlyDecision pause rows up to this time were already emailed (null = start from boot). */
  alertedUntil: Date | null;
  errors: Array<{ step: string; error: string; at: string }>;
  /** Lead-source runtime: geocode cache, endpoint throttles, search-engine blocks (not persisted beyond blocks). */
  sources: SourceRuntime;
  /** Pooled SMTP transports + Maildoso sync timing (mailboxes.ts). */
  mail: MailRuntime;
  verify: VerifyRuntime;
  /** Hard-rule governor stop reason this tick (null = sending allowed). */
  governor?: string | null;
  /** Heartbeat line while the governor stops sending: "stopped: <why>; to resume: <exact step>". */
  governorStatus?: string | null;
  /** Mailboxes loaded last tick from every source (env Gmail boxes + DB-stored Maildoso boxes); undefined before the first tick. */
  mailboxCount?: number;
  /** Growth systems run by Kly (review_gifts, new_business): last cycle time + CT cursor. */
  growth: { lastAt: Partial<Record<KlySystem, number>>; newBiz: NewBizRuntime };
  /** Intent-signal scans (signal-tick.ts): last run times; both default OFF (env). */
  signals?: SignalRuntime;
  /** Hot follow-up (hot-followup.ts, default OFF): dry-run log dedupe + retry backoff. */
  hot?: HotRuntime;
}

export function newLoopState(): LoopState {
  return { ticks: 0, lastTickAt: null, lastTickMs: null, lastImapAt: 0, lastRetentionDay: null, codexPct: null, codexResetAt: null, surplus: false, codexPctAt: 0, lastStop: null, killSwitch: null, dailyVolume: null, alertedUntil: null, errors: [], sources: createSourceRuntime(), mail: createMailRuntime(), verify: createVerifyRuntime(), growth: { lastAt: {}, newBiz: createNewBizRuntime() } };
}

/** Kinds of KlyDecision that mean something stopped (a domain/mailbox paused, warm-up off, spend stop). */
export const ALERT_KINDS = ["pause", "budget"];
/** On boot, pause decisions older than this are not emailed again even if the saved cursor is older. */
export const ALERT_LOOKBACK_MS = 48 * 3_600_000;
/**
 * Email the founder (ADS_ALERT_EMAIL) every new pause decision, batched, each with its plain next step. The cursor
 * (alertedUntil) moves, and is saved in the DB, only after the email went out: a failed send throws and is retried next tick.
 */
export async function healthAlerts(db: Db, alert: AlertFn, state: Pick<LoopState, "alertedUntil">, now: Date): Promise<number> {
  if (!state.alertedUntil) {
    const saved = (await readNotices(db)).alertedUntil;
    const t = saved ? new Date(saved).getTime() : NaN;
    if (!Number.isFinite(t)) {
      state.alertedUntil = now;
      await writeNotices(db, { alertedUntil: now.toISOString() });
      return 0;
    }
    state.alertedUntil = new Date(Math.max(t, now.getTime() - ALERT_LOOKBACK_MS));
  }
  const rows = await db.klyDecision.findMany({ where: { kind: { in: ALERT_KINDS }, createdAt: { gt: state.alertedUntil, lte: now } }, orderBy: { createdAt: "asc" }, take: 50 });
  if (!rows.length) {
    state.alertedUntil = now;
    return 0;
  }
  const until = rows.length === 50 ? (rows[rows.length - 1] as (typeof rows)[number]).createdAt : now;
  const text = `${rows.map((r) => `- ${r.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC: ${r.summary}\n  Next step: ${pauseNextStep(r.summary)}`).join("\n")}\n\nDetails: https://www.komendly.com/admin/ads/outbound`;
  await alert(`Kly paused something (${rows.length})`, text);
  state.alertedUntil = until;
  await writeNotices(db, { alertedUntil: until.toISOString() });
  return rows.length;
}

/** Claim and process one pending OutboundRun (admin/CLI lead-finding request). */
export async function processRunRequest(db: Db, qualifyFor?: (niche: string) => Qualifier | undefined, minScore?: number, extra: Partial<FinderDeps> = {}): Promise<string | null> {
  const run = await db.outboundRun.findFirst({ where: { status: "pending" }, orderBy: { createdAt: "asc" } });
  if (!run) return null;
  const claimed = await db.outboundRun.updateMany({ where: { id: run.id, status: "pending" }, data: { status: "running" } });
  if (claimed.count !== 1) return null;
  try {
    const r = await findLeads({ ...extra, db, qualify: qualifyFor?.(run.niche), minScore }, { runId: run.id, niche: run.niche, cities: run.cities, count: run.count });
    await db.outboundRun.update({ where: { id: run.id }, data: { status: "done", found: r.created.length, result: { skipped: r.skipped } } });
    return run.id;
  } catch (e) {
    await db.outboundRun.update({ where: { id: run.id }, data: { status: "failed", result: { error: errMsg(e) } } });
    throw e;
  }
}

export function qualifierFor(ai: KlyAI | null, niche: string): Qualifier | undefined {
  if (!ai) return undefined;
  return async (p, html) => qualifyLead(ai.provider, { name: p.name, website: p.website, niche, city: p.city, homeText: pageText(html), audience: audienceOf(niche) });
}

/** Leads waiting to be sent: qualified found leads + ready ads not yet emailed. */
export async function leadBuffer(db: Db, voice = false): Promise<number> {
  // Only addresses that can still be mailed count: checker "valid", or not checked yet (catch_all/unknown never send).
  if (!voice) return db.outboundLead.count({ where: { step: 0, status: { in: ["found", "ad_made"] }, email: { not: "" }, OR: [{ emailCheck: "valid" }, { emailCheck: null }, { emailCheck: "retry" }] } });
  return db.outboundLead.count({ where: { step: 0, status: { in: ["found", "ad_made"] }, OR: [{ email: { not: "" } }, { phone: { not: null }, voiceStatus: null }] } });
}

/** Daily lead need: email capacity, or the call cap when voice calling is on (whichever is larger). */
export function supplyVolume(emailVolume: number, s: Pick<KlySettingsRow, "voiceEnabled" | "dailyCallCap">): number {
  return s.voiceEnabled ? Math.max(emailVolume, s.dailyCallCap) : emailVolume;
}

/** Per-tick discovery cap: KlySettings.discoveryPerTick when voice calling is on (1000+ phone leads/day), else 10. */
export function discoveryPerTick(s: Pick<KlySettingsRow, "voiceEnabled" | "discoveryPerTick">, env: NodeJS.ProcessEnv = process.env): number {
  // KLY_FIND_PER_TICK (operator override, 1..200): raise when the lead stock is deep but email-valid sends are discovery-bound.
  const o = Math.floor(Number(env.KLY_FIND_PER_TICK));
  if (Number.isFinite(o) && o >= 1) return Math.min(o, 200);
  return s.voiceEnabled ? Math.max(MAX_FIND_PER_TICK, s.discoveryPerTick) : MAX_FIND_PER_TICK;
}

/** Up to `n` distinct cities from the arm, random order. */
export function pickCities(cities: readonly string[], n: number, rng: Rng): string[] {
  const pool = [...cities];
  const out: string[] = [];
  while (pool.length && out.length < n) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0] as string);
  return out;
}

/**
 * The niche with the most unused adlib places that has a live segment arm, plus up to CITIES_PER_DISCOVERY of those
 * places' cities ("City, ST"). Null when none wait or no arm matches the niche.
 */
export async function adlibSegment(db: Db, rng: Rng, cachedArms?: Awaited<ReturnType<typeof db.klyArm.findMany>>): Promise<{ arm: Awaited<ReturnType<typeof chooseArm>> & object; cities: string[] } | null> {
  const [groups, arms] = await Promise.all([
    db.klyPlace.groupBy({ by: ["niche"], where: { ...WARM_SOURCE, usedAt: null }, _count: { _all: true } }),
    cachedArms ? Promise.resolve(cachedArms) : db.klyArm.findMany({ where: { dimension: "segment", status: { not: "retired" } } }),
  ]);
  if (!groups.length) return null;
  const byNiche = new Map<string, (typeof arms)[number]>();
  const active = new Set(activeNiches());
  for (const a of arms) {
    const n = (a.content as { niche?: string }).niche;
    if (n && active.has(n) && !byNiche.has(n)) byNiche.set(n, a);
  }
  // Niches inside a seasonal window (src/seasonal.ts) go first, then the biggest backlog.
  const now = new Date();
  const ranked = groups.filter((g) => byNiche.has(g.niche)).sort((a, b) => seasonalPriority(b.niche, now) - seasonalPriority(a.niche, now) || b._count._all - a._count._all || a.niche.localeCompare(b.niche));
  // Mostly the biggest backlog, sometimes the next ones, so one niche can't starve the rest.
  const pick = ranked[Math.min(ranked.length - 1, Math.floor(rng() * rng() * Math.min(ranked.length, 4)))];
  if (!pick) return null;
  const places = await db.klyPlace.findMany({ where: { ...WARM_SOURCE, usedAt: null, niche: pick.niche }, select: { city: true, state: true }, orderBy: [{ confidence: "desc" }, { id: "asc" }], take: 60 });
  const cities = pickCities([...new Set(places.map((p) => `${p.city}, ${p.state}`))], CITIES_PER_DISCOVERY, rng);
  return cities.length ? { arm: byNiche.get(pick.niche)!, cities } : null;
}

/** Bandit pick among live segment arms of the active niches (null when none is live yet). */
export async function activeSegmentArm(db: Db, rng: Rng, explorationPct: number, cachedArms?: Awaited<ReturnType<typeof db.klyArm.findMany>>): Promise<Awaited<ReturnType<typeof chooseArm>>> {
  const active = new Set(activeNiches());
  const raw = cachedArms ?? (await db.klyArm.findMany({ where: { dimension: "segment", status: { not: "retired" } } }));
  const arms = raw.filter((a) => active.has((a.content as { niche?: string } | null)?.niche ?? ""));
  return pickArm(arms, rng, explorationPct);
}

/** Back off repeated empty KlyPlace warm-source scans when no adlib/signal places wait (reset immediately if signalTick hits). */
export const WARM_EMPTY_BACKOFF_MS = 5 * 60_000;
const warmRetryAt = new WeakMap<SourceRuntime, number>();

export function clearWarmBackoff(rt: SourceRuntime): void {
  warmRetryAt.delete(rt);
}

/** Segment-arm driven discovery: pick a niche arm (and a few of its cities) and find up to `need` leads tagged with it. */
export async function discover(db: Db, ai: KlyAI | null, s: KlySettingsRow, need: number, rng: Rng, rt: SourceRuntime = createSourceRuntime()): Promise<{ segment: string | null; created: number }> {
  if (need <= 0) return { segment: null, created: 0 };
  // Warm leads first: while Meta Ad Library advertisers (KlyPlace source 'adlib') wait unused, discovery works their niche
  // in their own cities instead of the bandit's pick, so they are processed in days, not whenever their niche comes up.
  // Only the active audiences' niches (targets.ts ACTIVE_AUDIENCES: online sellers since 3 Dec 2026) are explored.
  const hasAdlib = s.sources.includes("adlib");
  const skipWarm = !hasAdlib || rt.now() < (warmRetryAt.get(rt) ?? 0);
  let warm: Awaited<ReturnType<typeof adlibSegment>> = null;
  let warmEmpty = hasAdlib && skipWarm;
  let cachedArms: Awaited<ReturnType<typeof db.klyArm.findMany>> | undefined;
  if (hasAdlib && !skipWarm) {
    try {
      cachedArms = await db.klyArm.findMany({ where: { dimension: "segment", status: { not: "retired" } } });
      warm = await adlibSegment(db, rng, cachedArms);
      warmEmpty = warm === null;
      if (warmEmpty) warmRetryAt.set(rt, rt.now() + WARM_EMPTY_BACKOFF_MS);
      else warmRetryAt.delete(rt);
    } catch {
      warm = null;
    }
  }
  const runnableSources = s.sources.filter((x) => !(warmEmpty && x === "adlib") && !(x === "codex_search" && (!ai || s.codexSearchPerTick <= 0)));
  if (!warm && !runnableSources.length) return { segment: null, created: 0 };
  const arm = warm?.arm ?? (await activeSegmentArm(db, rng, s.explorationPct, cachedArms));
  if (!arm) return { segment: null, created: 0 };
  const c = arm.content as { niche?: string; city?: string; cities?: string[] };
  const cities = warm ? warm.cities : c.cities?.length ? pickCities(c.cities, CITIES_PER_DISCOVERY, rng) : c.city ? [c.city] : [];
  if (!c.niche || !cities.length) return { segment: arm.key, created: 0 };
  // Online sellers have no city: only the sources that find them without one (Ad Library, Codex web search).
  const sources = audienceOf(c.niche) === "online" ? runnableSources.filter((x) => ONLINE_SOURCES.includes(x)) : runnableSources;
  if (!sources.length) return { segment: arm.key, created: 0 };
  const r = await findLeads(
    { db, qualify: qualifierFor(ai, c.niche), minScore: s.minLeadScore, allowPhoneOnly: s.voiceEnabled, sources, rt, ai, codexSearchCalls: s.codexSearchPerTick, deadlineMs: DISCOVERY_DEADLINE_MS },
    { runId: null, niche: c.niche, cities, count: need, armIds: [arm.id] },
  );
  log("info", "kly discovery", { segment: `${arm.key} in ${cities.join(" / ")}`, created: r.created.length, skipped: r.skipped });
  return { segment: arm.key, created: r.created.length };
}

async function step(state: LoopState, name: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    const error = errMsg(e);
    log("warn", `kly step failed: ${name}`, { error });
    state.errors.push({ step: name, error: error.slice(0, 300), at: new Date().toISOString() });
  }
}

/** One full cycle. Never throws. */
export async function runTick(d: LoopDeps, state: LoopState): Promise<void> {
  const env = d.env ?? process.env;
  const clock = d.now ?? (() => new Date());
  const now = clock();
  const started = Date.now();
  const rng = d.rng ?? seededRng(now.getTime() & 0xffffffff);
  const { db } = d;
  const cfg = outboundEnv(env);
  const provider = d.ai?.provider ?? null;
  state.errors = [];
  let s: KlySettingsRow;
  try {
    s = await getSettings(db);
  } catch (e) {
    state.errors.push({ step: "settings", error: errMsg(e), at: now.toISOString() });
    log("error", "kly settings unreadable", { error: errMsg(e) });
    return;
  }
  const [kill, boxes, brake] = await Promise.all([
    killSwitchReason(db, s).catch((e: unknown) => `kill switch unreadable: ${errMsg(e)}`),
    // Env Gmail boxes + DB-stored rented mailboxes (decrypted with ADS_TOKEN_KEY).
    loadMailboxes(db, env).catch((e: unknown) => (log("warn", "kly mailboxes unreadable", { error: errMsg(e) }), [] as StoredMailbox[])),
    // What can actually go out today: the autoscale brake, capped by the mailboxes' warm-up limits (no mailboxes: the brake).
    currentVolume(db, s).catch(() => s.dailySendCeiling),
    step(state, "seeds", () => ensureSeeds(db)),
  ]);
  state.killSwitch = kill;
  state.mailboxCount = boxes.length;
  const sendingLive = !kill && cfg.enabled && !cfg.dryRun && boxes.length > 0;
  const warm = sendingLive ? await warmupCapacity(db, boxes.map((m) => m.address), now).catch(() => brake) : brake;
  const volume = Math.max(1, Math.min(brake, warm));
  state.dailyVolume = volume;

  // Spend gates (budget + Codex weekly usage, the latter cached ~15 min).
  let stop: string | null = null;
  await step(state, "spend", async () => {
    if (d.ai && now.getTime() - state.codexPctAt >= CODEX_USAGE_EVERY_MS) {
      state.codexPctAt = now.getTime();
      const u = await codexWeeklyUsage(d.ai.auth).catch((e: unknown) => (log("warn", "kly codex usage unknown", { error: errMsg(e) }), undefined));
      if (u !== undefined) {
        state.codexPct = u?.pct ?? null;
        state.codexResetAt = u?.resetAt ?? null;
      }
    }
    const b = await overBudget(db, s, now);
    stop = spendStop({ overBudget: b.over, codexPct: state.codexPct, maxCodexWeeklyPct: s.maxCodexWeeklyPct });
    if (stop && stop !== state.lastStop) await decide(db, "budget", `Paused new gifts and discovery: ${stop}.`, { spentMicros: b.spentMicros.toString(), budgetMicros: b.budgetMicros.toString(), codexPct: state.codexPct });
    if (!stop && state.lastStop) await decide(db, "resume", `Resumed gifts and discovery (${state.lastStop} cleared).`);
    state.lastStop = stop;
    // Surplus mode: spare weekly Codex capacity in the last hours before the reset (never while a spend stop holds).
    const sc = surplusConfig(env);
    const surplus = sc.enabled && !stop && surplusMode({ pct: state.codexPct, resetAt: state.codexResetAt, now, windowHours: sc.windowHours, maxPct: sc.maxPct });
    if (surplus && !state.surplus) await decide(db, "surplus", `Surplus mode on: Codex weekly usage ${state.codexPct}% with the reset at ${state.codexResetAt?.toISOString()}; prebuilt gifts up to ${sc.giftCap}/day, ${SURPLUS_BUFFER_DAYS} days ahead.`, { surplus: true, codexPct: state.codexPct, resetAt: state.codexResetAt?.toISOString() ?? null, giftCap: sc.giftCap });
    if (!surplus && state.surplus) await decide(db, "surplus", `Surplus mode off (Codex weekly usage ${state.codexPct ?? "unknown"}%${stop ? `; ${stop}` : ""}).`, { surplus: false, codexPct: state.codexPct, resetAt: state.codexResetAt?.toISOString() ?? null });
    state.surplus = surplus;
  });

  if (!kill) {
    await step(state, "runs", () => processRunRequest(db, (n) => qualifierFor(d.ai, n), s.minLeadScore, { sources: s.sources, rt: state.sources, ai: d.ai, codexSearchCalls: s.codexSearchPerTick, allowPhoneOnly: s.voiceEnabled }));
    if (!stop) await step(state, "discovery", async () => discover(db, d.ai, s, discoveryNeed(supplyVolume(volume, s), await leadBuffer(db, s.voiceEnabled), discoveryPerTick(s), sendingLive ? LEAD_FLOOR : 0), rng, state.sources));
    await step(state, "gifts", async () => {
      const [giftsToday, unsent, waiting] = await Promise.all([
        // AI gift runs started today (on-click gift pages without a run yet cost nothing).
        db.adsGift.count({ where: { source: OUTBOUND_GIFT_SOURCE, runId: { not: null }, createdAt: { gte: dayStart(now) } } }),
        // Only make gifts a little ahead of what can actually be sent (no mailboxes yet -> a small ready stock).
        db.outboundLead.count({ where: { step: 0, giftId: { not: null }, status: { in: ["found", "ad_made", "queued"] } } }),
        // Timing first (free): on-click leads become sendable at once; prebuilt ones join the AI queue below.
        // Pre-made gifts are capped per day (dailyGiftCap); once a day's worth is queued, new leads go on-click so
        // sending at mailbox scale never waits on the gift queue.
        prebuiltWaiting(db),
      ]);
      // Surplus mode: a 7-day buffer and a higher daily cap (prebuilt-arm leads only; spendStop still applies).
      const plan = giftPlan(state.surplus, s.dailyGiftCap, env);
      const g = giftAllowance({ dailyGiftCap: plan.dailyCap, giftsToday, overBudget: stop === "monthly budget reached", codexPct: state.codexPct, maxCodexWeeklyPct: s.maxCodexWeeklyPct }, plan.perTick);
      const headroom = giftHeadroom(sendingLive, volume, unsent, plan.bufferDays);
      const t = await assignGiftTiming(db, { limit: Math.max(0, headroom - Math.min(waiting, plan.dailyCap)), senderName: cfg.senderName, minScore: s.minLeadScore, rng, explorationPct: s.explorationPct, forceOnClick: Boolean(stop) || waiting >= plan.dailyCap, env });
      if (t.onClick || t.prebuilt) log("info", "kly gift timing", t);
      const allowed = Math.min(g.allowed, headroom);
      if (allowed > 0) await startHookAds(db, { limit: allowed, senderName: cfg.senderName, minScore: s.minLeadScore, rng, explorationPct: s.explorationPct, env });
    });
  }
  await step(state, "gift sync", async () => {
    const r = await syncLeadAds({ db, provider, base: cfg.base, minQualityScore: s.minQualityScore, followUpDays: s.followUpDays, now: clock });
    if (r.made || r.rejected || r.retried || r.failed) log("info", "kly gifts", r);
  });
  await step(state, "encore costs", () => syncEncoreCosts(db, now));
  // Growth systems (own kill switch sys_<key> + cadence; they share Kly's sending capacity and every Kly gate).
  for (const key of KLY_SYSTEMS) {
    // Systems switched off since the last cycle start over when turned back on (no stale "already ran").
    const enabled = await systemEnabled(db, key).catch((e: unknown) => {
      log("warn", "kly system flag check failed", { key, error: errMsg(e) });
      return null;
    });
    if (enabled === null) continue;
    if (!enabled) {
      delete state.growth.lastAt[key];
      continue;
    }
    if (!cycleDue(key, state.growth.lastAt[key], now.getTime())) continue;
    await step(state, key, async () => {
      const since = new Date(state.growth.lastAt[key] ?? now.getTime() - 3_600_000);
      state.growth.lastAt[key] = now.getTime();
      const sent = await db.adsEvent.count({ where: { name: SYSTEM_EVENTS.sent, createdAt: { gt: since }, props: { path: ["system"], equals: key } } });
      const r = key === "review_gifts"
        ? await reviewGiftsCycle({ db, env, now, sendingLive, stop: kill ?? stop, minScore: s.minLeadScore }, sent)
        : await newBusinessCycle({ db, env, now, stop: kill ?? stop, minScore: s.minLeadScore, senderName: cfg.senderName, qualify: (n) => qualifierFor(d.ai, n) }, state.growth.newBiz, sent);
      if (r) log("info", `kly ${key}`, { ...r, sent });
    });
  }
  await step(state, "refill", () => refillCycle(db, now, d.alert));
  // Hard-rule governors (complaint, 2% bounces, 2,000 sends with no positive reply): any stop pauses all cold sending.
  // Fails closed: if the check itself errors, nothing is sent this tick.
  let governed: string | null = sendingLive ? "governor check failed" : null;
  let governorLine: string | null = sendingLive ? "stopped: the governor check failed, so nothing is sent (fails closed); to resume: read the 'kly step failed: governor' error in the kly Railway logs and fix it (usually the database)" : null;
  if (sendingLive) await step(state, "governor", async () => {
    const g = await governorTick(db, d.alert, now, env, (why) => rewriteStoreCopy(db, provider, now, why));
    governed = g?.reason ?? null;
    governorLine = g?.status ?? null;
  });
  state.governor = governed;
  state.governorStatus = governorLine;
  // Hot follow-up (default OFF: KLY_HOT_FOLLOWUP=1 / KLY_HOT_FOLLOWUP_DRY=1): ONE note to a lead who really looked at their gift ad.
  // Runs only while cold sending is live and refuses while the governor is tripped; before the sender so its sends count toward the same daily caps.
  if (sendingLive) {
    await step(state, "hot follow-up", async () => {
      state.hot ??= createHotRuntime();
      await hotFollowupStep({ db, env, now, boxes, transport: state.mail.pool.transport, warmup: s, rt: state.hot, governed });
    });
  }
  if (sendingLive && !governed) {
    await step(state, "sender", async () => {
      const sent = await senderTick({ db, provider, env, rng, dailyVolume: volume, followUpDays: s.followUpDays, maxSteps: s.maxSteps, explorationPct: s.explorationPct, now: clock, mailboxes: boxes, transport: state.mail.pool.transport, warmup: s, probeSecret: warmupSecretOf(env) || undefined, authFails: state.mail.smtpAuthFails });
      if (sent.some((x) => x.result.startsWith("smtp error") || x.result.startsWith("auth-paused"))) log("warn", "kly sender", { sent });
      else if (sent.some((x) => x.result.startsWith("sent") || x.result.startsWith("auto-paused"))) log("info", "kly sender", { sent });
    });
  }
  await step(state, "voice", async () => {
    const r = await voiceTick({
      db, settings: s, killSwitch: kill, sendingLive: sendingLive && !governed, env, now: clock, alert: d.alert,
      // Requested on a call: bypasses dailyGiftCap, still stopped by the monthly budget / Codex weekly cap.
      startGift: async (ids) => (kill || stop ? 0 : startHookAds(db, { limit: ids.length, leadIds: ids, senderName: cfg.senderName, minScore: 0, rng, explorationPct: s.explorationPct, env })),
    });
    if (r.push?.pushed || r.events || r.giftEmails || r.suppressed) log("info", "kly voice", { ...r });
  });
  // Inbound (bounces, complaints, unsubscribes, replies) is honoured even when the kill switch is on.
  // Each mailbox is polled every ~10-15 min on its own staggered slot, a few at a time (imap.ts pollDue).
  if (boxes.length && !cfg.dryRun) {
    await step(state, "imap", async () => {
      const r = await pollDue({ db, provider, alert: d.alert, autoReply: s.autoReply && sendingLive, cfg, transport: sendingLive ? state.mail.pool.transport : null, now: clock }, boxes, now, state.mail.imapFails);
      const busy = r.filter((x) => x.seen || x.error);
      if (busy.length) log(r.some((x) => x.error) ? "warn" : "info", "kly imap", { polled: r.length, busy });
    });
  }
  // Our own email checker: every address is checked at its mail server before its first email (kly/src/verify.ts).
  if (verifyEnabled(env)) {
    await step(state, "email check", async () => {
      const r = await verifyTick(db, state.verify, now);
      if (r) log("info", "kly email check", r);
    });
  }
  // Peer warm-up (own switch KlySettings.warmupEnabled; runs before OUTBOUND_ENABLED so mailboxes warm first).
  if (boxes.length && !cfg.dryRun) {
    await step(state, "warmup", async () => {
      const r = await warmupTick({ db, settings: s, boxes, transport: state.mail.pool.transport, now, rng, secret: warmupSecretOf(env), rt: state.mail.warmup });
      if (r.sent || r.failed || r.changed.length) log("info", "kly warm-up", r);
    });
  }
  await step(state, "maildoso sync", async () => {
    const token = env.MAILDOSO_API_TOKEN?.trim();
    if (token && now.getTime() - state.mail.lastMaildosoAt >= MAILDOSO_SYNC_EVERY_MS) {
      try {
        const res = await syncMaildoso(db, { token, tokenKey: env.ADS_TOKEN_KEY, now });
        state.mail.lastMaildosoAt = now.getTime();
        log("info", "kly maildoso sync", res);
      } catch (e) {
        state.mail.lastMaildosoAt = now.getTime() - MAILDOSO_SYNC_EVERY_MS + 15 * 60_000;
        throw e;
      }
    }
  });
  await step(state, "mailbox upkeep", async () => {
    try {
      const changed = await domainHealthTick(db, [...new Set(boxes.map((b) => b.domain))], now);
      if (changed.length) log("info", "kly domain health", { changed });
      const capped = await domainCapTick(db, boxes, now);
      if (capped.length) log("info", "kly domain caps", { capped });
    } finally {
      state.mail.pool.closeIdle(Date.now());
    }
  });
  await step(state, "conversions", async () => {
    await syncConversions(db, now);
    await refreshArmStats(db);
    await promoteAndRetire(db, now);
  });
  if (!kill) await step(state, "strategist", () => strategistTick(db, provider, now));
  // Ozzy's daily organic post to Komendly's own FB Page / IG (own switch KlySettings.socialEnabled + connected Page).
  if (s.socialEnabled) {
    // Reels first (own flag sys_reels, default off): they take the day's slot; the static post is the fallback.
    await step(state, "reels", async () => {
      const r = await reelsTick({ db, settings: s, env, now, alert: d.alert });
      if ("posted" in r && r.posted.length) log("info", "kly reels", r);
      const i = await reelInsightsTick({ db, settings: s, env, now });
      if ("measured" in i) log("info", "kly reels insights", i);
    });
    await step(state, "social", async () => {
      const r = await socialTick({ db, settings: s, provider, env, now });
      if ("posted" in r) log("info", "kly social", r);
    });
  }
  // Intent signals (default OFF: KLY_SIGNALS_ENABLED=1 / KLY_INTENT_ENABLED=1). Read-only public fetches; never sends.
  await step(state, "signals", async () => {
    state.signals ??= { siteAt: 0, intentAt: 0 };
    const r = await signalTick({ db, env, now, rt: state.signals });
    if (r.site?.hits) clearWarmBackoff(state.sources);
    if (r.site || r.intent) log("info", "kly signals", { ...r });
  });
  await step(state, "autoscale", async () => {
    state.dailyVolume = await autoscaleTick(db, s, now);
  });
  const day = dayStart(now).toISOString();
  if (state.lastRetentionDay !== day) {
    await step(state, "retention", async () => {
      const n = await purgeStaleLeads(db, now);
      if (n) log("info", "kly retention purge", { leads: n });
      state.lastRetentionDay = day;
    });
  }
  await step(state, "daily", () => upsertDaily(db, now));
  state.ticks++;
  await step(state, "health alerts", () => healthAlerts(db, d.alert, state, now));
  state.lastTickAt = now;
  state.lastTickMs = Date.now() - started;
}

/** Start the interval loop. Returns stop(), which waits for the running tick. */
export function startLoop(d: LoopDeps, state: LoopState = newLoopState(), everyMs = TICK_MS): { state: LoopState; stop: () => Promise<void> } {
  let stopped = false;
  let running: Promise<void> | null = null;
  const tick = () => {
    if (stopped || running) return;
    running = runTick(d, state)
      .catch((e: unknown) => log("error", "kly tick crashed", { error: errMsg(e) }))
      .finally(() => {
        running = null;
      });
  };
  const t = setInterval(tick, everyMs);
  tick();
  return {
    state,
    stop: async () => {
      stopped = true;
      clearInterval(t);
      if (running) await running;
      state.mail.pool.closeAll();
    },
  };
}
