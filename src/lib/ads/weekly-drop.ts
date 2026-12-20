// Weekly Drop (Ad Department plan): every Monday ~9am (workspace time zone, else US Eastern) Ozzy makes 5 statics +
// 1 animated ad from the customer's brand (AdRun.kind = "weekly", 0 credits) and emails "Your new ads are ready".
// Pure, shared by the engine scheduler (engine/src/jobs/weekly.ts) and the web (dashboard card, runs list).
import { hasAdDepartment } from "./billing-config";
import type { Awareness } from "./contracts";
import { WEEKLY_SWAP_TITLE } from "./launch-guide";

export const WEEKLY_KIND = "weekly";
export const WEEKLY_EMAIL_KIND = "weekly_drop";
export const WEEKLY_STARTED = "weekly_drop_started";
export const WEEKLY_STATICS = 5;
export const WEEKLY_MOTION = 1;
export const WEEKLY_RATIOS = ["4:5", "1:1", "9:16"] as const;
export const WEEKLY_DEFAULT_TZ = "America/New_York";
/** Reuse the latest extraction unless it is older than this (then the run re-extracts). */
export const WEEKLY_EXTRACTION_MAX_AGE_MS = 30 * 86_400_000;
export const WEEKLY_HOUR = 9;
export const WEEKLY_TEASER = "Every Monday Ozzy makes you fresh ads and a new video, steered by one sentence from you. Included with Ozzy Ad Department.";

/** Ad Department member (billing-config's hasAdDepartment) and not suspended. */
export function isAdDepartment(ws: { adsPlan: string; subscriptionStatus: string; suspendedAt?: Date | null }): boolean {
  return hasAdDepartment(ws) && !ws.suspendedAt;
}

export function isWeeklyRun(run: { kind?: string | null }): boolean {
  return run.kind === WEEKLY_KIND;
}

const WEEKLY_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKLY_FMT_CACHE = new Map<string, { fmt: Intl.DateTimeFormat; tz: string }>();
const WEEKLY_FMT_MAX = 128;

function weeklyEntry(tz?: string | null): { fmt: Intl.DateTimeFormat; tz: string } {
  const key = tz || WEEKLY_DEFAULT_TZ;
  const cached = WEEKLY_FMT_CACHE.get(key);
  if (cached) return cached;
  let resolved = key;
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", { timeZone: resolved, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23", weekday: "short" });
  } catch {
    resolved = WEEKLY_DEFAULT_TZ;
    const fallback = WEEKLY_FMT_CACHE.get(resolved);
    fmt = fallback ? fallback.fmt : new Intl.DateTimeFormat("en-US", { timeZone: resolved, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23", weekday: "short" });
    if (!fallback) WEEKLY_FMT_CACHE.set(resolved, { fmt, tz: resolved });
  }
  if (WEEKLY_FMT_CACHE.size >= WEEKLY_FMT_MAX) {
    const oldest = WEEKLY_FMT_CACHE.keys().next().value;
    if (oldest !== undefined) WEEKLY_FMT_CACHE.delete(oldest);
  }
  const entry = { fmt, tz: resolved };
  WEEKLY_FMT_CACHE.set(key, entry);
  return entry;
}

function validTz(tz: string | null | undefined): string {
  return weeklyEntry(tz).tz;
}

/** Local calendar parts of `now` in `tz`: weekday 1 = Monday .. 7 = Sunday. */
export function localParts(now: Date, tz?: string | null): { y: number; m: number; d: number; weekday: number; hour: number } {
  let y = 0;
  let m = 0;
  let d = 0;
  let weekday = 0;
  let hour = 0;
  for (const p of weeklyEntry(tz).fmt.formatToParts(now)) {
    if (p.type === "year") y = Number(p.value);
    else if (p.type === "month") m = Number(p.value);
    else if (p.type === "day") d = Number(p.value);
    else if (p.type === "weekday") weekday = WEEKLY_WEEKDAYS.indexOf(p.value) + 1;
    else if (p.type === "hour") hour = Number(p.value);
  }
  return { y, m, d, weekday, hour };
}

/** ISO week key ("2026-W47") of `now` in the workspace time zone: the idempotency key (one drop per workspace per week). */
export function isoWeekKey(now: Date, tz?: string | null): string {
  const { y, m, d } = localParts(now, tz);
  const date = new Date(Date.UTC(y, m - 1, d));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export type WeeklyDecision = { due: true; week: string; reason: "first_drop" | "monday" } | { due: false; week: string; reason: "disabled" | "not_subscribed" | "already_this_week" | "before_monday_9am" | "before_drop_time" };

/**
 * Should this workspace get a drop now? First drop right after subscribing (counts as this week's); afterwards
 * from Monday 09:00 local on (a missed Monday catches up later in the same week), at most once per ISO week.
 * Autopilot may move the day/hour (dayOfWeek 1 = Monday .. 7 = Sunday); the default keeps the Monday 9am reason.
 */
export function weeklyDropDecision(i: { now: Date; tz?: string | null; enabled: boolean; subscribed: boolean; weeksDone: readonly string[]; dayOfWeek?: number; hour?: number }): WeeklyDecision {
  const week = isoWeekKey(i.now, i.tz);
  if (!i.enabled) return { due: false, week, reason: "disabled" };
  if (!i.subscribed) return { due: false, week, reason: "not_subscribed" };
  if (i.weeksDone.includes(week)) return { due: false, week, reason: "already_this_week" };
  if (i.weeksDone.length === 0) return { due: true, week, reason: "first_drop" };
  const { weekday, hour } = localParts(i.now, i.tz);
  const day = i.dayOfWeek ?? 1;
  const at = i.hour ?? WEEKLY_HOUR;
  if (weekday < day || (weekday === day && hour < at)) return { due: false, week, reason: day === 1 && at === WEEKLY_HOUR ? "before_monday_9am" : "before_drop_time" };
  return { due: true, week, reason: "monday" };
}

export function weeklyDropEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.ADS_WEEKLY_DROP !== "0";
}

const MIXES: ReadonlyArray<Partial<Record<Awareness, number>>> = [
  { problem_aware: 2, solution_aware: 2, most_aware: 1 },
  { unaware: 1, problem_aware: 1, product_aware: 2, most_aware: 1 },
  { unaware: 2, solution_aware: 2, product_aware: 1 },
  { problem_aware: 1, solution_aware: 1, product_aware: 1, most_aware: 2 },
];

/** Awareness mix rotated by how many drops came before, so each week leans on different buyer moments. */
export function weeklyAwarenessMix(priorDrops: number): Partial<Record<Awareness, number>> {
  return MIXES[Math.abs(priorDrops) % MIXES.length] ?? { solution_aware: WEEKLY_STATICS };
}

/** Earlier weeks' headlines/angles (newest first, de-duplicated case-insensitively, capped) for the planner's do-not-repeat list. */
export function weeklyAvoidList(prior: ReadonlyArray<{ headline?: string | null; angle?: string | null }>, max = 40): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of prior) {
    const line = [a.angle?.trim(), a.headline?.trim()].filter(Boolean).join(" | ");
    const k = line.toLowerCase().replace(/\s+/g, " ");
    if (!line || seen.has(k)) continue;
    seen.add(k);
    out.push(line);
    if (out.length >= max) break;
  }
  return out;
}

/** "Weekly Drop · Nov 17" (date of the run, workspace time zone). */
export function weeklyDropTitle(createdAt: Date, tz?: string | null): string {
  return `Weekly Drop · ${createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: validTz(tz) })}`;
}

/**
 * Which Monday email this person gets. "first" = their first drop ever (download, then post with the guide); "download" = last
 * week's drop was never downloaded (download one and post it, no swap talk); "swap" = they downloaded last week's ads, so the
 * Monday swap makes sense. `lastWeekDownloaded` null/undefined (unknown) is treated as not downloaded: never the swap.
 */
export type WeeklyEmailStage = "first" | "download" | "swap";
export function weeklyEmailStage(i: { priorDrops: number; lastWeekDownloaded?: boolean | null }): WeeklyEmailStage {
  if (i.priorDrops <= 0) return "first";
  return i.lastWeekDownloaded === true ? "swap" : "download";
}

/** The guide on the pack page (the page opens it on this anchor). */
export const WEEKLY_GUIDE_ANCHOR = "#launch-guide";
/** Where the Monday email's button goes: the swap stage opens the pack, the other two open the pack with the posting guide. */
export function weeklyEmailPath(runId: string, stage: WeeklyEmailStage): string {
  return stage === "swap" ? `/ads/runs/${runId}` : `/ads/runs/${runId}${WEEKLY_GUIDE_ANCHOR}`;
}

/** Fixed Ozzy-voice copy for the "your new ads are ready" email. */
export function weeklyDropEmailCopy(o: { firstName: string | null; brandName: string | null; ready: number; focus?: string | null; videoReady?: boolean; stage?: WeeklyEmailStage }): { subject: string; preheader: string; paragraphs: string[]; ctaLabel: string } {
  const hi = o.firstName ? `Hi ${o.firstName},` : "Hi,";
  const n = o.ready === 1 ? "1 new ad" : `${o.ready} new ads`;
  const brand = o.brandName?.trim();
  const focus = o.focus?.trim();
  const made = o.videoReady ? `${n} and a new video` : n;
  const stage: WeeklyEmailStage = o.stage ?? "download";
  const first = stage === "first";
  const lead = first
    ? `${hi} it's Ozzy. Your first ads are ready: ${made}${brand ? ` for ${brand}` : ""}, made from your brand.`
    : `${hi} it's Ozzy. Your Weekly Drop is in: ${made}${brand ? ` for ${brand}` : ""}, made from your brand with angles you haven't run yet.`;
  const step =
    stage === "swap"
      ? `${WEEKLY_SWAP_TITLE}: upload last week's Ads Manager results to Ozzy Ad Coach and he'll tell you which ads to turn off. Then add 2 or 3 of these new ones to the same ad set.`
      : first
        ? "Your next step: download the ones you like, then post them on Facebook and Instagram. The guide on your ads page walks you through it."
        : "Last week's ads haven't been downloaded yet. Download one and post it. The guide on your ads page walks you through it, one step at a time.";
  return {
    subject: first ? "Your first ads are ready" : o.videoReady ? "Your new ads and video are ready" : "Your new ads are ready",
    preheader: first
      ? `Ozzy made ${made}${brand ? ` for ${brand}` : ""}. Download them, then post them with the guide.`
      : `Ozzy made ${made}${brand ? ` for ${brand}` : ""} this week. Fresh angles, ready for Meta.`,
    paragraphs: [
      lead,
      ...(focus ? [`This week's focus: ${focus}`] : []),
      ...(o.videoReady ? ["Your Monday video is waiting in Ozzy Studio. Ask him for changes any time."] : []),
      step,
      "Want to change a word or a colour on any ad? Open it and tap \"Edit words & colours\".",
      "Want a different focus next week? Change it on your dashboard in one sentence.",
    ],
    ctaLabel: stage === "swap" ? "See this week's ads" : first ? "Download and post my ads" : "Download one and post it",
  };
}

// ---------- Failed drops: one automatic retry + one owner "Try again" per week ----------
// State lives on weekly_drop_started rows for the week (no new event names):
//   {week, runId}                              the scheduled drop
//   {week, runId, trigger: "auto_retry"}       the engine's one automatic retry
//   {week, trigger: "owner", requested: true}  the owner pressed "Try again" (web writes it; it is the once-a-week limit)
//   {week, runId, trigger: "owner"}            the engine made the owner's retry run
//   {week, skipped}                            no drop this week (cost cap): never retried

export type WeeklyTrigger = "schedule" | "auto_retry" | "owner";
export interface WeeklyAttempt { trigger: WeeklyTrigger; runId: string | null; requested: boolean; skipped: boolean }
export interface WeeklyRunState { status: string; ready: number }
const FINAL = new Set(["completed", "partial", "failed", "canceled"]);

/** This week's attempts from its weekly_drop_started props (other weeks ignored). */
export function weeklyAttempts(rows: ReadonlyArray<{ props: unknown }>, week: string): WeeklyAttempt[] {
  return rows.flatMap((r) => {
    const p = (r.props && typeof r.props === "object" ? r.props : {}) as Record<string, unknown>;
    if (p.week !== week) return [];
    const trigger: WeeklyTrigger = p.trigger === "auto_retry" || p.trigger === "owner" ? p.trigger : "schedule";
    return [{ trigger, runId: typeof p.runId === "string" ? p.runId : null, requested: p.requested === true, skipped: typeof p.skipped === "string" }];
  });
}

export type WeeklyRetryCheck = { ok: true } | { ok: false; reason: "no_drop" | "skipped" | "in_progress" | "has_ads" | "already_retried" | "already_tried" };

/**
 * May this week get another try? Only when every run so far is finished with 0 ready ads. "auto_retry": once a week,
 * and not after the owner asked (their try covers it). "owner": once a week (the request row itself is the limit).
 */
export function weeklyRetryCheck(attempts: readonly WeeklyAttempt[], runs: Readonly<Record<string, WeeklyRunState>>, trigger: "auto_retry" | "owner"): WeeklyRetryCheck {
  if (attempts.some((a) => a.skipped)) return { ok: false, reason: "skipped" };
  const made = attempts.filter((a) => a.runId);
  if (!made.length) return { ok: false, reason: "no_drop" };
  for (const a of made) {
    const r = runs[a.runId as string];
    if (!r || !FINAL.has(r.status)) return { ok: false, reason: "in_progress" };
    if (r.ready > 0) return { ok: false, reason: "has_ads" };
  }
  const owner = attempts.some((a) => a.trigger === "owner");
  if (trigger === "owner") return owner ? { ok: false, reason: "already_tried" } : { ok: true };
  return owner || attempts.some((a) => a.trigger === "auto_retry") ? { ok: false, reason: "already_retried" } : { ok: true };
}

/** What the engine should start now for an already-done week: the owner's waiting request first, else the auto retry. */
export function weeklyRetryDue(attempts: readonly WeeklyAttempt[], runs: Readonly<Record<string, WeeklyRunState>>): "owner" | "auto_retry" | null {
  const ownerWaiting = attempts.some((a) => a.trigger === "owner" && a.requested) && !attempts.some((a) => a.trigger === "owner" && a.runId);
  if (ownerWaiting) {
    const rest = attempts.filter((a) => !(a.trigger === "owner" && a.requested));
    return weeklyRetryCheck(rest, runs, "owner").ok ? "owner" : null;
  }
  return weeklyRetryCheck(attempts, runs, "auto_retry").ok ? "auto_retry" : null;
}

export type WeeklyFailState = "retrying" | "failed_can_try" | "failed_final";
/**
 * Card/email state when this week's drop has 0 ready ads after finishing (null = not failed). "retrying" = another run
 * is on its way (auto retry not made yet, an owner request waiting, or a retry still running).
 */
export function weeklyFailState(attempts: readonly WeeklyAttempt[], runs: Readonly<Record<string, WeeklyRunState>>): WeeklyFailState | null {
  const made = attempts.filter((a) => a.runId);
  if (!made.length || attempts.some((a) => a.skipped)) return null;
  if (made.some((a) => (runs[a.runId as string]?.ready ?? 0) > 0)) return null;
  const finished = made.every((a) => FINAL.has(runs[a.runId as string]?.status ?? ""));
  if (!finished) return made.length > 1 ? "retrying" : null;
  if (weeklyRetryDue(attempts, runs)) return "retrying";
  return attempts.some((a) => a.trigger === "owner") ? "failed_final" : "failed_can_try";
}

export const WEEKLY_FAIL_COPY: Record<WeeklyFailState, string> = {
  retrying: "This week's ads didn't come out, so Ozzy is making them again. We'll email you when they're ready.",
  failed_can_try: "This week's ads didn't come out. Ozzy tried twice and both runs failed. You can try once more.",
  failed_final: "This week's ads didn't come out, even after trying again. Write to nolan@komendly.com and we'll look into it. Next week's drop still comes as usual.",
};

/** Fixed copy for the "this week's ads didn't come out" email (sent once a week, after the automatic retry also failed). */
export function weeklyDropFailedEmailCopy(o: { firstName: string | null; canTry: boolean }): { subject: string; preheader: string; paragraphs: string[]; ctaLabel: string } {
  const hi = o.firstName ? `Hi ${o.firstName},` : "Hi,";
  return {
    subject: "This week's ads didn't come out",
    preheader: "Something went wrong making your Weekly Drop.",
    paragraphs: [
      `${hi} it's Ozzy. Something went wrong while I was making this week's ads, and my second try failed too. You have no new ads this week yet.`,
      o.canTry ? "You can try once more from your dashboard. If that fails too, reply to this email and Nolan will look into it." : "Reply to this email and Nolan will look into it. Next week's drop still comes as usual.",
      "Your earlier ads are still in your account, ready to use.",
    ],
    ctaLabel: o.canTry ? "Try again" : "Open your dashboard",
  };
}
