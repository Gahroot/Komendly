// Customer organic content (Facebook Page + Instagram) for the customer's OWN accounts. Flag `sys_customer_organic` (missing/off, or
// ORGANIC_DRY_RUN=1 = DRY RUN: logs what it would plan/publish and does nothing). Three ticks in one loop:
//  plan     (hourly)  per workspace: evidence-backed ideas -> caption -> guard + review gate -> ContentItem (approval_pending, or scheduled when
//                     the owner chose auto_within_policy and agreed). Skips weeks with no evidence-backed idea.
//  publish  (5 min)   due, approved items -> publishFacebook/publishInstagram (src/lib/kly/social-core.ts). Claim-before-send: a ContentPost row
//                     (unique per item + channel) is created BEFORE the Graph call; ambiguous outcomes are "unconfirmed" and never auto-retried.
//                     Token/permission errors -> connection needs_reconnect + owner email. Facebook ok / Instagram fail = item "partial".
//  insights (daily)   reads post insights only when the granted scopes allow it, stores ContentInsight (measured only) that feeds the planner.
// Meta has not approved organic permissions for general use: workspaces whose token lacks the scopes are simply never published to.
import type { Prisma } from "@prisma/client";
import sharp from "sharp";
import { decryptToken, tokenKey } from "../../../src/lib/ads/meta/core/crypto";
import { parseBrief } from "../../../src/lib/owner-growth/contracts";
import {
  CHANNELS, ORGANIC_EVENTS, ORGANIC_FLAG, canPublish, canReadInsights, classifyFailure, rollupStatus, type Channel, type ChannelResult, type Policy,
} from "../../../src/lib/growth/organic/customer-contracts";
import { guardCaption, reviewExtraRules } from "../../../src/lib/growth/organic/customer-guard";
import {
  CAPTION_JSON_SCHEMA, allowedFacts, captionPrompt, normalizeMetrics, planWeek, seedCaptions, weekLabel, localDay,
  type OrganicMeasure, type PlannedIdea, type PlannerAsset, type PlannerBrief, type RecentItem,
} from "../../../src/lib/growth/organic/customer-planner";
import { claimDecision, failureText, itemBlock, ownerErrorText, publishableChannels } from "../../../src/lib/growth/organic/customer-publish-core";
import { igReelInsights, publishFacebook, publishFacebookReel, publishInstagram, publishInstagramReel, type FetchFn } from "../../../src/lib/kly/social-core";
import type { Db } from "../db";
import { errMsg, log } from "../log";
import type { AIProvider } from "../providers/types";
import type { Storage } from "../storage/s3";
import { gate } from "./review-gate";

const DEFAULT_GRAPH_VERSION = "v25.0";
const DAY = 86_400_000;
const URL_TTL_SECONDS = 3600;

export interface OrganicDeps {
  db: Db;
  storage: Storage;
  /** Text model for caption polish + the review gate. null = deterministic captions, never auto-scheduled (the owner must approve). */
  provider: AIProvider | null;
  /** Owner email (reconnect, unconfirmed, missed slot). */
  notify: (m: { to: string; subject: string; text: string }) => Promise<void>;
  env: NodeJS.ProcessEnv;
  now: Date;
  fetch?: FetchFn;
  sleep?: (ms: number) => Promise<void>;
}

export async function organicLive(d: Pick<OrganicDeps, "db" | "env">): Promise<boolean> {
  if (d.env.ORGANIC_DRY_RUN === "1") return false;
  try { return (await d.db.adsFeatureFlag.findUnique({ where: { key: ORGANIC_FLAG } }))?.enabled === true; } catch { return false; }
}

const asChannels = (a: readonly string[]): Channel[] => a.filter((c): c is Channel => (CHANNELS as readonly string[]).includes(c));
function toPolicy(p: { postsPerWeek: number; channels: string[]; prohibitedTopics: string[]; brandRules: string[]; review: string; autoAgreedAt: Date | null; paused: boolean; timezone: string; postHour: number }): Policy {
  return { postsPerWeek: p.postsPerWeek, channels: asChannels(p.channels), prohibitedTopics: p.prohibitedTopics, brandRules: p.brandRules, review: p.review === "auto_within_policy" ? "auto_within_policy" : "approve_each", autoAgreed: !!p.autoAgreedAt, paused: p.paused, timezone: p.timezone, postHour: p.postHour };
}
const isGrowthPaused = async (db: Db, workspaceId: string) => (await db.growthService.findUnique({ where: { workspaceId }, select: { status: true } }))?.status === "paused";

async function ownerEmail(db: Db, workspaceId: string): Promise<string | null> {
  const svc = await db.growthService.findUnique({ where: { workspaceId }, select: { notifyEmail: true } });
  if (svc?.notifyEmail) return svc.notifyEmail;
  const ws = await db.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } });
  return ws ? (await db.user.findUnique({ where: { id: ws.ownerId }, select: { email: true } }))?.email ?? null : null;
}
async function tell(d: OrganicDeps, workspaceId: string, subject: string, text: string): Promise<void> {
  const to = await ownerEmail(d.db, workspaceId);
  if (!to) { log("info", "organic owner notice (no recipient)", { workspaceId, subject }); return; }
  await d.notify({ to, subject, text: `${text}\n\nOpen your content calendar: https://www.komendly.com/ads/growth\n\n— Ozzy` }).catch((e) => log("warn", "organic owner notice failed", { error: errMsg(e) }));
}

interface WorkspaceFacts { brief: PlannerBrief; websiteFacts: string[]; confirmed: boolean }
async function loadFacts(db: Db, workspaceId: string): Promise<WorkspaceFacts> {
  const [svc, bp, ws] = await Promise.all([
    db.growthService.findUnique({ where: { workspaceId }, select: { brief: true, briefConfirmedAt: true } }),
    db.brandProfile.findFirst({ where: { workspaceId }, orderBy: { updatedAt: "desc" }, select: { name: true, facts: true } }),
    db.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
  ]);
  const b = parseBrief(svc?.brief);
  const websiteFacts = (Array.isArray(bp?.facts) ? (bp.facts as Array<{ claim?: unknown }>) : []).map((f) => (typeof f?.claim === "string" ? f.claim : "")).filter(Boolean);
  return { confirmed: !!svc?.briefConfirmedAt, websiteFacts, brief: { businessName: b.businessName || bp?.name || ws?.name || "our business", services: b.services, facts: b.facts, offer: b.offer, bookingUrl: b.bookingUrl, serviceArea: b.serviceArea } };
}

const isQcPass = (r: unknown) => !!r && typeof r === "object" && (r as { pass?: unknown }).pass === true;
async function loadAssets(db: Db, workspaceId: string, allowReels: boolean): Promise<PlannerAsset[]> {
  const ads = await db.ad.findMany({ where: { workspaceId, status: "ready", run: { kind: { not: "gift" } } }, include: { assets: true }, orderBy: [{ run: { createdAt: "desc" } }, { index: "asc" }], take: 60 });
  const out: PlannerAsset[] = [];
  for (const a of ads) {
    if (!isQcPass(a.qcReport) || !a.headline) continue;
    const pick = (ratio: string, video: boolean) => a.assets.find((x) => x.ratio === ratio && (video ? x.mime === "video/mp4" : /^image\/(png|jpeg)$/.test(x.mime)));
    const img = pick("1:1", false) ?? pick("4:5", false);
    const vid = allowReels ? pick("9:16", true) : undefined;
    for (const x of [img, vid]) if (x) out.push({ adId: a.id, assetId: x.id, ratio: x.ratio, mime: x.mime, storageKey: x.storageKey, headline: a.headline, body: a.body, cta: a.cta });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------- plan

export interface PlanTickResult { dry: boolean; workspaces: number; created: number; wouldPlan: number }

export async function organicPlanTick(d: OrganicDeps): Promise<PlanTickResult> {
  const { db, now } = d;
  const live = await organicLive(d);
  const policies = await db.organicPolicy.findMany({ where: { paused: false, channels: { isEmpty: false } }, take: 200 });
  const r: PlanTickResult = { dry: !live, workspaces: 0, created: 0, wouldPlan: 0 };
  const allowReels = d.env.ORGANIC_REELS === "1";
  for (const pr of policies) {
    const conn = await db.organicConnection.findUnique({ where: { workspaceId: pr.workspaceId } });
    if (!conn || conn.status !== "connected" || (await isGrowthPaused(db, pr.workspaceId))) continue;
    const policy = toPolicy(pr);
    const week = weekLabel(new Date(`${localDay(now, policy.timezone)}T12:00:00Z`));
    const existing = await db.contentPlan.findUnique({ where: { workspaceId_week: { workspaceId: pr.workspaceId, week } } });
    if (existing && (existing.status === "planned" || now.getTime() - existing.createdAt.getTime() < 20 * 3_600_000)) continue;
    r.workspaces++;
    if (!live) { r.wouldPlan++; continue; }
    try {
      r.created += await planWorkspace(d, pr.workspaceId, policy, conn, week, existing?.id ?? null, allowReels);
    } catch (e) {
      log("warn", "organic plan failed", { workspaceId: pr.workspaceId, error: errMsg(e) });
    }
  }
  if (!live && r.wouldPlan) log("info", "organic plan (dry run)", { wouldPlan: r.wouldPlan });
  return r;
}

async function planWorkspace(d: OrganicDeps, workspaceId: string, policy: Policy, conn: { grantedScopes: string[]; igUserId: string | null }, week: string, replaceId: string | null, allowReels: boolean): Promise<number> {
  const { db, now } = d;
  const facts = await loadFacts(db, workspaceId);
  if (!facts.confirmed) return 0; // never post from an unconfirmed brief
  const publishable = CHANNELS.filter((c) => canPublish(c, conn.grantedScopes, !!conn.igUserId));
  const [assets, perfRows, mandate, insights, recent] = await Promise.all([
    loadAssets(db, workspaceId, allowReels),
    db.adPerformanceDay.findMany({ where: { workspaceId, adId: { not: null }, day: { gte: new Date(now.getTime() - 60 * DAY).toISOString().slice(0, 10) } }, select: { adId: true, impressions: true, clicks: true, leads: true } }),
    db.marketingMandate.findUnique({ where: { workspaceId }, select: { status: true, state: true } }),
    db.contentInsight.findMany({ where: { workspaceId, unavailable: false }, include: { item: { select: { ideaKey: true, ideaKind: true } } }, take: 300 }),
    db.contentItem.findMany({ where: { workspaceId, scheduledFor: { gte: new Date(now.getTime() - 60 * DAY) } }, select: { ideaKey: true, assetRefs: true, scheduledFor: true, status: true } }),
  ]);
  const measures: OrganicMeasure[] = insights.flatMap((i) => {
    const n = normalizeMetrics(i.channel as Channel, (i.metrics ?? {}) as Record<string, number>);
    return n.reach === null ? [] : [{ ideaKey: i.item.ideaKey, ideaKind: i.item.ideaKind, channel: i.channel as Channel, reach: n.reach, engagements: n.engagements }];
  });
  const recentItems: RecentItem[] = recent.map((x) => ({ ideaKey: x.ideaKey, adId: ((x.assetRefs ?? {}) as { adId?: string }).adId ?? null, scheduledFor: x.scheduledFor, status: x.status }));
  const plan = planWeek({
    now, workspaceId, brief: facts.brief, websiteFacts: facts.websiteFacts, assets,
    paid: { paused: !!mandate && (mandate.status !== "active" || mandate.state === "paused" || mandate.state === "stopped"), perf: perfRows.flatMap((p) => (p.adId ? [{ adId: p.adId, impressions: p.impressions, clicks: p.clicks, leads: p.leads }] : [])) },
    measures, recent: recentItems, policy, publishable, allowReels,
  });
  const allFacts = allowedFacts({ brief: facts.brief, websiteFacts: facts.websiteFacts });
  const evidence: Record<string, unknown> = { skipped: plan.skipped, measuredTopics: measures.length, paidAdsMeasured: perfRows.length };
  const planRow = replaceId
    ? await db.contentPlan.update({ where: { id: replaceId }, data: { status: plan.status, rationale: plan.rationale, evidence: evidence as Prisma.InputJsonValue, createdAt: now } })
    : await db.contentPlan.create({ data: { workspaceId, week, status: plan.status, rationale: plan.rationale, evidence: evidence as Prisma.InputJsonValue } });
  let created = 0;
  const dropped: Array<{ idea: string; reason: string }> = [];
  for (const idea of plan.ideas) {
    const built = await buildItem(d, workspaceId, idea, facts.brief, allFacts, policy);
    if (!built.ok) { dropped.push({ idea: idea.ideaKey, reason: built.reason }); continue; }
    const auto = policy.review === "auto_within_policy" && policy.autoAgreed && built.reviewed;
    try {
      await db.contentItem.create({
        data: {
          workspaceId, planId: planRow.id, channels: idea.channels, format: idea.format, captions: built.captions as Prisma.InputJsonValue,
          assetRefs: { adId: idea.asset.adId, assetId: idea.asset.assetId, ratio: idea.asset.ratio, storageKey: idea.asset.storageKey, mime: idea.asset.mime, headline: idea.asset.headline, body: idea.asset.body, cta: idea.asset.cta, source: "ad" } as Prisma.InputJsonValue,
          scheduledFor: idea.scheduledFor, status: auto ? "scheduled" : "approval_pending", rationale: `${idea.rationale}${built.reviewed ? "" : " (automatic review was unavailable, so it needs your approval)"}`,
          objective: { goal: "grow awareness and enquiries for the business", paidLink: idea.ideaKind === "paid_winner" ? { adId: idea.asset.adId } : null } as Prisma.InputJsonValue,
          ideaKey: idea.ideaKey, ideaKind: idea.ideaKind, idempotencyKey: idea.idempotencyKey,
          approvedAt: auto ? now : null,
        },
      });
      created++;
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e; // already planned: idempotent
    }
  }
  if (dropped.length) await db.contentPlan.update({ where: { id: planRow.id }, data: { evidence: { ...evidence, dropped } as Prisma.InputJsonValue } });
  await db.adsEvent.create({ data: { name: ORGANIC_EVENTS.planned, workspaceId, props: { week, created, status: plan.status, dropped: dropped.length } } }).catch(() => undefined);
  return created;
}

type Built = { ok: true; captions: Partial<Record<Channel, string>>; reviewed: boolean } | { ok: false; reason: string };

/** Caption per channel: deterministic seed, optionally polished by the AI, then the deterministic guard, then the review gate. */
async function buildItem(d: OrganicDeps, workspaceId: string, idea: PlannedIdea, brief: PlannerBrief, facts: string[], policy: Policy): Promise<Built> {
  const seeds = seedCaptions(idea, brief);
  const ideaFacts = [...facts, idea.asset.headline, idea.asset.body ?? "", idea.asset.cta ?? ""].filter(Boolean);
  const ctx = { facts: ideaFacts, allowedUrls: brief.bookingUrl ? [brief.bookingUrl] : [], prohibitedTopics: policy.prohibitedTopics };
  const captions: Partial<Record<Channel, string>> = {};
  let reviewed = !!d.provider;
  for (const ch of idea.channels) {
    let caption = seeds[ch] ?? "";
    if (d.provider) {
      try {
        const link = ch === "facebook" && brief.bookingUrl ? caption.match(/https?:\/\/\S+/)?.[0] : undefined;
        const p = captionPrompt(idea, ch, brief, ideaFacts, policy);
        const out = await d.provider.text({ system: p.system, prompt: p.prompt, jsonSchema: CAPTION_JSON_SCHEMA as unknown as Record<string, unknown>, reasoning: "low", signal: AbortSignal.timeout(90_000) });
        const written = String((out.json as { caption?: unknown } | undefined)?.caption ?? "").trim();
        const candidate = written ? `${written}${link ? `\n\n${link}` : ""}` : "";
        if (candidate && guardCaption(candidate, ch, ctx).length === 0) caption = candidate; // else keep the deterministic seed
      } catch (e) {
        log("info", "organic caption polish skipped", { error: errMsg(e).slice(0, 120) });
      }
    }
    const bad = guardCaption(caption, ch, ctx);
    if (bad.length) return { ok: false, reason: `${ch}: ${bad[0]}` };
    if (d.provider) {
      const v = await gate(d.db, d.provider, { system: "customer_organic", kind: "social_post", itemKey: `${workspaceId}:${idea.idempotencyKey}:${ch}`, content: caption, facts: ideaFacts.join("\n"), extraRules: reviewExtraRules(policy, brief.businessName) });
      if (!v.approved) return { ok: false, reason: `${ch}: review gate: ${v.verdict.reasons[0] ?? "rejected"}` };
    } else reviewed = false;
    captions[ch] = caption;
  }
  return { ok: true, captions, reviewed };
}

// ---------------------------------------------------------------------------------------------------- publish

export interface PublishTickResult { dry: boolean; due: number; posted: number; failed: number; wouldPublish: number }
interface Refs { adId: string; storageKey: string; mime: string; ratio: string }

export async function organicPublishTick(d: OrganicDeps): Promise<PublishTickResult> {
  const { db, now } = d;
  const live = await organicLive(d);
  const due = await db.contentItem.findMany({ where: { status: { in: ["scheduled", "partial"] }, scheduledFor: { lte: now } }, orderBy: { scheduledFor: "asc" }, take: 25, include: { posts: true } });
  const r: PublishTickResult = { dry: !live, due: due.length, posted: 0, failed: 0, wouldPublish: 0 };
  if (!live) {
    r.wouldPublish = due.length;
    if (due.length) log("info", "organic publish (dry run): would publish", { items: due.length });
    return r;
  }
  for (const item of due) {
    try {
      await publishItem(d, item, r);
    } catch (e) {
      log("warn", "organic publish item failed", { itemId: item.id, error: errMsg(e) });
    }
  }
  return r;
}

type ItemWithPosts = Prisma.ContentItemGetPayload<{ include: { posts: true } }>;

async function publishItem(d: OrganicDeps, item: ItemWithPosts, r: PublishTickResult): Promise<void> {
  const { db, now } = d;
  const [pr, conn, paused] = await Promise.all([
    db.organicPolicy.findUnique({ where: { workspaceId: item.workspaceId } }),
    db.organicConnection.findUnique({ where: { workspaceId: item.workspaceId } }),
    isGrowthPaused(db, item.workspaceId),
  ]);
  const channels = asChannels(item.channels);
  const block = itemBlock({ status: item.status, scheduledFor: item.scheduledFor, channels }, pr ? { paused: pr.paused, channels: asChannels(pr.channels) } : null, conn ? { status: conn.status, grantedScopes: conn.grantedScopes, igLinked: !!conn.igUserId } : null, paused, now);
  if (block) {
    if (block.terminal) {
      await db.contentItem.updateMany({ where: { id: item.id, status: { in: ["scheduled", "partial"] } }, data: { status: item.posts.some((p) => p.status === "posted") ? "partial" : "failed", error: ownerErrorText("missed", channels[0] ?? "facebook") } });
      await db.adsEvent.create({ data: { name: ORGANIC_EVENTS.failed, workspaceId: item.workspaceId, props: { itemId: item.id, reason: "missed_slot" } } }).catch(() => undefined);
    }
    return;
  }
  if (!pr || !conn) return;
  const { ok } = publishableChannels({ status: item.status, scheduledFor: item.scheduledFor, channels }, { paused: pr.paused, channels: asChannels(pr.channels) }, { status: conn.status, grantedScopes: conn.grantedScopes, igLinked: !!conn.igUserId });
  if (ok.length === 0) return;

  // Optimistic lock: if the owner edited/skipped/paused the item since we read it, updatedAt moved and we do nothing this tick.
  const lock = await db.contentItem.updateMany({ where: { id: item.id, updatedAt: item.updatedAt, status: { in: ["scheduled", "partial"] } }, data: { error: null } });
  if (lock.count === 0) return;

  // Re-run the deterministic guard on exactly what will be sent (an edit could have bypassed the planner).
  const facts = await loadFacts(db, item.workspaceId);
  const refs = item.assetRefs as unknown as Refs & { headline?: string; body?: string | null; cta?: string | null };
  const factTexts = [...allowedFacts({ brief: facts.brief, websiteFacts: facts.websiteFacts }), refs.headline ?? "", refs.body ?? "", refs.cta ?? ""].filter(Boolean);
  const caps = (item.captions ?? {}) as Partial<Record<Channel, string>>;
  const ctx = { facts: factTexts, allowedUrls: facts.brief.bookingUrl ? [facts.brief.bookingUrl] : [], prohibitedTopics: pr.prohibitedTopics };
  for (const ch of ok) {
    const bad = guardCaption(caps[ch] ?? "", ch, ctx);
    if (bad.length) {
      await db.contentItem.update({ where: { id: item.id }, data: { status: "failed", error: `Blocked by the claims check: ${bad[0]}` } });
      return;
    }
  }

  let token: string;
  try { token = decryptToken(conn.pageTokenEnc, tokenKey(d.env.ADS_TOKEN_KEY)); } catch (e) { log("warn", "organic: cannot read token", { workspaceId: item.workspaceId, error: errMsg(e) }); return; }
  const version = d.env.META_GRAPH_VERSION || DEFAULT_GRAPH_VERSION;
  const f = d.fetch ?? fetch;

  for (const ch of ok) {
    const row = item.posts.find((p) => p.channel === ch);
    const decision = claimDecision(row ? { status: row.status as "posting", attempts: row.attempts, error: row.error, updatedAt: row.updatedAt } : undefined, now);
    if (decision.action === "skip") continue;
    if (decision.action === "mark_unconfirmed" && row) {
      const u = await db.contentPost.updateMany({ where: { id: row.id, status: "posting" }, data: { status: "unconfirmed", error: ownerErrorText("unconfirmed", ch) } });
      if (u.count) await tell(d, item.workspaceId, "Check your page: a post may have gone out", ownerErrorText("unconfirmed", ch));
      continue;
    }
    let claimId: string;
    if (decision.action === "create") {
      try { claimId = (await db.contentPost.create({ data: { itemId: item.id, workspaceId: item.workspaceId, channel: ch } })).id; } catch { continue; } // lost the race
    } else if (row) {
      const u = await db.contentPost.updateMany({ where: { id: row.id, status: "failed", updatedAt: row.updatedAt }, data: { status: "posting", error: null, attempts: { increment: row.error?.startsWith("auth:") ? 0 : 1 } } });
      if (u.count === 0) continue;
      claimId = row.id;
    } else continue;

    try {
      const signal = AbortSignal.timeout(300_000);
      const id = await sendOne(d, { ch, refs, caption: caps[ch] ?? "", token, version, f, signal, pageId: conn.pageId, igUserId: conn.igUserId ?? "", itemId: item.id, format: item.format });
      await db.contentPost.update({ where: { id: claimId }, data: { status: "posted", postId: id, error: null } });
      await db.adsEvent.create({ data: { name: ORGANIC_EVENTS.published, workspaceId: item.workspaceId, props: { itemId: item.id, channel: ch, postId: id } } }).catch(() => undefined);
      r.posted++;
    } catch (e) {
      const msg = errMsg(e);
      const kind = classifyFailure(msg);
      r.failed++;
      await db.contentPost.update({ where: { id: claimId }, data: { status: kind === "unconfirmed" ? "unconfirmed" : "failed", error: failureText(kind, msg) } });
      await db.adsEvent.create({ data: { name: kind === "unconfirmed" ? ORGANIC_EVENTS.unconfirmed : ORGANIC_EVENTS.failed, workspaceId: item.workspaceId, props: { itemId: item.id, channel: ch, kind, error: msg.slice(0, 300) } } }).catch(() => undefined);
      if (kind === "auth") await markNeedsReconnect(d, item.workspaceId, msg);
      if (kind === "unconfirmed") await tell(d, item.workspaceId, "Check your page: a post may have gone out", ownerErrorText("unconfirmed", ch));
      if (kind === "auth") break; // same token for every channel
    }
  }
  await rollup(db, item.id, channels, now);
}

async function markNeedsReconnect(d: OrganicDeps, workspaceId: string, reason: string): Promise<void> {
  const reasonText = `Meta rejected the saved access: ${reason.slice(0, 200)}`;
  await d.db.organicConnection.updateMany({ where: { workspaceId, status: "connected" }, data: { status: "needs_reconnect", statusReason: reasonText } });
  await d.db.adsEvent.create({ data: { name: ORGANIC_EVENTS.needsReconnect, workspaceId, props: { reason: reason.slice(0, 300) } } }).catch(() => undefined);
  // One owner email per outage: compare-and-set before sending.
  const claim = await d.db.organicConnection.updateMany({ where: { workspaceId, reconnectNoticeAt: null }, data: { reconnectNoticeAt: d.now } });
  if (claim.count) await tell(d, workspaceId, "Reconnect your Facebook/Instagram to keep posting", "Komendly can no longer post to your Facebook Page / Instagram account: the access it was given expired or was removed. Posts are on hold (nothing was lost). Reconnect on your content calendar and they will go out.");
}

async function rollup(db: Db, itemId: string, channels: Channel[], now: Date): Promise<void> {
  const posts = await db.contentPost.findMany({ where: { itemId } });
  const results: Partial<Record<Channel, ChannelResult>> = {};
  for (const p of posts) results[p.channel as Channel] = { status: p.status as ChannelResult["status"], postId: p.postId ?? undefined, error: p.error ?? undefined };
  let status = rollupStatus(channels, results);
  // A "failed" channel that can still retry keeps the item due; only terminal outcomes close it.
  const retryable = posts.some((p) => p.status === "failed" && !p.error?.startsWith("policy:") && (p.error?.startsWith("auth:") || p.attempts < 3));
  if (retryable && status === "failed") status = "scheduled";
  const firstPost = posts.find((p) => p.status === "posted")?.postId ?? null;
  const err = posts.filter((p) => p.status === "failed" || p.status === "unconfirmed").map((p) => p.error).filter(Boolean).join(" | ") || null;
  await db.contentItem.update({ where: { id: itemId }, data: { status, results: results as unknown as Prisma.InputJsonValue, providerPostId: firstPost, error: err, publishedAt: status === "published" ? now : undefined } });
}

async function toJpegUrl(d: OrganicDeps, itemId: string, refs: Refs): Promise<string> {
  if (refs.mime === "image/jpeg") return d.storage.presignGet(refs.storageKey, URL_TTL_SECONDS);
  const key = `organic/${itemId}/instagram.jpg`; // Instagram only takes JPEG
  const jpg = await sharp(await d.storage.get(refs.storageKey)).flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
  await d.storage.put(key, jpg, "image/jpeg");
  return d.storage.presignGet(key, URL_TTL_SECONDS);
}

async function sendOne(d: OrganicDeps, o: { ch: Channel; refs: Refs; caption: string; token: string; version: string; f: FetchFn; signal: AbortSignal; pageId: string; igUserId: string; itemId: string; format: string }): Promise<string> {
  const { ch, refs } = o;
  if (o.format === "reel") {
    const videoUrl = await d.storage.presignGet(refs.storageKey, URL_TTL_SECONDS);
    return ch === "facebook"
      ? publishFacebookReel({ f: o.f, version: o.version, pageId: o.pageId, token: o.token, videoUrl, caption: o.caption, signal: o.signal, sleep: d.sleep })
      : publishInstagramReel({ f: o.f, version: o.version, igUserId: o.igUserId, token: o.token, videoUrl, caption: o.caption, signal: o.signal, sleep: d.sleep });
  }
  if (ch === "facebook") return publishFacebook({ f: o.f, version: o.version, pageId: o.pageId, token: o.token, imageUrl: await d.storage.presignGet(refs.storageKey, URL_TTL_SECONDS), caption: o.caption, signal: o.signal });
  return publishInstagram({ f: o.f, version: o.version, igUserId: o.igUserId, token: o.token, imageUrl: await toJpegUrl(d, o.itemId, refs), caption: o.caption, signal: o.signal, sleep: d.sleep });
}

// ---------------------------------------------------------------------------------------------------- insights

export interface InsightsTickResult { dry: boolean; measured: number; unavailable: number }
const FB_POST_METRICS = ["post_total_media_view_unique", "post_media_view", "post_clicks", "post_reactions_like_total"];

async function fbPostMetrics(f: FetchFn, version: string, postId: string, token: string): Promise<{ metrics: Record<string, number>; errors: string[] }> {
  const settled = await Promise.all(
    FB_POST_METRICS.map(async (m) => {
      try {
        const u = new URL(`https://graph.facebook.com/${version}/${postId}/insights`);
        u.searchParams.set("metric", m); u.searchParams.set("access_token", token);
        const res = await f(u, { signal: AbortSignal.timeout(20_000) });
        const j = (await res.json().catch(() => ({}))) as { data?: Array<{ values?: Array<{ value?: unknown }> }>; error?: { message?: string } };
        if (!res.ok || j.error) throw new Error(j.error?.message ?? String(res.status));
        const n = Number(j.data?.[0]?.values?.[0]?.value);
        return { m, value: Number.isFinite(n) ? n : null, error: null };
      } catch (e) {
        return { m, value: null, error: `${m}: ${errMsg(e)}`.replace(/access_token=[^&\s]+/g, "access_token=…").slice(0, 200) };
      }
    }),
  );
  const metrics: Record<string, number> = {};
  const errors: string[] = [];
  for (const s of settled) {
    if (s.value !== null) metrics[s.m] = s.value;
    if (s.error) errors.push(s.error);
  }
  return { metrics, errors };
}

/** Daily: measured performance of published posts (>= 1 day old, < 21 days), only where the granted scopes allow reading insights. */
export async function organicInsightsTick(d: OrganicDeps): Promise<InsightsTickResult> {
  const { db, now } = d;
  const live = await organicLive(d);
  const r: InsightsTickResult = { dry: !live, measured: 0, unavailable: 0 };
  if (!live) return r;
  const posts = await db.contentPost.findMany({ where: { status: "posted", postId: { not: null }, createdAt: { gte: new Date(now.getTime() - 21 * DAY), lte: new Date(now.getTime() - DAY) } }, include: { item: { select: { format: true } } }, orderBy: { createdAt: "asc" }, take: 60 });
  if (!posts.length) return r;
  const version = d.env.META_GRAPH_VERSION || DEFAULT_GRAPH_VERSION;
  const f = d.fetch ?? fetch;
  const itemIds = [...new Set(posts.map((p) => p.itemId))];
  const workspaceIds = [...new Set(posts.map((p) => p.workspaceId))];
  const [prevRows, connRows] = await Promise.all([
    db.contentInsight.findMany({ where: { itemId: { in: itemIds } } }),
    db.organicConnection.findMany({ where: { workspaceId: { in: workspaceIds } } }),
  ]);
  const prevBy = new Map(prevRows.map((x) => [`${x.itemId}:${x.channel}`, x]));
  const connBy = new Map(connRows.map((c) => [c.workspaceId, c]));
  for (const p of posts) {
    const ch = p.channel as Channel;
    const prev = prevBy.get(`${p.itemId}:${ch}`);
    if (prev && now.getTime() - prev.measuredAt.getTime() < 2 * DAY) continue;
    const conn = connBy.get(p.workspaceId);
    if (!conn || conn.status !== "connected" || !canReadInsights(ch, conn.grantedScopes)) continue; // permission missing: shown to the owner, never guessed
    let token: string;
    try { token = decryptToken(conn.pageTokenEnc, tokenKey(d.env.ADS_TOKEN_KEY)); } catch { continue; }
    const out = ch === "instagram" ? await igReelInsights(f, version, p.postId!, token) : await fbPostMetrics(f, version, p.postId!, token);
    const none = Object.keys(out.metrics).length === 0;
    const data = { postId: p.postId!, metrics: out.metrics as Prisma.InputJsonValue, unavailable: none, error: none ? out.errors.slice(0, 2).join(" | ").slice(0, 400) || "no metrics returned" : null, measuredAt: now };
    await db.contentInsight.upsert({ where: { itemId_channel: { itemId: p.itemId, channel: ch } }, create: { itemId: p.itemId, workspaceId: p.workspaceId, channel: ch, ...data }, update: data });
    if (none) r.unavailable++; else r.measured++;
  }
  return r;
}

// ---------------------------------------------------------------------------------------------------- loop

export function startCustomerOrganicLoop(opts: { db: Db; storage: Storage; provider: AIProvider | null; notify: OrganicDeps["notify"]; env?: NodeJS.ProcessEnv }): () => void {
  const env = opts.env ?? process.env;
  const mk = (): OrganicDeps => ({ db: opts.db, storage: opts.storage, provider: opts.provider, notify: opts.notify, env, now: new Date() });
  const guarded = (name: string, fn: () => Promise<unknown>) => {
    let busy = false;
    return () => {
      if (busy) return;
      busy = true;
      fn().catch((e) => log("warn", `organic ${name} tick failed`, { error: errMsg(e) })).finally(() => { busy = false; });
    };
  };
  const pub = guarded("publish", () => organicPublishTick(mk()));
  const plan = guarded("plan", () => organicPlanTick(mk()));
  const ins = guarded("insights", () => organicInsightsTick(mk()));
  const timers = [setTimeout(pub, 150_000), setTimeout(plan, 200_000), setTimeout(ins, 260_000), setInterval(pub, 5 * 60_000), setInterval(plan, 60 * 60_000), setInterval(ins, 6 * 60 * 60_000)];
  return () => { for (const t of timers) { clearTimeout(t); clearInterval(t); } };
}
