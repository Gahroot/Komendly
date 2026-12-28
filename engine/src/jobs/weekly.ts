// Weekly Drop scheduler + "Your new ads are ready" email (engine side). Pure rules: src/lib/ads/weekly-drop.ts.
// Restart/replica safe: per (workspace, ISO week) advisory lock + AdsEvent weekly_drop_started {week} recorded in the
// same transaction as the AdRun, so two ticks or two replicas can never create two drops for the same week.
// Kill switch: ADS_WEEKLY_DROP=0 (no new runs). Email: needs AdsFeatureFlag lifecycle_email + LIFECYCLE_EMAIL_SECRET,
// honours unsubscribes and test addresses like the lifecycle loop; LIFECYCLE_DRY_RUN=1 logs instead of sending.
import type { Prisma } from "@prisma/client";
import { isTestEmail } from "../../../src/lib/ads/lifecycle/select";
import { renderLifecycleHtml, renderLifecycleText, unsubscribeHeaders, type LifecycleEmailInput } from "../../../src/lib/ads/lifecycle/template";
import { signEmailToken } from "../../../src/lib/ads/lifecycle/tokens";
import { withUtm } from "../../../src/lib/ads/lifecycle/studio-drop";
import {
  isAdDepartment, WEEKLY_EMAIL_KIND, WEEKLY_EXTRACTION_MAX_AGE_MS, WEEKLY_KIND, WEEKLY_MOTION, WEEKLY_RATIOS, WEEKLY_STARTED, WEEKLY_STATICS,
  weeklyAttempts, weeklyAvoidList, weeklyAwarenessMix, weeklyDropDecision, weeklyDropEmailCopy, weeklyDropEnabled, weeklyDropFailedEmailCopy,
  weeklyEmailPath, weeklyEmailStage, weeklyFailState, weeklyRetryDue, type WeeklyRunState,
} from "../../../src/lib/ads/weekly-drop";
import {
  autopilotPlanPrompt, autopilotSettings, cleanFocus, EVIDENCE_FOCUS_DAYS, evidenceFocus, FOCUS_STEERED_KIND, steeredFocus, upcomingMoments, type EvidenceFocus,
} from "../../../src/lib/ads/autopilot";
import type { Db } from "../db";
import { startAutopilotVideo } from "./autopilot-video";
import { errMsg, log } from "../log";
import { enqueue, priorityFor } from "../queue/queue";
import { siteKey } from "./brand-history";
import { brandReextractReason } from "../../../src/lib/ads/brand-freshness";
import { WEEKLY_COST_CAP_MICROS, weeklyFirstTryMicros } from "./gift-policy";
import { bestAd, emailImg } from "../lifecycle/studio-drop";
import type { SendMail } from "../lifecycle/mail";
import { weeklyResultsParagraphs } from "../growth/meta-results";
import { learnedParagraphs } from "../customerintel/hook";

const MAX_PER_TICK = 20;
/** Hold the weekly email this long for the Autopilot video to finish (then send without it). */
const VIDEO_WAIT_MS = 3 * 3_600_000;
const LIFECYCLE_FLAG = "lifecycle_email";

export interface WeeklyDeps {
  db: Db;
  send: SendMail;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

export type WeeklyStart = { created: true; runId: string; week: string; trigger?: "auto_retry" | "owner" } | { created: false; week: string; reason: string };
type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

/** ISO weeks that already have a drop (or a recorded skip) for this workspace. */
async function weeksDone(db: Db, workspaceId: string): Promise<string[]> {
  const evs = await db.adsEvent.findMany({ where: { name: WEEKLY_STARTED, workspaceId }, select: { props: true } });
  return evs.flatMap((e) => {
    const w = (e.props as Record<string, unknown> | null)?.week;
    return typeof w === "string" ? [w] : [];
  });
}

/** Create this week's drop for one workspace (no-op if another tick/replica already did). `focus` = Autopilot focus, snapshotted on the run's event. */
export async function startWeeklyRun(db: Db, ws: { id: string; ownerId: string }, week: string, now: Date, focus: string | null = null, focusSource: "owner" | "evidence" | null = null): Promise<WeeklyStart> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`weekly:${ws.id}:${week}`}))`;
    const prior = await tx.adsEvent.findFirst({ where: { name: WEEKLY_STARTED, workspaceId: ws.id, props: { path: ["week"], equals: week } }, select: { id: true } });
    if (prior) return { created: false as const, week, reason: "already_this_week" };
    return createWeeklyRun(tx, ws, week, now, focus, focusSource, {});
  });
}

/** Run states (status + ready ads) for these weekly runs. */
async function runStates(db: Db | Tx, runIds: string[]): Promise<Record<string, WeeklyRunState>> {
  if (!runIds.length) return {};
  const [runs, ready] = await Promise.all([
    db.adRun.findMany({ where: { id: { in: runIds } }, select: { id: true, status: true } }),
    db.ad.groupBy({ by: ["runId"], where: { runId: { in: runIds }, status: "ready" }, _count: { _all: true } }),
  ]);
  return Object.fromEntries(runs.map((r) => [r.id, { status: r.status, ready: ready.find((x) => x.runId === r.id)?._count._all ?? 0 }]));
}

/**
 * A week whose drop finished with 0 ready ads gets another run: the owner's waiting "Try again" first, else one
 * automatic retry. Same advisory lock as startWeeklyRun, so ticks/replicas never make two. Reuses the week's focus.
 */
export async function retryWeeklyRun(db: Db, ws: { id: string; ownerId: string }, week: string, now: Date): Promise<WeeklyStart> {
  // Cheap check outside the lock first (most weeks have ads); the locked re-check below decides.
  const seen = weeklyAttempts(await db.adsEvent.findMany({ where: { name: WEEKLY_STARTED, workspaceId: ws.id, props: { path: ["week"], equals: week } }, select: { props: true } }), week);
  if (!weeklyRetryDue(seen, await runStates(db, seen.flatMap((a) => (a.runId ? [a.runId] : []))))) return { created: false as const, week, reason: "no_retry_due" };
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`weekly:${ws.id}:${week}`}))`;
    const rows = await tx.adsEvent.findMany({ where: { name: WEEKLY_STARTED, workspaceId: ws.id, props: { path: ["week"], equals: week } }, orderBy: { createdAt: "asc" }, select: { props: true } });
    const attempts = weeklyAttempts(rows, week);
    const runs = await runStates(tx, attempts.flatMap((a) => (a.runId ? [a.runId] : [])));
    const trigger = weeklyRetryDue(attempts, runs);
    if (!trigger) return { created: false as const, week, reason: "no_retry_due" };
    const first = (rows[0]?.props ?? {}) as Record<string, unknown>;
    const focus = typeof first.focus === "string" ? first.focus : null;
    const focusSource = first.focusSource === "owner" || first.focusSource === "evidence" ? first.focusSource : null;
    const retryOf = [...attempts].reverse().find((a) => a.runId)?.runId ?? null;
    const r = await createWeeklyRun(tx, ws, week, now, focus, focusSource, { trigger, retryOf });
    return r.created ? { ...r, trigger } : r;
  });
}

/** A prior run's extraction a weekly drop may reuse (pure): not a bot-wall crawl, and it has photos/logo to show. */
export function weeklyReusable(extraction: unknown, extractedAt: Date, now: Date): boolean {
  const ex = (extraction ?? {}) as { url?: unknown; logoKey?: unknown; assets?: unknown; audience?: unknown; mainOffer?: unknown };
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return brandReextractReason({ url: str(ex.url), logoKey: str(ex.logoKey), assets: ex.assets, audience: str(ex.audience), mainOffer: str(ex.mainOffer), updatedAt: extractedAt }, now) === null;
}

async function createWeeklyRun(tx: Tx, ws: { id: string; ownerId: string }, week: string, now: Date, focus: string | null, focusSource: "owner" | "evidence" | null, extra: Record<string, unknown>): Promise<WeeklyStart> {
  // The brand they used most recently: latest own run with an extraction + brand profile.
  const src = await tx.adRun.findFirst({
    where: { workspaceId: ws.id, kind: { notIn: ["gift"] }, extraction: { not: { equals: null } } as Prisma.JsonNullableFilter<"AdRun">, brandProfileId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { url: true, extraction: true, brandProfileId: true, goal: true, resolvedGoal: true, createdAt: true },
  });
  // No brand yet: nothing recorded, retried next tick (the drop arrives once they've made their first run).
  if (!src?.brandProfileId) return { created: false as const, week, reason: "no_brand" };
  if (weeklyFirstTryMicros() > WEEKLY_COST_CAP_MICROS) {
    if (extra.trigger) return { created: false as const, week, reason: "over_cost_cap" };
    await tx.adsEvent.create({ data: { name: WEEKLY_STARTED, workspaceId: ws.id, userId: ws.ownerId, props: { week, skipped: "over cost cap" } } });
    return { created: false as const, week, reason: "over_cost_cap" };
  }
  const priorDrops = await tx.adRun.count({ where: { workspaceId: ws.id, kind: WEEKLY_KIND } });
  // Stale, blocked (bot-wall crawl) or image-less extractions are re-crawled instead of reused.
  const fresh = now.getTime() - src.createdAt.getTime() <= WEEKLY_EXTRACTION_MAX_AGE_MS && weeklyReusable(src.extraction, src.createdAt, now);
  const run = await tx.adRun.create({
    data: {
      workspaceId: ws.id,
      userId: ws.ownerId,
      brandProfileId: src.brandProfileId,
      url: src.url,
      goal: src.goal,
      resolvedGoal: src.resolvedGoal,
      kind: WEEKLY_KIND,
      isTrial: false,
      staticCount: WEEKLY_STATICS,
      motionCount: WEEKLY_MOTION,
      creditsReserved: 0,
      ratios: [...WEEKLY_RATIOS],
      awarenessMix: weeklyAwarenessMix(priorDrops),
      // Fresh extraction: straight to queued (the confirm sweeper enqueues the plan job). Stale: re-extract (auto-confirms).
      ...(fresh ? { status: "queued" as const, confirmedAt: now, extraction: src.extraction as Prisma.InputJsonValue } : { status: "extracting" as const }),
    },
    select: { id: true },
  });
  if (!fresh) await enqueue(tx, { type: "extract", runId: run.id, workspaceId: ws.id, priority: priorityFor(false), payload: { url: src.url } });
  await tx.adsEvent.create({ data: { name: WEEKLY_STARTED, workspaceId: ws.id, userId: ws.ownerId, runId: run.id, props: { week, runId: run.id, reextract: !fresh, ...extra, ...(focus ? { focus, ...(focusSource ? { focusSource } : {}) } : {}) } } });
  return { created: true as const, runId: run.id, week };
}

/**
 * Learning loop (prd.md R5): the winner ad (>= 3 leads, lowest cost per lead) over the last 28 days of stored Meta results
 * (AdPerformanceDay, filled for team workspaces), joined to its Komendly ad's angle. null = no winner, no steering.
 */
export async function loadEvidenceFocus(db: Db, workspaceId: string, now: Date): Promise<EvidenceFocus | null> {
  const since = new Date(now.getTime() - EVIDENCE_FOCUS_DAYS * 86_400_000).toISOString().slice(0, 10);
  const days = await db.adPerformanceDay.findMany({ where: { workspaceId, day: { gte: since } }, select: { metaAdId: true, adId: true, spendMinor: true, impressions: true, clicks: true, leads: true } });
  if (!days.some((d) => d.leads > 0)) return null;
  const ids = [...new Set(days.flatMap((d) => (d.adId ? [d.adId] : [])))];
  const ads = ids.length ? await db.ad.findMany({ where: { id: { in: ids }, workspaceId }, select: { id: true, angle: true, hook: true } }) : [];
  return evidenceFocus(days, ads);
}

/** Record the steering as Creative Studio work (one per workspace + week; a retried tick is a no-op). */
async function recordFocusSteered(db: Db, workspaceId: string, week: string, e: EvidenceFocus): Promise<void> {
  await db.marketingAction.createMany({
    data: [{
      workspaceId, role: "creative", kind: FOCUS_STEERED_KIND,
      summary: `Steered this week's new ads toward your cheapest-lead ad: ${e.angle}`.slice(0, 300),
      evidence: { metaAdId: e.metaAdId, adId: e.adId, leads: e.leads, spendMinor: e.spendMinor, cplMinor: e.cplMinor, windowDays: EVIDENCE_FOCUS_DAYS, week },
      metaObjectId: e.metaAdId,
      dedupeKey: `focus_steered:${workspaceId}:${week}`,
    }],
    skipDuplicates: true,
  });
}

/** One scheduling pass over every Ad Department / Agency workspace with Autopilot on (missing settings row = on). */
export async function weeklyScheduleTick(deps: WeeklyDeps): Promise<WeeklyStart[]> {
  const env = deps.env ?? process.env;
  if (!weeklyDropEnabled(env)) return [];
  const now = deps.now?.() ?? new Date();
  const wss = await deps.db.adsWorkspace.findMany({
    where: { adsPlan: { in: ["ad_department", "autopilot", "agency"] }, subscriptionStatus: { in: ["active", "trialing", "past_due"] }, suspendedAt: null },
    orderBy: { id: "asc" },
    select: { id: true, ownerId: true, adsPlan: true, subscriptionStatus: true, suspendedAt: true, autopilot: { select: { enabled: true, focus: true, dayOfWeek: true, hour: true, timezone: true, includeVideo: true } } },
  });
  const wsIds = wss.map((w) => w.id);
  const doneByWs = new Map<string, string[]>();
  if (wsIds.length && typeof deps.db.adsEvent.findMany === "function") {
    const evs = await deps.db.adsEvent.findMany({ where: { name: WEEKLY_STARTED, workspaceId: { in: wsIds } }, select: { workspaceId: true, props: true } });
    for (const e of evs) {
      if (!e.workspaceId) continue;
      const w = (e.props as Record<string, unknown> | null)?.week;
      if (typeof w !== "string") continue;
      const arr = doneByWs.get(e.workspaceId);
      if (arr) arr.push(w);
      else doneByWs.set(e.workspaceId, [w]);
    }
  }
  const out: WeeklyStart[] = [];
  for (const ws of wss) {
    if (out.filter((r) => r.created).length >= MAX_PER_TICK) break;
    const ap = autopilotSettings(ws.autopilot);
    const wsWeeks = doneByWs.has(ws.id) || typeof deps.db.adsEvent.findMany === "function" ? doneByWs.get(ws.id) ?? [] : await weeksDone(deps.db, ws.id);
    // Time zone: Autopilot setting, else US Eastern.
    const d = weeklyDropDecision({ now, tz: ap.timezone, enabled: ap.enabled, subscribed: isAdDepartment(ws), weeksDone: wsWeeks, dayOfWeek: ap.dayOfWeek, hour: ap.hour });
    if (!d.due && d.reason === "already_this_week") {
      // This week's drop failed with 0 ready ads: one automatic retry, or the owner's "Try again".
      const r = await retryWeeklyRun(deps.db, ws, d.week, now).catch((e: unknown) => {
        log("warn", "weekly drop retry failed", { workspaceId: ws.id, week: d.week, error: errMsg(e) });
        return null;
      });
      if (r?.created) {
        log("info", "weekly drop retried", { workspaceId: ws.id, runId: r.runId, week: r.week, trigger: r.trigger });
        out.push(r);
      }
      continue;
    }
    if (!d.due) continue;
    // Owner focus always wins; without one, steer by evidence (winner ad), else no focus at all.
    const evidence = ap.focus ? null : await loadEvidenceFocus(deps.db, ws.id, now).catch((e: unknown) => {
      log("warn", "evidence focus failed", { workspaceId: ws.id, error: errMsg(e) });
      return null;
    });
    const steer = steeredFocus(ap.focus, evidence);
    const r = await startWeeklyRun(deps.db, ws, d.week, now, steer.focus, steer.source);
    if (r.created) {
      log("info", "weekly drop created", { workspaceId: ws.id, runId: r.runId, week: r.week, reason: d.reason, focusSource: steer.source });
      if (steer.source === "evidence" && evidence) {
        await recordFocusSteered(deps.db, ws.id, r.week, evidence).catch((e: unknown) => log("warn", "focus_steered not recorded", { workspaceId: ws.id, error: errMsg(e) }));
      }
      if (ap.includeVideo) {
        const v = await startAutopilotVideo(deps.db, ws, { week: r.week, focus: steer.focus, tz: ap.timezone, now }).catch((e: unknown) => {
          log("warn", "autopilot video not started", { workspaceId: ws.id, week: r.week, error: errMsg(e) });
          return null;
        });
        if (v?.created) log("info", "autopilot video queued", { workspaceId: ws.id, sessionId: v.sessionId, week: r.week });
      }
    }
    out.push(r);
  }
  return out;
}

/** The Autopilot focus snapshotted on this run's weekly_drop_started event (null = none). */
async function runFocus(db: Db, runId: string): Promise<string | null> {
  const ev = await db.adsEvent.findFirst({ where: { name: WEEKLY_STARTED, runId }, select: { props: true } });
  const f = (ev?.props as Record<string, unknown> | null)?.focus;
  return typeof f === "string" ? cleanFocus(f) : null;
}

/** Planner block for weekly runs: Autopilot focus + upcoming US dates, then earlier headlines/angles never to be repeated. */
export async function weeklyAvoidPrompt(db: Db, run: { id: string; workspaceId: string; url: string; createdAt: Date }): Promise<string> {
  const tz = (await db.adsAutopilot.findUnique({ where: { workspaceId: run.workspaceId }, select: { timezone: true } }))?.timezone ?? null;
  const steer = autopilotPlanPrompt({ focus: await runFocus(db, run.id), moments: upcomingMoments(run.createdAt, tz) });
  const avoid = await weeklyAvoidBlock(db, run);
  return [steer, avoid].filter(Boolean).join("\n\n");
}

async function weeklyAvoidBlock(db: Db, run: { id: string; workspaceId: string; url: string; createdAt: Date }): Promise<string> {
  const site = siteKey(run.url);
  const runs = await db.adRun.findMany({ where: { workspaceId: run.workspaceId, id: { not: run.id }, kind: { not: "gift" }, createdAt: { lt: run.createdAt } }, orderBy: { createdAt: "desc" }, take: 30, select: { id: true, url: true } });
  const ids = runs.filter((r) => siteKey(r.url) === site).slice(0, 8).map((r) => r.id);
  if (!ids.length) return "";
  const ads = await db.ad.findMany({ where: { runId: { in: ids }, status: "ready" }, orderBy: { createdAt: "desc" }, take: 120, select: { headline: true, angle: true } });
  const avoid = weeklyAvoidList(ads);
  return avoid.length ? `WEEKLY DROP: this customer already has these ads (angle | headline). Every new ad must take a different buyer moment and angle, and never reuse or lightly reword these headlines:\n${avoid.map((a) => `- ${a}`).join("\n")}` : "";
}

export interface WeeklyEmailResult { runId: string; userId: string; status: "sent" | "dry_run" | "skipped" | "failed"; detail?: string }

/** Email each finished weekly run once (AdsEvent email_sent {kind: weekly_drop, runId} claimed before sending). */
export async function weeklyEmailTick(deps: WeeklyDeps): Promise<WeeklyEmailResult[]> {
  const env = deps.env ?? process.env;
  const flag = await deps.db.adsFeatureFlag.findUnique({ where: { key: LIFECYCLE_FLAG } });
  const secret = env.LIFECYCLE_EMAIL_SECRET ?? "";
  if (!flag?.enabled || !secret) return [];
  const now = deps.now?.() ?? new Date();
  const dryRun = env.LIFECYCLE_DRY_RUN === "1";
  const base = (env.LIFECYCLE_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "");
  const runs = await deps.db.adRun.findMany({
    where: { kind: WEEKLY_KIND, status: { in: ["completed", "partial"] }, completedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
    orderBy: { completedAt: "asc" },
    take: 100,
    select: { id: true, userId: true, workspaceId: true, brandProfileId: true, createdAt: true, completedAt: true, user: { select: { email: true, name: true } } },
  });
  const runIds = runs.map((r) => r.id);
  const userIds = [...new Set(runs.map((r) => r.userId))];
  const [sentEvents, unsubEvents, startedEvents] = runIds.length && typeof deps.db.adsEvent.findMany === "function"
    ? await Promise.all([
        deps.db.adsEvent.findMany({ where: { name: "email_sent", runId: { in: runIds }, props: { path: ["kind"], equals: WEEKLY_EMAIL_KIND } }, select: { runId: true } }),
        deps.db.adsEvent.findMany({ where: { name: "email_unsubscribed", userId: { in: userIds } }, select: { userId: true } }),
        deps.db.adsEvent.findMany({ where: { name: WEEKLY_STARTED, runId: { in: runIds } }, select: { runId: true, props: true } }),
      ])
    : [[], [], []];
  const sentRunIds = new Set(sentEvents.map((e) => e.runId).filter((id): id is string => Boolean(id)));
  const unsubUserIds = new Set(unsubEvents.map((e) => e.userId).filter((id): id is string => Boolean(id)));
  const startedByRun = new Map<string, Record<string, unknown>>();
  for (const e of startedEvents) {
    if (e.runId && !startedByRun.has(e.runId)) startedByRun.set(e.runId, (e.props as Record<string, unknown> | null) ?? {});
  }
  const hasBatch = typeof deps.db.adsEvent.findMany === "function";
  const out: WeeklyEmailResult[] = [];
  for (const r of runs) {
    if (out.length >= MAX_PER_TICK) break;
    const sent = hasBatch ? sentRunIds.has(r.id) : Boolean(await deps.db.adsEvent.findFirst({ where: { name: "email_sent", runId: r.id, props: { path: ["kind"], equals: WEEKLY_EMAIL_KIND } }, select: { id: true } }));
    if (sent) continue;
    const unsub = hasBatch ? unsubUserIds.has(r.userId) : Boolean(await deps.db.adsEvent.findFirst({ where: { name: "email_unsubscribed", userId: r.userId }, select: { id: true } }));
    if (unsub || isTestEmail(r.user.email, env.LIFECYCLE_EXCLUDE)) continue;
    const ready = await deps.db.ad.count({ where: { runId: r.id, status: "ready" } });
    if (ready === 0) continue;
    const best = await bestAd(deps.db, r.id, now);
    // Only mention what was delivered: the focus this run used, the video only if this week's one is finished.
    const sp = hasBatch ? startedByRun.get(r.id) ?? {} : (((await deps.db.adsEvent.findFirst({ where: { name: WEEKLY_STARTED, runId: r.id }, select: { props: true } }))?.props as Record<string, unknown> | null) ?? {});
    const week = typeof sp.week === "string" ? sp.week : null;
    const videoReady = week ? (await deps.db.studioRender.count({ where: { workspaceId: r.workspaceId, session: { autopilotWeek: week } } })) > 0 : false;
    // The weekly video is still being made: hold the email (up to VIDEO_WAIT_MS after the ads) so it can mention both.
    if (!videoReady && week && r.completedAt && now.getTime() - r.completedAt.getTime() < VIDEO_WAIT_MS) {
      const busy = await deps.db.studioSession.count({ where: { workspaceId: r.workspaceId, autopilotWeek: week, status: { in: ["queued", "working"] } } });
      if (busy > 0) continue;
    }
    // First drop, or last week's drop not downloaded: lead with "download one and post it" + the guide. The swap only after a download.
    const prior = await deps.db.adRun.findFirst({ where: { workspaceId: r.workspaceId, kind: WEEKLY_KIND, status: { in: ["completed", "partial"] }, createdAt: { lt: r.createdAt }, id: { not: r.id } }, orderBy: { createdAt: "desc" }, select: { id: true } });
    const priorDownloads = prior ? await deps.db.adsEvent.count({ where: { name: "export_downloaded", workspaceId: r.workspaceId, runId: prior.id } }) : 0;
    const stage = weeklyEmailStage({ priorDrops: prior ? 1 : 0, lastWeekDownloaded: priorDownloads > 0 });
    const copy = weeklyDropEmailCopy({ firstName: r.user.name?.trim().split(/\s+/)[0] ?? null, brandName: best.brandName, ready, focus: typeof sp.focus === "string" ? sp.focus : null, videoReady, stage });
    const path = withUtm(weeklyEmailPath(r.id, stage), WEEKLY_EMAIL_KIND);
    const href = env.LIFECYCLE_CLICK_TRACKING === "1" ? `${base}/api/ads/email-click/${signEmailToken({ p: "click", u: r.userId, k: WEEKLY_EMAIL_KIND, l: path }, secret)}` : `${base}${path}`;
    const unsubscribeUrl = `${base}/api/ads/email-unsubscribe?t=${signEmailToken({ p: "unsub", u: r.userId }, secret)}`;
    const input: LifecycleEmailInput = {
      appUrl: base,
      subject: copy.subject,
      preheader: copy.preheader,
      paragraphs: [...copy.paragraphs, ...(await weeklyResultsParagraphs(deps.db, r.workspaceId, week)), ...(await learnedParagraphs(deps.db, r.workspaceId, r.brandProfileId ?? null, now))],
      cta: { label: copy.ctaLabel, href },
      hero: best.assetId ? { src: emailImg(base, secret, best.assetId, best.expiresAt, now), alt: best.alt, href, caption: "", locked: false, position: "top" } : undefined,
      unsubscribeUrl,
    };
    if (dryRun) {
      log("info", "weekly drop email (dry run)", { runId: r.id, text: renderLifecycleText(input) });
      out.push({ runId: r.id, userId: r.userId, status: "dry_run" });
      continue;
    }
    const claim = await deps.db.adsEvent.create({ data: { name: "email_sent", userId: r.userId, workspaceId: r.workspaceId, runId: r.id, props: { kind: WEEKLY_EMAIL_KIND, subject: copy.subject, source: "fixed" } } });
    try {
      await deps.send({ to: r.user.email, subject: copy.subject, text: renderLifecycleText(input), html: renderLifecycleHtml(input), headers: unsubscribeHeaders(unsubscribeUrl) });
      out.push({ runId: r.id, userId: r.userId, status: "sent" });
    } catch (e) {
      await deps.db.adsEvent.delete({ where: { id: claim.id } }).catch(() => undefined);
      log("warn", "weekly drop email failed", { runId: r.id, error: errMsg(e) });
      out.push({ runId: r.id, userId: r.userId, status: "failed", detail: errMsg(e) });
    }
  }
  return out;
}

const WEEKLY_FAILED_EMAIL_KIND = "weekly_drop_failed";

/**
 * "This week's ads didn't come out" email: once per workspace and week, only after a retry also finished with 0 ready
 * ads (a first failure is retried quietly). Same gates as the ready email (flag, secret, unsubscribe, test addresses).
 */
export async function weeklyFailedEmailTick(deps: WeeklyDeps): Promise<WeeklyEmailResult[]> {
  const env = deps.env ?? process.env;
  const flag = await deps.db.adsFeatureFlag.findUnique({ where: { key: LIFECYCLE_FLAG } });
  const secret = env.LIFECYCLE_EMAIL_SECRET ?? "";
  if (!flag?.enabled || !secret) return [];
  const now = deps.now?.() ?? new Date();
  const dryRun = env.LIFECYCLE_DRY_RUN === "1";
  const base = (env.LIFECYCLE_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "");
  const retries = await deps.db.adsEvent.findMany({
    where: { name: WEEKLY_STARTED, runId: { not: null }, createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) }, OR: [{ props: { path: ["trigger"], equals: "auto_retry" } }, { props: { path: ["trigger"], equals: "owner" } }] },
    orderBy: { createdAt: "asc" },
    take: 100,
    select: { workspaceId: true, props: true },
  });
  const out: WeeklyEmailResult[] = [];
  const done = new Set<string>();
  for (const e of retries) {
    const week = (e.props as Record<string, unknown> | null)?.week;
    if (!e.workspaceId || typeof week !== "string" || done.has(`${e.workspaceId}:${week}`) || out.length >= MAX_PER_TICK) continue;
    done.add(`${e.workspaceId}:${week}`);
    const ws = await deps.db.adsWorkspace.findUnique({ where: { id: e.workspaceId }, select: { ownerId: true } });
    const user = ws ? await deps.db.user.findUnique({ where: { id: ws.ownerId }, select: { id: true, email: true, name: true } }) : null;
    if (!user) continue;
    const sent = await deps.db.adsEvent.findFirst({ where: { name: "email_sent", workspaceId: e.workspaceId, AND: [{ props: { path: ["kind"], equals: WEEKLY_FAILED_EMAIL_KIND } }, { props: { path: ["week"], equals: week } }] }, select: { id: true } });
    if (sent) continue;
    const unsub = await deps.db.adsEvent.findFirst({ where: { name: "email_unsubscribed", userId: user.id }, select: { id: true } });
    if (unsub || isTestEmail(user.email, env.LIFECYCLE_EXCLUDE)) continue;
    const attempts = weeklyAttempts(await deps.db.adsEvent.findMany({ where: { name: WEEKLY_STARTED, workspaceId: e.workspaceId, props: { path: ["week"], equals: week } }, select: { props: true } }), week);
    const state = weeklyFailState(attempts, await runStates(deps.db, attempts.flatMap((a) => (a.runId ? [a.runId] : []))));
    if (state !== "failed_can_try" && state !== "failed_final") continue;
    const copy = weeklyDropFailedEmailCopy({ firstName: user.name?.trim().split(/\s+/)[0] ?? null, canTry: state === "failed_can_try" });
    const unsubscribeUrl = `${base}/api/ads/email-unsubscribe?t=${signEmailToken({ p: "unsub", u: user.id }, secret)}`;
    const input: LifecycleEmailInput = { appUrl: base, subject: copy.subject, preheader: copy.preheader, paragraphs: copy.paragraphs, cta: { label: copy.ctaLabel, href: `${base}${withUtm("/ads/app#weekly-drop", WEEKLY_FAILED_EMAIL_KIND)}` }, unsubscribeUrl };
    if (dryRun) {
      log("info", "weekly drop failed email (dry run)", { workspaceId: e.workspaceId, week, text: renderLifecycleText(input) });
      out.push({ runId: "", userId: user.id, status: "dry_run" });
      continue;
    }
    const claim = await deps.db.adsEvent.create({ data: { name: "email_sent", userId: user.id, workspaceId: e.workspaceId, props: { kind: WEEKLY_FAILED_EMAIL_KIND, week, subject: copy.subject, source: "fixed" } } });
    try {
      await deps.send({ to: user.email, subject: copy.subject, text: renderLifecycleText(input), html: renderLifecycleHtml(input), headers: unsubscribeHeaders(unsubscribeUrl) });
      out.push({ runId: "", userId: user.id, status: "sent" });
    } catch (err) {
      await deps.db.adsEvent.delete({ where: { id: claim.id } }).catch(() => undefined);
      log("warn", "weekly drop failed email not sent", { workspaceId: e.workspaceId, error: errMsg(err) });
      out.push({ runId: "", userId: user.id, status: "failed", detail: errMsg(err) });
    }
  }
  return out;
}

/** Periodic loop (every 10 min): schedule due drops, then email finished ones. Returns a stop function. */
export function startWeeklyLoop(deps: WeeklyDeps, everyMs = 10 * 60_000): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    weeklyScheduleTick(deps)
      .then((r) => r.length && log("info", "weekly drop tick", { created: r.filter((x) => x.created).length, total: r.length }))
      .then(() => weeklyEmailTick(deps))
      .then((r) => r.length && log("info", "weekly drop email tick", { sent: r.filter((x) => x.status === "sent").length, total: r.length }))
      .then(() => weeklyFailedEmailTick(deps))
      .then((r) => r.length && log("info", "weekly drop failed email tick", { sent: r.filter((x) => x.status === "sent").length, total: r.length }))
      .catch((e) => log("warn", "weekly drop tick failed", { error: errMsg(e) }))
      .finally(() => {
        running = false;
      });
  };
  const first = setTimeout(tick, 90_000);
  const t = setInterval(tick, everyMs);
  return () => {
    clearTimeout(first);
    clearInterval(t);
  };
}
