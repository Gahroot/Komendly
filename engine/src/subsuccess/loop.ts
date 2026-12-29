// Subscriber Success loop (every 30 min, single replica). Kill switch: AdsFeatureFlag `subscriber_success` (in
// EMERGENCY_FLAGS; off = nothing runs). For every paying subscriber:
//  1. Always-full delivery: finished packs/weekly drops short of their promised count get failed ads re-rendered
//     (requeueAd: fresh QC budget). Live only with SUBSCRIBER_SUCCESS_REMAKE=1; it only re-runs existing ad generation.
//  2. Health score (AdsEvent subsuccess_health, once per day or when the band changes).
//  3. Success touches: drafted through the ops agent's reply pipeline (facts pack + copy lint + verifier). Sent only when
//     SUBSCRIBER_SUCCESS_DRY=0, after the quiet date, 48h after ANY other email, max 2/week, opt-outs honoured.
//  4. Usage boosts: decided and recorded (subsuccess_boost). Live: a subsuccess_boost_request row that the web cron
//     /api/cron/subsuccess-boosts re-checks and grants (expiring offer_bonus credits); it also sweeps expired boosts.
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { getPlan, planDisplayName } from "../../../src/lib/ads/billing-config";
import { isPaidWorkspace } from "../../../src/lib/ads/billing-gates";
import { isTestEmail } from "../../../src/lib/ads/lifecycle/select";
import { signEmailToken } from "../../../src/lib/ads/lifecycle/tokens";
import { unsubscribeHeaders } from "../../../src/lib/ads/lifecycle/template";
import { BOOST_REF_PREFIX, decideBoost, parseBoostNote, type BoostDecision } from "../../../src/lib/ads/subsuccess/boost";
import {
  isSuccessDry, quietUntil, remakeLive, SS_BOOST_EVENT, SS_BOOST_REQUEST_EVENT, SS_BOOST_RESULT_EVENT, SS_EMAIL_KIND_PREFIX, SS_HEALTH_EVENT, SS_HEARTBEAT, SS_PLAN_EVENT, SS_REMAKE_EVENT, SS_TOUCH_EVENT,
  SUBSCRIBER_SUCCESS_FLAG,
} from "../../../src/lib/ads/subsuccess/contract";
import { canSettleComplete, FULLNESS_WINDOW_DAYS, fullnessPlan, type FullAd, type FullnessPlan } from "../../../src/lib/ads/subsuccess/fullness";
import { healthScore, type Health } from "../../../src/lib/ads/subsuccess/health";
import { detectNiche } from "../../../src/lib/ads/subsuccess/niche";
import { decideTouch, type TouchKind } from "../../../src/lib/ads/subsuccess/touches";
import { AGENT_MAILBOX } from "../../../src/lib/ops/agent/contract";
import { SEND_EVENT_NAMES } from "../../../src/lib/revenue-lifecycle/core";
import type { Db } from "../db";
import { requeueAd } from "../jobs/delivery-watch";
import type { SendMail } from "../lifecycle/mail";
import { errMsg, log } from "../log";
import { customerState } from "../opsagent/state";
import type { AIProvider, UsageMeter } from "../providers/types";
import { draftTouch, type TouchContext } from "./draft";

export const SS_TICK_MS = 30 * 60_000;
const DAY = 86_400_000;
const MAX_DRAFTS_PER_TICK = 5;
const REDRAFT_AFTER_MS = 7 * DAY;
const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const ACTIVE_NAMES = ["pack_opened", "export_downloaded", "studio_message_sent", "studio_session_started", "studio_upload", "studio_remix_started", "studio_share_created", "coach_upload", "bonus_viewed", "email_clicked", "pricing_viewed", "offer_clicked", "checkout_started", "ad_check_requested", "api_used", "assistant_tool_called", "billing_portal_opened", "gift_created", "email_replied"];
const KEPT_NAMES = ["export_downloaded", "ad_downloaded", "ad_approved", "copy_copied", "meta_published", "google_published"];

export interface SubSuccessDeps { db: Db; provider: AIProvider; send: SendMail; env?: NodeJS.ProcessEnv; now?: () => Date }
export interface WorkspacePlan {
  workspaceId: string; email: string; health: Health; fullness: FullnessPlan[];
  remakes: { adId: string; runId: string; kind: string; attempt: number; live: boolean; queued: boolean }[];
  touch: { candidates: { kind: TouchKind; key: string; reason: string }[]; chosen: string | null; blockedBy: string[]; nextAllowedAt: string | null };
  boost: { decision: unknown; why: string };
}

const appUrl = (env: NodeJS.ProcessEnv) => (env.LIFECYCLE_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "");
const utcDay = (d: Date) => d.toISOString().slice(0, 10);

async function loadRemakeCounts(db: Db): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  const rows = await db.adsEvent.findMany({ where: { name: SS_REMAKE_EVENT, AND: [{ props: { path: ["live"], equals: true } }, { props: { path: ["queued"], equals: true } }] }, select: { props: true }, orderBy: { createdAt: "desc" }, take: 2000 });
  for (const r of rows) {
    const id = String(o(r.props).adId ?? "");
    if (id) m.set(id, (m.get(id) ?? 0) + 1);
  }
  return m;
}

export async function subscriberSuccessTick(d: SubSuccessDeps): Promise<{ workspaces: number; plans: WorkspacePlan[]; skipped?: string }> {
  const env = d.env ?? process.env;
  const now = (d.now ?? (() => new Date()))();
  const dry = isSuccessDry(env);
  const remake = remakeLive(env);
  const flag = await d.db.adsFeatureFlag.findUnique({ where: { key: SUBSCRIBER_SUCCESS_FLAG } });
  const beat = async (ok: boolean, message: string, extra: Record<string, unknown> = {}) => {
    const meta = { dry, remake, flag: Boolean(flag?.enabled), at: now.toISOString(), ...extra } as Prisma.InputJsonValue;
    await d.db.engineHeartbeat.upsert({ where: { id: SS_HEARTBEAT }, create: { id: SS_HEARTBEAT, kind: "agent", ok, message, meta }, update: { ok, message, meta } }).catch(() => undefined);
  };
  if (!flag?.enabled) { await beat(true, "off (flag subscriber_success)"); return { workspaces: 0, plans: [], skipped: "flag off" }; }

  const wss = (await d.db.adsWorkspace.findMany({
    where: { adsPlan: { not: "trial" }, subscriptionStatus: { in: ["active", "trialing", "past_due"] }, suspendedAt: null },
    select: { id: true, name: true, ownerId: true, adsPlan: true, subscriptionStatus: true, suspendedAt: true, creditBalance: true, currentPeriodEnd: true },
    take: 500,
  })).filter((w) => isPaidWorkspace(w));
  const ownerIds = [...new Set(wss.map((w) => w.ownerId))];
  const [users, remakeCountMap, boostResultRows] = await Promise.all([
    ownerIds.length ? d.db.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, email: true, name: true } }) : Promise.resolve([]),
    wss.length ? loadRemakeCounts(d.db) : Promise.resolve(new Map<string, number>()),
    wss.length ? d.db.adsEvent.findMany({ where: { name: SS_BOOST_RESULT_EVENT, createdAt: { gte: new Date(now.getTime() - 46 * DAY) } }, select: { props: true } }) : Promise.resolve([]),
  ]);
  const userMap = new Map(users.map((u) => [u.id, u]));
  const resultOf = new Map(boostResultRows.map((r) => [String(o(r.props).requestId ?? ""), String(o(r.props).status ?? "")]));
  const plans: WorkspacePlan[] = [];
  let drafts = 0;
  const errors: string[] = [];
  for (const ws of wss) {
    try {
      const user = userMap.get(ws.ownerId);
      if (!user || isTestEmail(user.email)) continue;
      const p = await planWorkspace(d, env, now, { dry, remake, allowDraft: drafts < MAX_DRAFTS_PER_TICK }, ws, user, { remakeCountMap, resultOf });
      if (p.drafted) drafts++;
      plans.push(p.plan);
    } catch (e) {
      errors.push(`${ws.id}: ${errMsg(e)}`.slice(0, 300));
      log("error", "subscriber success: workspace failed", { workspaceId: ws.id, error: errMsg(e) });
    }
  }
  await beat(errors.length === 0, `${plans.length} subscriber(s)${dry ? " (dry)" : ""}`, { errors: errors.slice(0, 5), remakes: plans.reduce((n, p) => n + p.remakes.filter((r) => r.queued).length, 0) });
  return { workspaces: plans.length, plans };
}

type Ws = { id: string; name: string; ownerId: string; adsPlan: string; subscriptionStatus: string; creditBalance: number; currentPeriodEnd: Date | null };
type TickCache = { remakeCountMap: Map<string, number>; resultOf: Map<string, string> };

async function planWorkspace(d: SubSuccessDeps, env: NodeJS.ProcessEnv, now: Date, mode: { dry: boolean; remake: boolean; allowDraft: boolean }, ws: Ws, user: { id: string; email: string; name: string | null }, cache: TickCache): Promise<{ plan: WorkspacePlan; drafted: boolean }> {
  const db = d.db;
  const since = (days: number) => new Date(now.getTime() - days * DAY);
  const who = { workspaceId: ws.id };

  // ---- 1. Always-full delivery ----
  const runs = await db.adRun.findMany({
    where: { workspaceId: ws.id, createdAt: { gte: since(FULLNESS_WINDOW_DAYS) }, status: { in: ["completed", "partial"] } },
    select: { id: true, kind: true, status: true, staticCount: true, motionCount: true, isTrial: true, completedAt: true, createdAt: true,
      ads: { select: { id: true, kind: true, status: true, visualBrief: true, qcReport: true, headline: true, createdAt: true } } },
  });
  const counts = cache.remakeCountMap;
  const fullness: FullnessPlan[] = [];
  const remakes: WorkspacePlan["remakes"] = [];
  for (const run of runs) {
    const ads: FullAd[] = run.ads.map((a) => ({
      id: a.id, kind: a.kind === "motion" ? "motion" : "static", status: a.status, locked: o(a.visualBrief).locked === true,
      replaced: Boolean(o(a.qcReport).replacedBy), pending: Boolean(o(a.qcReport).replacementPending), remakes: counts.get(a.id) ?? 0,
    }));
    if (mode.remake && canSettleComplete(run, ads)) {
      await db.adRun.updateMany({ where: { id: run.id, status: "partial" }, data: { status: "completed" } });
      log("info", "subscriber success: run now full", { runId: run.id });
    }
    const fp = fullnessPlan(run, ads);
    if (!fp || (fp.short.static === 0 && fp.short.motion === 0)) continue;
    fullness.push(fp);
    for (const r of fp.remake) {
      let queued = false;
      if (mode.remake) {
        queued = await requeueAd(db, { id: r.adId, kind: r.kind, runId: run.id, workspaceId: ws.id }, ["failed", "failed_qc"], "subscriber_success: always-full remake");
      }
      const already = !mode.remake && (await db.adsEvent.findFirst({ where: { name: SS_REMAKE_EVENT, AND: [{ props: { path: ["adId"], equals: r.adId } }, { props: { path: ["live"], equals: false } }] }, select: { id: true } }));
      if (mode.remake || !already) {
        await db.adsEvent.create({ data: { name: SS_REMAKE_EVENT, workspaceId: ws.id, userId: user.id, props: { adId: r.adId, runId: run.id, kind: r.kind, attempt: r.attempt, live: mode.remake, queued, reason: `run ${run.kind} ${fp.ready.static + fp.ready.motion}/${fp.promised.static + fp.promised.motion} ready` } } });
      }
      remakes.push({ adId: r.adId, runId: run.id, kind: r.kind, attempt: r.attempt, live: mode.remake, queued });
    }
    if (fp.exhausted.length) log("warn", "subscriber success: pack still short after remakes", { runId: run.id, ads: fp.exhausted });
  }

  // ---- 2. Health ----
  const [paid, sessions30, events, sentMail, opsSent, unsub, replies, grant, touchRows, boostRows, scores] = await Promise.all([
    db.adsEvent.findFirst({ where: { name: "paid_converted", workspaceId: ws.id }, orderBy: { createdAt: "asc" }, select: { createdAt: true, props: true } }),
    db.session.findMany({ where: { userId: user.id, createdAt: { gte: since(30) } }, select: { createdAt: true } }),
    db.adsEvent.findMany({ where: { ...who, createdAt: { gte: since(45) }, name: { in: [...ACTIVE_NAMES, ...KEPT_NAMES, "cancel_intent", "payment_failed", "bonus_ready", "coach_ready", "studio_render_delivered"] } }, select: { name: true, createdAt: true, props: true } }),
    db.adsEvent.findMany({ where: { userId: user.id, name: { in: [...SEND_EVENT_NAMES] }, createdAt: { gte: since(30) } }, orderBy: { createdAt: "desc" }, select: { name: true, props: true, createdAt: true } }),
    db.adsEvent.findMany({ where: { userId: user.id, name: "ops_action", createdAt: { gte: since(30) }, AND: [{ props: { path: ["tool"], equals: "reply_customer" } }, { props: { path: ["dry"], equals: false } }, { props: { path: ["ok"], equals: true } }] }, select: { createdAt: true } }),
    db.adsEvent.findFirst({ where: { userId: user.id, name: "email_unsubscribed" }, select: { id: true } }),
    db.adsEvent.findMany({ where: { name: "email_replied", createdAt: { gte: since(30) }, props: { path: ["from"], equals: user.email.toLowerCase() } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    db.creditLedger.findFirst({ where: { workspaceId: ws.id, reason: "subscription_grant" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    db.adsEvent.findMany({ where: { workspaceId: ws.id, name: SS_TOUCH_EVENT }, orderBy: { createdAt: "desc" }, take: 50, select: { props: true, createdAt: true } }),
    db.adsEvent.findMany({ where: { workspaceId: ws.id, name: SS_BOOST_EVENT }, orderBy: { createdAt: "desc" }, take: 50, select: { props: true, createdAt: true } }),
    db.adsEvent.findMany({ where: { workspaceId: ws.id, name: "creative_score" }, orderBy: { createdAt: "desc" }, take: 20, select: { props: true } }),
  ]);
  const paidAt = paid?.createdAt ?? null;
  const plan = getPlan(ws.adsPlan);
  const firstAmount = Number(o(paid?.props).amountCents ?? NaN);
  const after = (d0: Date | null) => (e: { createdAt: Date }) => !d0 || e.createdAt > d0;
  const evIn = (names: string[], days: number, from: Date | null = null) => events.filter((e) => names.includes(e.name) && e.createdAt >= since(days) && after(from)(e)).length;
  const kept = events.filter((e) => KEPT_NAMES.includes(e.name));
  const activity = [...events.filter((e) => ACTIVE_NAMES.includes(e.name)).map((e) => e.createdAt), ...sessions30.map((s) => s.createdAt)];
  const lastActiveAt = activity.length ? new Date(Math.max(...activity.map((t) => t.getTime()))) : null;
  const readyAds = runs.flatMap((r) => r.ads.filter((a) => a.status === "ready" && o(a.visualBrief).locked !== true).map((a) => ({ ...a, runId: r.id })));
  const readySincePaid = readyAds.filter((a) => !paidAt || a.createdAt >= paidAt).length;
  const deliveryShort = fullness.reduce((n, f) => n + f.short.static + f.short.motion, 0);
  const verifiedService = await recentService(db, ws.id, paidAt, now);
  const health = healthScore({
    verifiedService,
    now, paidAt, renewsAt: ws.currentPeriodEnd, priceStepAtRenewal: Boolean(plan && Number.isFinite(firstAmount) && firstAmount < plan.priceCents),
    lastActiveAt, logins30d: sessions30.length, readySincePaid, keptSincePaid: kept.filter(after(paidAt)).length, kept14d: evIn(KEPT_NAMES, 14),
    coachUses30d: evIn(["coach_upload"], 30), studioUses30d: evIn(["studio_message_sent", "studio_upload", "studio_remix_started"], 30), bonusViews30d: evIn(["bonus_viewed"], 30),
    emailClicks30d: evIn(["email_clicked"], 30), replies30d: replies.length,
    // Pricing views in the hour after paying are the post-checkout page, not shopping around.
    billingViews7d: events.filter((e) => ["billing_portal_opened", "pricing_viewed"].includes(e.name) && e.createdAt >= since(7) && (!paidAt || e.createdAt.getTime() > paidAt.getTime() + 3_600_000)).length,
    cancelIntent30d: evIn(["cancel_intent"], 30), paymentFailed30d: evIn(["payment_failed"], 30), pastDue: ws.subscriptionStatus === "past_due",
    unsubscribed: Boolean(unsub), deliveryShort,
  });
  const lastHealth = await db.adsEvent.findFirst({ where: { workspaceId: ws.id, name: SS_HEALTH_EVENT }, orderBy: { createdAt: "desc" }, select: { createdAt: true, props: true } });
  if (!lastHealth || utcDay(lastHealth.createdAt) !== utcDay(now) || o(lastHealth.props).band !== health.band || Boolean(o(lastHealth.props).verifiedService) !== verifiedService) {
    await db.adsEvent.create({ data: { name: SS_HEALTH_EVENT, workspaceId: ws.id, userId: user.id, props: { verifiedService, score: health.score, band: health.band, reasons: health.reasons, positives: health.positives, lastActiveAt: lastActiveAt?.toISOString() ?? null } as unknown as Prisma.InputJsonValue } });
  }

  // ---- 3. Touch ----
  const brand = await db.brandProfile.findFirst({ where: { workspaceId: ws.id }, orderBy: { updatedAt: "desc" }, select: { name: true, url: true } }).catch(() => null) as { name?: string | null; url?: string | null } | null;
  const nicheText = [ws.name, brand?.name, brand?.url, ...readyAds.slice(0, 20).map((a) => a.headline)].filter(Boolean).join(" ");
  const weeklyRun = runs.filter((r) => r.kind === "weekly").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const weeklyFinished = weeklyRun?.completedAt ?? null;
  const sentTouches = touchRows.filter((t) => o(t.props).sent === true).map((t) => ({ key: String(o(t.props).key), kind: o(t.props).kind as TouchKind, at: t.createdAt }));
  const mails = [...sentMail.map((m) => ({ at: m.createdAt, kind: String(o(m.props).kind ?? m.name) })), ...opsSent.map((m) => ({ at: m.createdAt, kind: "ops_reply" }))];
  const decision = decideTouch({
    verifiedService,
    now, paidAt, renewsAt: ws.currentPeriodEnd, readySincePaid, keptSincePaid: kept.filter(after(paidAt)).length, lastActiveAt,
    weekly: weeklyRun && weeklyFinished ? { runId: weeklyRun.id, finishedAt: weeklyFinished, ready: weeklyRun.ads.filter((a) => a.status === "ready" && o(a.qcReport).replacedBy === undefined).length, promised: weeklyRun.staticCount + weeklyRun.motionCount, emailed: sentMail.some((m) => o(m.props).kind === "weekly_drop" && m.createdAt >= weeklyFinished) } : null,
    niche: detectNiche(nicheText), unsubscribed: Boolean(unsub), testUser: false, repliedAt: replies[0]?.createdAt ?? null, mails, touches: sentTouches, quietUntil: quietUntil(env),
  });

  // ---- 4. Boost decision ----
  // Caps count granted boosts (ledger) + requests the web cron hasn't refused yet.
  const [boostLedger, boostReqs] = await Promise.all([
    db.creditLedger.findMany({ where: { workspaceId: ws.id, stripeRef: { startsWith: `${BOOST_REF_PREFIX}${ws.id}:` } }, select: { id: true, createdAt: true, delta: true, note: true, expiresAt: true, stripeRef: true } }),
    db.adsEvent.findMany({ where: { workspaceId: ws.id, name: SS_BOOST_REQUEST_EVENT, createdAt: { gte: since(45) } }, select: { id: true, createdAt: true, props: true } }),
  ]);
  const resultOf = cache.resultOf;
  const grantedKeys = new Set(boostLedger.map((l) => l.stripeRef ?? ""));
  const boosts = [
    ...boostLedger.flatMap((l) => { const n = parseBoostNote(l.note); return n ? [{ at: l.createdAt, ...n }] : []; }),
    ...boostReqs.filter((r) => !["refused", "failed", "done"].includes(resultOf.get(r.id) ?? "") && !grantedKeys.has(`${BOOST_REF_PREFIX}${ws.id}:${String(o(r.props).key)}`))
      .map((r) => ({ at: r.createdAt, pct: Number(o(r.props).pct ?? 0), moment: o(r.props).moment as BoostDecision["moment"] })),
  ];
  const weeklyShortFinal = fullness.some((f) => runs.find((r) => r.id === f.runId)?.kind === "weekly" && f.remake.length === 0 && f.exhausted.length > 0);
  const boost = decideBoost({ now, monthlyCredits: plan?.monthlyCredits ?? 0, band: health.band, balance: ws.creditBalance, keptSincePaid: kept.filter(after(paidAt)).length, periodStart: grant?.createdAt ?? paidAt ?? now, renewsAt: ws.currentPeriodEnd, lastActiveAt: verifiedService ? null : lastActiveAt, weeklyShortFinal, boosts });
  if (boost.boost && !boostRows.some((b) => o(b.props).key === boost.boost?.key && o(b.props).dry === mode.dry)) {
    const b = { ...boost.boost, expiresAt: boost.boost.expiresAt.toISOString() };
    await db.adsEvent.create({ data: { name: SS_BOOST_EVENT, workspaceId: ws.id, userId: user.id, props: { ...b, dry: mode.dry, requested: !mode.dry } } });
    if (!mode.dry) await db.adsEvent.create({ data: { name: SS_BOOST_REQUEST_EVENT, workspaceId: ws.id, userId: user.id, props: { workspaceId: ws.id, ...b } } });
  }
  // Live: announce a boost only once the web cron really granted it (ledger row), within 3 days of the grant.
  const fresh = boostLedger.filter((l) => l.expiresAt && l.expiresAt > now && now.getTime() - l.createdAt.getTime() < 3 * DAY).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const freshNote = fresh ? parseBoostNote(fresh.note) : null;
  const grantedBoost: BoostDecision | null = fresh?.expiresAt && freshNote && !touchRows.some((t) => o(t.props).sent === true && o(o(t.props).boost).ledgerId === fresh.id)
    ? { moment: freshNote.moment, pct: freshNote.pct, credits: fresh.delta, expiresAt: fresh.expiresAt, key: fresh.id, reason: "granted" } : null;

  // Draft (dry: once per touch key per week, even when blocked, so the founder can read it) / send (live).
  let drafted = false;
  const cand = decision.touch ?? decision.candidates[0] ?? null;
  const lastDraft = cand ? touchRows.find((t) => o(t.props).key === cand.key) : undefined;
  const wantSend = Boolean(decision.touch && !mode.dry);
  if (cand && mode.allowDraft && (wantSend || !lastDraft || now.getTime() - lastDraft.createdAt.getTime() > REDRAFT_AFTER_MS)) {
    drafted = true;
    const scoreOf = new Map<string, number>();
    for (const s of scores) for (const a of (o(s.props).ads as unknown[] | undefined) ?? []) { const x = o(a); if (typeof x.adId === "string" && typeof x.score === "number" && !scoreOf.has(x.adId)) scoreOf.set(x.adId, x.score); }
    const top = readyAds.filter((a) => a.kind === "static").map((a) => ({ headline: a.headline, runId: a.runId, score: scoreOf.get(a.id) ?? null, at: a.createdAt }))
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.at.getTime() - a.at.getTime()).slice(0, 3);
    const periodStart = grant?.createdAt ?? paidAt ?? since(30);
    const monthAds = readyAds.filter((a) => a.createdAt >= periodStart);
    const ctx: TouchContext = {
      kind: cand.kind, appUrl: appUrl(env), businessName: brand?.name ?? ws.name, paidAt, readySincePaid, keptSincePaid: kept.filter(after(paidAt)).length, topAds: top,
      weekly: weeklyRun ? { runId: weeklyRun.id, ready: weeklyRun.ads.filter((a) => a.status === "ready").length, promised: weeklyRun.staticCount + weeklyRun.motionCount } : null,
      month: { ads: monthAds.length, packs: new Set(monthAds.map((a) => a.runId)).size, videos: monthAds.filter((a) => a.kind === "motion").length + events.filter((e) => e.name === "studio_render_delivered" && e.createdAt >= periodStart).length, weeklyDrops: runs.filter((r) => r.kind === "weekly" && r.createdAt >= periodStart).length, bonuses: [...new Set(events.filter((e) => e.name === "bonus_ready" && e.createdAt >= periodStart).map((e) => String(o(e.props).kind ?? o(e.props).bonus ?? "bonus")))] },
      renewal: ws.currentPeriodEnd && plan ? { at: ws.currentPeriodEnd, priceUsd: plan.priceCents / 100, planName: planDisplayName(plan) } : null,
      lastActiveAt, niche: decision.candidates.length ? detectNiche(nicheText) : null,
      boost: mode.dry ? boost.boost : grantedBoost,
      remaking: remakes.filter((r) => r.queued).length,
    };
    const usage: UsageMeter[] = [];
    const customer = await customerState(db, { userId: user.id, workspaceId: ws.id });
    const draft = await draftTouch(d.provider, ctx, customer, usage);
    let sent = false;
    let sendBlocked: string | null = mode.dry ? "dry (SUBSCRIBER_SUCCESS_DRY)" : decision.touch ? null : `blocked: ${decision.blockedBy.join("; ")}`;
    const secret = env.LIFECYCLE_EMAIL_SECRET;
    if (!sendBlocked && !draft.ok) sendBlocked = `failed verification: ${draft.problems.join("; ").slice(0, 400)}`;
    if (!sendBlocked && !secret) sendBlocked = "LIFECYCLE_EMAIL_SECRET unset";
    if (!sendBlocked && secret) {
      const unsubUrl = `${appUrl(env)}/api/ads/email-unsubscribe?t=${signEmailToken({ p: "unsub", u: user.id }, secret)}`;
      const claim = await db.adsEvent.create({ data: { name: "email_sent", userId: user.id, workspaceId: ws.id, props: { kind: `${SS_EMAIL_KIND_PREFIX}${cand.kind}`, key: cand.key, subject: draft.subject, source: "subscriber_success" } } });
      try {
        await d.send({ to: user.email, from: `Ozzy from Komendly <${AGENT_MAILBOX}>`, replyTo: AGENT_MAILBOX, subject: draft.subject, text: `${draft.body}\n\n--\nDon't want these emails? Unsubscribe: ${unsubUrl}`, html: "", headers: unsubscribeHeaders(unsubUrl) });
        sent = true;
      } catch (e) {
        await db.adsEvent.delete({ where: { id: claim.id } }).catch(() => undefined);
        sendBlocked = `send failed: ${errMsg(e)}`.slice(0, 300);
      }
    }
    await db.adsEvent.create({ data: { name: SS_TOUCH_EVENT, workspaceId: ws.id, userId: user.id, props: {
      kind: cand.kind, key: cand.key, reason: cand.reason, dry: mode.dry, sent, sendBlocked, blockedBy: decision.blockedBy, nextAllowedAt: decision.nextAllowedAt?.toISOString() ?? null,
      subject: draft.subject, text: draft.body, verified: draft.ok, problems: draft.problems, verdicts: draft.verdicts, boost: ctx.boost ? { credits: ctx.boost.credits, expiresAt: ctx.boost.expiresAt.toISOString(), ledgerId: mode.dry ? null : ctx.boost.key } : null,
      tokens: usage.reduce((n, u) => n + ((u as { inputTokens?: number }).inputTokens ?? 0) + ((u as { outputTokens?: number }).outputTokens ?? 0), 0),
    } as unknown as Prisma.InputJsonValue } });
  }

  const wp: WorkspacePlan = {
    workspaceId: ws.id, email: user.email, health, fullness, remakes,
    touch: { candidates: decision.candidates, chosen: decision.touch?.kind ?? null, blockedBy: decision.blockedBy, nextAllowedAt: decision.nextAllowedAt?.toISOString() ?? null },
    boost: { decision: boost.boost ? { ...boost.boost, expiresAt: boost.boost.expiresAt.toISOString() } : null, why: boost.why },
  };
  const hash = createHash("sha1").update(JSON.stringify({ ...wp, health: { score: health.score, reasons: health.reasons.map((r) => r.code) } })).digest("hex").slice(0, 16);
  const lastPlan = await db.adsEvent.findFirst({ where: { workspaceId: ws.id, name: SS_PLAN_EVENT }, orderBy: { createdAt: "desc" }, select: { props: true, createdAt: true } });
  if (!lastPlan || o(lastPlan.props).hash !== hash || utcDay(lastPlan.createdAt) !== utcDay(now)) {
    await db.adsEvent.create({ data: { name: SS_PLAN_EVENT, workspaceId: ws.id, userId: user.id, props: { ...wp, hash, dry: mode.dry, remakeLive: mode.remake } as unknown as Prisma.InputJsonValue } });
  }
  return { plan: wp, drafted };
}

export function startSubscriberSuccessLoop(d: SubSuccessDeps): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await subscriberSuccessTick(d);
      if (!r.skipped) log("info", "subscriber success tick", { workspaces: r.workspaces, remakes: r.plans.reduce((n, p) => n + p.remakes.length, 0) });
    } catch (e) { log("error", "subscriber success tick failed", { error: errMsg(e) }); } finally { running = false; }
  };
  const first = setTimeout(() => void tick(), 180_000);
  const timer = setInterval(() => void tick(), SS_TICK_MS);
  return () => { clearTimeout(first); clearInterval(timer); };
}

/** Payment must follow a live, acknowledged reply on that exact workspace and inquiry. */
export async function recentService(db: Db, workspaceId: string, paidAt: Date | null, now: Date) {
  const since = new Date(Math.max(now.getTime() - 30 * DAY, paidAt?.getTime() ?? 0));
  const payments = await db.growthPayment.findMany({
    where: {
      workspaceId, mode: "live", link: "reference", status: "paid", refundedMinor: 0, amountMinor: { gt: 0 },
      occurredAt: { gte: since, lte: now },
      opportunity: { workspaceId, mode: "live", mergedIntoId: null, outcome: "won", outcomeEvidence: "provider", outcomeLink: "reference" },
    },
    select: { occurredAt: true, opportunity: { select: { attempts: {
      where: { workspaceId, mode: "live", state: { in: ["sent", "confirmed"] }, providerRef: { not: null }, sentAt: { gte: since, lte: now } },
      select: { sentAt: true, providerRef: true },
    } } } },
  });
  return payments.some(p => p.opportunity?.attempts.some(a => a.providerRef?.trim() && a.sentAt && a.sentAt < p.occurredAt));
}
