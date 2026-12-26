// Ozzy's short-video publisher + weekly insights for Komendly's OWN Facebook Page / Instagram (system `reels`, flag sys_reels, OFF by default).
// The engine renders reels (AdsEvent `reel_ready`); this publishes them as a Facebook Reel + Instagram Reel through the same connection,
// token and unique-claim idempotency as the daily static post: KlySocialPost.platform = "<platform>_reel:<slot>" (no schema change), so
// each (day, platform, slot) is claimed before publishing and N reels/day (default 1, max 3) never double-post. Auth/policy errors pause
// the platform (AdsEvent reel_paused) until someone resumes it. Docs: docs/growth-ecosystem/reels.md.
import { mapPool, openSecret } from "./mailboxes";
import type { Db } from "./db";
import { errMsg, log } from "./log";
import { founderNotice } from "./notices";
import type { AlertFn } from "./replies";
import {
  SOCIAL_SITE, etDay, etHour, etMinutes, fbReelInsights, igReelInsights, publishFacebookReel, publishInstagramReel, socialGate, type FetchFn, type SocialPlatform,
} from "../../src/lib/kly/social-core";
import {
  REEL_EVENTS, REEL_PLATFORMS, checkReelCaption, dailyCap, isAuthOrPolicyError, isPaused, parseSlotPlatform, reelDue, reelSlotPlatform, type ReelPlatform, type ReelReadyProps,
} from "../../src/lib/growth/reels-core";
import { isoWeekLabel as isoWeek, learningMarkdown, perfsFromEvents } from "../../src/lib/growth/reels-learning";
import { systemFlagKey } from "../../src/lib/growth/systems";

const DEFAULT_GRAPH_VERSION = "v25.0";
const DAY = 86_400_000;

export interface ReelsDeps {
  db: Db;
  settings: { socialEnabled: boolean; socialHourEt: number };
  env: NodeJS.ProcessEnv;
  now: Date;
  fetch?: FetchFn;
  sleep?: (ms: number) => Promise<void>;
  /** Founder alert (ADS_ALERT_EMAIL): the first-reel approval request is emailed once per 24 h while it waits. */
  alert?: AlertFn;
}

/** Pure: the founder email asking to approve the first reel (where to view it, which flag to set and how). */
export function firstReelNotice(reelId: string): { subject: string; text: string } {
  const id = encodeURIComponent(reelId);
  return {
    subject: "[Kly] First reel is waiting for your OK",
    text: [
      `Kly made its first reel (${reelId}) and will not post anything until you approve it.`,
      "",
      `1. Watch it: ${SOCIAL_SITE}/api/reels/${id}/video (storage file reels/${reelId}/silent.mp4).`,
      `2. If it looks right, turn ON "First reel approved" (${FIRST_APPROVED_FLAG}) at ${SOCIAL_SITE}/admin/ads/flags.`,
      "3. Kly posts it at the next daily reel slot. Leave the flag off to keep holding it.",
    ].join("\n"),
  };
}

export async function reelsOn(db: Db): Promise<boolean> {
  try {
    return (await db.adsFeatureFlag.findUnique({ where: { key: systemFlagKey("reels") } }))?.enabled === true;
  } catch {
    return false; // fail safe: unreadable flag = off
  }
}

async function pausedPlatforms(db: Db): Promise<Set<string>> {
  const ev = await db.adsEvent.findMany({ where: { name: { in: [REEL_EVENTS.paused, REEL_EVENTS.resumed] } }, orderBy: { createdAt: "desc" }, take: 50, select: { name: true, props: true, createdAt: true } });
  return new Set(REEL_PLATFORMS.filter((p) => isPaused(ev, p)));
}

/** First-run safety: AdsFeatureFlag key a human sets ON to let the very first reel go out. */
export const FIRST_APPROVED_FLAG = "reels_first_approved";
export const FIRST_AWAITING_EVENT = "reel_awaiting_approval";

/** The first reel ever (no reel_published event yet) needs the explicit approval flag. Fails closed: unreadable = not approved. */
export async function firstReelGate(db: Db): Promise<{ firstReel: boolean; approved: boolean }> {
  try {
    const prior = await db.adsEvent.findMany({ where: { name: REEL_EVENTS.published }, take: 1, select: { createdAt: true } });
    if (prior.length > 0) return { firstReel: false, approved: true };
    const approved = (await db.adsFeatureFlag.findUnique({ where: { key: FIRST_APPROVED_FLAG } }))?.enabled === true;
    return { firstReel: true, approved };
  } catch {
    return { firstReel: true, approved: false };
  }
}

const readyProps = (e: { props: unknown }) => e.props as ReelReadyProps;

/** For the static post: has a reel gone out today / is one ready and waiting (so the static post should wait or skip)? */
export async function reelsState(db: Db, now: Date): Promise<{ on: boolean; postedToday: Set<SocialPlatform>; ready: boolean; paused: Set<string> }> {
  if (!(await reelsOn(db))) return { on: false, postedToday: new Set(), ready: false, paused: new Set() };
  const day = etDay(now);
  const [rows, events, paused] = await Promise.all([
    db.klySocialPost.findMany({ where: { day }, select: { platform: true, status: true } }),
    db.adsEvent.findMany({ where: { name: REEL_EVENTS.ready, createdAt: { gte: new Date(now.getTime() - 7 * DAY) } }, select: { props: true }, take: 50 }),
    pausedPlatforms(db),
  ]);
  const postedToday = new Set<SocialPlatform>();
  for (const r of rows) {
    const s = parseSlotPlatform(r.platform);
    if (s && r.status !== "failed") postedToday.add(s.platform);
  }
  const readyIds = [...new Set(events.map((e) => readyProps(e).reelId).filter(Boolean))];
  const used = readyIds.length
    ? new Set((await db.klySocialPost.findMany({ where: { sourceKind: "reel", sourceRef: { in: readyIds } }, select: { sourceRef: true } })).map((r) => r.sourceRef))
    : new Set<string>();
  return { on: true, postedToday, ready: readyIds.some((id) => !used.has(id)), paused };
}

export type ReelsResult = { skipped: string } | { posted: Array<{ platform: ReelPlatform; slot: number; ok: boolean; id?: string; error?: string }> };

export async function reelsTick(d: ReelsDeps): Promise<ReelsResult> {
  const { db, now } = d;
  if (!d.settings.socialEnabled) return { skipped: "switched off" };
  if (!(await reelsOn(db))) return { skipped: "sys_reels off" };
  const conn = await db.klySocialConnection.findUnique({ where: { id: "komendly" } });
  const key = d.env.ADS_TOKEN_KEY?.trim();
  const gate = socialGate({ socialEnabled: true, socialHourEt: d.settings.socialHourEt, connected: Boolean(conn?.pageId && conn.pageTokenEnc), hasTokenKey: Boolean(key), now });
  if (gate || !conn) return { skipped: gate ?? "not connected" };
  const day = etDay(now);
  const cap = dailyCap(d.env);
  const [paused, today, readyEvents] = await Promise.all([
    pausedPlatforms(db),
    db.klySocialPost.findMany({ where: { day }, select: { platform: true } }),
    db.adsEvent.findMany({ where: { name: REEL_EVENTS.ready, createdAt: { gte: new Date(now.getTime() - 7 * DAY) } }, orderBy: { createdAt: "asc" }, take: 50, select: { props: true } }),
  ]);
  const taken = new Set(today.map((r) => r.platform));
  const ready = readyEvents.map(readyProps);
  const readyIds = [...new Set(ready.map((r) => r.reelId).filter(Boolean))];
  const claimed = readyIds.length
    ? await db.klySocialPost.findMany({ where: { sourceKind: "reel", sourceRef: { in: readyIds } }, select: { sourceRef: true, platform: true } })
    : [];
  const token = openSecret(conn.pageTokenEnc, key);
  const version = d.env.META_GRAPH_VERSION || DEFAULT_GRAPH_VERSION;
  const f = d.fetch ?? fetch;
  const posted: Array<{ platform: ReelPlatform; slot: number; ok: boolean; id?: string; error?: string }> = [];
  const platforms = REEL_PLATFORMS.filter((p) => p === "facebook" || conn.igUserId);
  let cachedFirst: { firstReel: boolean; approved: boolean } | null = null;
  for (const platform of platforms) {
    if (paused.has(platform)) continue;
    const slot = Array.from({ length: cap }, (_, i) => i + 1).find((s) => !taken.has(reelSlotPlatform(platform, s)));
    if (!slot || !reelDue(etMinutes(now), d.settings.socialHourEt, day, platform, slot)) continue;
    const reel = ready.find((r) => !claimed.some((c) => c.sourceRef === r.reelId && (parseSlotPlatform(c.platform)?.platform === platform)));
    if (!reel) continue;
    const first = cachedFirst ?? (cachedFirst = await firstReelGate(db));
    if (first.firstReel && !first.approved) {
      log("warn", `kly reels: FIRST reel ${reel.reelId} is waiting for approval: turn ON AdsFeatureFlag '${FIRST_APPROVED_FLAG}' after reviewing reels/${reel.reelId}/silent.mp4`, { reelId: reel.reelId });
      const seen = await db.adsEvent.findMany({ where: { name: FIRST_AWAITING_EVENT }, take: 1, select: { createdAt: true } }).catch(() => [] as Array<{ createdAt: Date }>);
      if (seen.length === 0) await db.adsEvent.create({ data: { name: FIRST_AWAITING_EVENT, props: { reelId: reel.reelId, flag: FIRST_APPROVED_FLAG } } }).catch(() => undefined);
      if (d.alert) {
        const n = firstReelNotice(reel.reelId);
        await founderNotice(db, d.alert, `reel_awaiting:${reel.reelId}`, n.subject, n.text, now);
      }
      return { skipped: `first reel awaiting approval (flag ${FIRST_APPROVED_FLAG})` };
    }
    const caption = reel.captions?.[platform] ?? "";
    const bad = checkReelCaption(caption, platform, { withCta: reel.withCta, hookId: reel.hookId });
    if (bad) {
      log("warn", "kly reels caption rejected, skipped", { reelId: reel.reelId, platform, reason: bad });
      continue;
    }
    const videoUrl = `${SOCIAL_SITE}/api/reels/${encodeURIComponent(reel.reelId)}/video`;
    let rowId: string;
    try {
      rowId = (await db.klySocialPost.create({ data: { day, platform: reelSlotPlatform(platform, slot), sourceKind: "reel", sourceRef: reel.reelId, caption, imageUrl: videoUrl } })).id;
    } catch {
      continue; // someone else claimed this (day, platform, slot)
    }
    try {
      const signal = AbortSignal.timeout(300_000);
      const id = platform === "facebook"
        ? await publishFacebookReel({ f, version, pageId: conn.pageId, token, videoUrl, caption, signal, sleep: d.sleep })
        : await publishInstagramReel({ f, version, igUserId: conn.igUserId ?? "", token, videoUrl, caption, signal, sleep: d.sleep });
      await db.klySocialPost.update({ where: { id: rowId }, data: { status: "posted", postId: id } });
      await db.adsEvent.create({ data: { name: REEL_EVENTS.published, props: { reelId: reel.reelId, platform, postId: id, slot, day } } }).catch(() => undefined);
      posted.push({ platform, slot, ok: true, id });
    } catch (e) {
      const error = errMsg(e).slice(0, 500);
      await db.klySocialPost.update({ where: { id: rowId }, data: { status: "failed", error } });
      if (isAuthOrPolicyError(error)) {
        await db.adsEvent.create({ data: { name: REEL_EVENTS.paused, props: { platform, reason: error } } }).catch(() => undefined);
        log("warn", "kly reels paused after auth/policy error", { platform, error });
      }
      posted.push({ platform, slot, ok: false, error });
    }
  }
  return { posted };
}

export type InsightsResult = { skipped: string } | { measured: number; unavailable: boolean };

/** Weekly: read reel insights from Graph with the existing Page token, store them, then store the week's learning. Never throws on permission errors. */
export async function reelInsightsTick(d: ReelsDeps): Promise<InsightsResult> {
  const { db, now } = d;
  if (!(await reelsOn(db))) return { skipped: "sys_reels off" };
  const last = await db.adsEvent.findFirst({ where: { name: REEL_EVENTS.learning }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  if (last && now.getTime() - last.createdAt.getTime() < 6.5 * DAY) return { skipped: "ran this week" };
  const conn = await db.klySocialConnection.findUnique({ where: { id: "komendly" } });
  const key = d.env.ADS_TOKEN_KEY?.trim();
  const week = isoWeek(now);
  let measured = 0;
  let unavailable = false;
  if (conn?.pageTokenEnc && key) {
    const token = openSecret(conn.pageTokenEnc, key);
    const version = d.env.META_GRAPH_VERSION || DEFAULT_GRAPH_VERSION;
    const f = d.fetch ?? fetch;
    const rows = await db.klySocialPost.findMany({ where: { sourceKind: "reel", status: "posted", createdAt: { gte: new Date(now.getTime() - 35 * DAY), lte: new Date(now.getTime() - DAY) } }, select: { sourceRef: true, platform: true, postId: true }, take: 100 });
    const eligible = rows.flatMap((r) => {
      const slot = parseSlotPlatform(r.platform);
      return slot && r.postId ? [{ r, slot, postId: r.postId }] : [];
    });
    const fetched = await mapPool(eligible, 5, async ({ r, slot, postId }) => {
      const signal = AbortSignal.timeout(30_000);
      const out = slot.platform === "facebook"
        ? await fbReelInsights(f, version, postId, token, signal)
        : await igReelInsights(f, version, postId, token, signal);
      return { r, slot, out };
    });
    const insightRows: Array<{ name: string; props: { reelId: string; platform: string; metrics: Record<string, number>; errors: string[]; unavailable: boolean } }> = [];
    for (const res of fetched) {
      if (res instanceof Error) {
        unavailable = true;
        continue;
      }
      const none = Object.keys(res.out.metrics).length === 0;
      if (none) {
        unavailable = true;
        log("info", "kly reels: insights unavailable", { reelId: res.r.sourceRef, platform: res.slot.platform, errors: res.out.errors.slice(0, 2) });
      } else {
        measured++;
      }
      insightRows.push({
        name: REEL_EVENTS.insights,
        props: { reelId: res.r.sourceRef, platform: res.slot.platform, metrics: res.out.metrics, errors: res.out.errors, unavailable: none },
      });
    }
    if (insightRows.length) {
      if (typeof (db.adsEvent as { createMany?: unknown }).createMany === "function") {
        await db.adsEvent.createMany({ data: insightRows }).catch(() => undefined);
      } else {
        await Promise.all(insightRows.map((data) => db.adsEvent.create({ data }).catch(() => undefined)));
      }
    }
  } else unavailable = true;
  const [readyRaw, ins, first] = await Promise.all([
    db.adsEvent.findMany({ where: { name: REEL_EVENTS.ready }, orderBy: { createdAt: "desc" }, take: 300, select: { props: true } }),
    db.adsEvent.findMany({ where: { name: REEL_EVENTS.insights }, orderBy: { createdAt: "desc" }, take: 500, select: { props: true, createdAt: true } }),
    firstReelGate(db),
  ]);
  const ready = readyRaw.map(readyProps);
  const perfs = perfsFromEvents(ready, ins.map((e) => ({ ...(e.props as { reelId: string; platform: string; metrics?: Record<string, number> }), at: e.createdAt })));
  const md = learningMarkdown(week, perfs);
  const waiting = first.firstReel && !first.approved && ready.length > 0;
  const note = waiting ? `${md.note} FIRST REEL IS WAITING FOR APPROVAL: nothing has been published yet; turn ON AdsFeatureFlag '${FIRST_APPROVED_FLAG}' after reviewing it.` : md.note;
  if (waiting) log("warn", `kly reels digest: first reel awaiting approval (flag ${FIRST_APPROVED_FLAG})`);
  await db.adsEvent.create({ data: { name: REEL_EVENTS.learning, props: { week, title: md.title, note, measured, unavailable, firstReelAwaitingApproval: waiting } } });
  return { measured, unavailable };
}
