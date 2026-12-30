// Kly sender: paced, warmed-up, plain-text cold email through the owner's Google Workspace mailboxes (SMTP),
// never Resend. Sends only with OUTBOUND_ENABLED=1 and the kill switch on (checked by the loop) and mailboxes set.
// Dry run (OUTBOUND_DRY_RUN=1 or the dry-run script) writes each would-be email to a folder and changes no lead.
import { inMonthlyTest, monthlyFit, monthlyMail, reserveMonthly } from './monthly-fit';
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import nodemailer from "nodemailer";
import { z } from "zod";
import { seasonalHookOf, signalOpener, signalsOf } from "./signals";
import { buildOutboundEmail, buildOutboundHtml, checkOutboundEmail, claimLink, DEFAULT_POSTAL_ADDRESS, emailImageUrl, unsubscribeHeaders, unsubscribeLink, type CopyVariant, type EmailFormat, type OutboundCopyContext } from "../../src/lib/ads/outbound/copy";
import { autoPauseReason, autoResumeDue, canSendNow, sendDayStart, DEFAULT_DOMAIN_DAILY_CAP, HEALTH_WINDOW, inBusinessHours, mailboxDayLimit, nextStep, parseMailboxes, sendGapMs, WARMUP_PAUSE_PREFIX, type MailboxEnv } from "../../src/lib/ads/outbound/policy";
import { autoPauseMailbox, loadMailboxes, MAILBOX_FAIL_LIMIT, mapPool, planRotation, syncEnvMailboxes, type RotationCandidate, type StoredMailbox } from "./mailboxes";
import { ask, type AIProvider } from "./ai";
import { chooseArm, landingArmId, type Dimension, type Rng } from "./arms";
import { LANDING_DIMENSION } from "../../src/lib/kly/landing-experiment";
import { activeNiches, audienceOf } from "./targets";
import type { Db } from "./db";
import { errMsg, log } from "./log";
import { adImageUrl, extendAssets, ON_CLICK_NOTE } from "./hook";
import { addCost, type KlySettingsRow } from "./settings";
import { warmupGates, type WarmupSettings } from "./warmup";
import { maybeProbe } from "./probe";
import { verifyEnabled } from "./verify";
import { leadSystemAllowed, isKlySystem, SYSTEM_EVENTS, systemEvent, systemVariant } from "./growth";
import { CAPPED_KINDS } from "./send-kinds";

/** Voice call outcomes that end the cold email sequence (no follow-up after the phone call settled it). */
export const VOICE_STOP_STATUSES = ["gift_yes", "info_requested", "not_interested", "opt_out"] as const;

export const DEFAULT_SENDER_NAME = "Ozzy at Komendly";
/** The only email-check verdict that may receive mail (hard rule: verified addresses only). */
export const SENDABLE_CHECK = "valid";
export function isSendableCheck(c: string | null | undefined): boolean {
  return c === SENDABLE_CHECK && verifyEnabled();
}
export const COPY_DIMENSIONS: Dimension[] = ["subject", "body", "followup", "format"];

export interface OutboundEnv {
  enabled: boolean;
  dryRun: boolean;
  dryRunDir: string;
  postalAddress: string;
  base: string;
  senderName: string;
  mailboxes: MailboxEnv[];
  mailboxError: string | null;
}

export function outboundEnv(env: NodeJS.ProcessEnv = process.env): OutboundEnv {
  const mb = parseMailboxes(env.OUTBOUND_MAILBOXES);
  return {
    enabled: env.OUTBOUND_ENABLED === "1",
    dryRun: env.OUTBOUND_DRY_RUN === "1",
    dryRunDir: env.OUTBOUND_DRY_RUN_DIR || path.resolve("kly-dry-run"),
    postalAddress: (env.OUTBOUND_POSTAL_ADDRESS ?? "").trim() || DEFAULT_POSTAL_ADDRESS,
    base: (env.OUTBOUND_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, ""),
    senderName: env.OUTBOUND_FROM?.trim() || DEFAULT_SENDER_NAME,
    mailboxes: mb.ok ? mb.mailboxes : [],
    mailboxError: mb.ok ? null : mb.error,
  };
}

/** Upsert OutboundMailbox state rows for the env mailboxes (password stays in env). */
export const syncMailboxes = syncEnvMailboxes;

/** Deterministic [0,1) from a string (the gap after a send comes from its id, so no state is kept in memory). */
export function fraction(seed: string): number {
  return createHash("sha256").update(seed).digest().readUInt32BE(0) / 2 ** 32;
}

type LeadRow = NonNullable<Awaited<ReturnType<Db["outboundLead"]["findFirst"]>>>;

/** The lead's copy arms (by dimension), choosing + returning missing ones. */
/** On-click lead: it has a gift page but no ad yet (Ozzy draws it when they open the link). */
export function isOnClickLead(lead: Pick<LeadRow, "adId" | "giftToken" | "qualityNotes">): boolean {
  return !lead.adId && Boolean(lead.giftToken) && lead.qualityNotes === ON_CLICK_NOTE;
}

export async function copyArms(db: Db, lead: Pick<LeadRow, "armIds" | "niche" | "adId" | "giftToken" | "qualityNotes"> & { id?: string }, rng: Rng, explorationPct: number): Promise<{ armIds: string[]; variant: CopyVariant; format: EmailFormat; used: Record<string, string> }> {
  const have = lead.armIds.length ? await db.klyArm.findMany({ where: { id: { in: lead.armIds }, status: { not: "retired" } } }) : [];
  const byDim = new Map(have.map((a) => [a.dimension, a]));
  for (const d of COPY_DIMENSIONS) {
    if (byDim.has(d)) continue;
    const a = await chooseArm(db, d, rng, explorationPct, audienceOf(lead.niche), isOnClickLead(lead) ? "on-click" : "prebuilt");
    if (a) byDim.set(d, a);
  }
  const tpl = (d: string) => {
    const c = byDim.get(d)?.content as { template?: unknown } | undefined;
    return typeof c?.template === "string" ? c.template : null;
  };
  const ids = new Set(lead.armIds);
  for (const a of byDim.values()) ids.add(a.id);
  // Gift-page experiment (fixed 50/50 by lead id, not the bandit): stamped with the copy arms at the first send.
  if (lead.id) {
    const landing = await db.klyArm.findMany({ where: { dimension: LANDING_DIMENSION }, select: { id: true, dimension: true, key: true, status: true } });
    const id = landingArmId(lead.id, lead.armIds, landing);
    if (id) ids.add(id);
  }
  const used: Record<string, string> = {};
  for (const [d, a] of byDim) used[d] = a.id;
  return { armIds: [...ids].sort(), variant: { subject: tpl("subject"), body: tpl("body"), followup: tpl("followup") }, format: (byDim.get("format")?.content as { format?: unknown } | undefined)?.format === "plain" ? "plain" : "html", used };
}

/** Copy-context fields from a lead's stored signals: one truthful opener sentence, else the seasonal hook. */
export function signalCopy(qualification: unknown, _now: Date): { signalLine: string | null; seasonalHook: string | null } {
  const sigs = signalsOf(qualification);
  return { signalLine: signalOpener(sigs), seasonalHook: seasonalHookOf(sigs) };
}

export interface Composed {
  ctx: OutboundCopyContext;
  subject: string;
  text: string;
  /** HTML alternative (format arm "html"), else null = plain text only. */
  html: string | null;
  source: "ai" | "fallback";
  error: string | null;
  costMicros: number;
}

/** Compose one email: template variant + compliance gate; an invalid variant falls back to the defaults. */
export async function composeFor(db: Db, _provider: AIProvider | null, cfg: OutboundEnv, lead: LeadRow, step: 1 | 2, senderName: string, arms: { variant: CopyVariant; format?: EmailFormat }, firstSubject?: string | null): Promise<Composed> {
  const ad = lead.adId ? await db.ad.findUnique({ where: { id: lead.adId }, select: { headline: true } }) : null;
  const first = step === 2 && firstSubject === undefined ? await db.outboundSend.findFirst({ where: { leadId: lead.id, step: 1, kind: "sequence" }, select: { subject: true } }) : null;
  const ctx: OutboundCopyContext = {
    step,
    businessName: lead.businessName,
    city: lead.city,
    niche: lead.niche,
    senderName,
    headline: ad?.headline ?? null,
    claimUrl: claimLink(cfg.base, lead.claimToken),
    unsubscribeUrl: unsubscribeLink(cfg.base, lead.unsubToken),
    postalAddress: cfg.postalAddress,
    variant: arms.variant,
    firstSubject: firstSubject !== undefined ? firstSubject : (first?.subject ?? null),
    ...signalCopy(lead.qualification, new Date()),
  };
  // Growth-system leads (review_gifts, new_business) use their own fixed copy, plain text, no fallback to the classic copy.
  const sys = systemVariant(lead);
  if (sys) {
    const sctx = { ...ctx, signalLine: null, seasonalHook: null, variant: sys };
    const smail = buildOutboundEmail(sctx);
    const serr = checkOutboundEmail(smail, sctx) ?? (step === 1 && !lead.giftToken ? "no gift page" : null);
    return { ctx: sctx, subject: smail.subject, text: smail.text, html: null, source: "fallback", error: serr, costMicros: 0 };
  }
  let used = ctx;
  let mail = buildOutboundEmail(ctx);
  let error = checkOutboundEmail(mail, ctx);
  if (error) {
    used = { ...ctx, variant: {} };
    mail = buildOutboundEmail(used);
    error = checkOutboundEmail(mail, used);
  }
  const onClick = isOnClickLead(lead);
  if (step === 1 && !lead.adId && !onClick) error = "no gift ad";
  let html: string | null = null;
  if ((arms.format ?? "html") === "html" && !error) {
    // On-click: a free preview card (no AI) that promises the drawing; otherwise the real hook ad.
    const full = onClick && lead.giftToken ? `${cfg.base}/api/ads/gift-public/${lead.giftToken}/preview` : await adImageUrl(db, cfg.base, lead);
    const img = full ? (onClick ? full : emailImageUrl(cfg.base, full.slice(cfg.base.length))) : null;
    html = buildOutboundHtml(used, { adImageUrl: img, businessName: lead.businessName, assetBase: cfg.base, onClick });
  }
  return { ctx: used, subject: mail.subject, text: mail.text, html, source: "fallback", error, costMicros: 0 };
}

/** Dry run: every ad_made lead -> one .txt with headers + body. No SMTP; leads unchanged (AI cost still counted). */
export async function writeDryRun(db: Db, provider: AIProvider | null, cfg: OutboundEnv, o: { leadIds?: string[]; rng: Rng; explorationPct: number }): Promise<string[]> {
  await mkdir(cfg.dryRunDir, { recursive: true });
  const leads = await db.outboundLead.findMany({ where: { status: "ad_made", ...(o.leadIds ? { id: { in: o.leadIds } } : {}) }, orderBy: { createdAt: "asc" } });
  const mbox = cfg.mailboxes[0];
  const fromAddr = mbox?.address ?? "ozzy@getkomendly.com";
  const fromName = mbox?.name ?? cfg.senderName;
  const files: string[] = [];
  for (const lead of leads) {
    const arms = await copyArms(db, lead, o.rng, o.explorationPct);
    const c = await composeFor(db, provider, cfg, lead, 1, fromName, arms);
    await addCost(db, lead.id, c.costMicros, new Date());
    const keys = await db.klyArm.findMany({ where: { id: { in: arms.armIds } }, select: { dimension: true, key: true } });
    const headers = unsubscribeHeaders(c.ctx.unsubscribeUrl, fromAddr);
    const file = path.join(cfg.dryRunDir, `${lead.domain.replace(/[^a-z0-9.-]/gi, "_")}.txt`);
    const doc = [
      `# DRY RUN (${c.error ? `WOULD REFUSE TO SEND: ${c.error}` : "would send"}); copy: ${c.source}`,
      `# Lead: ${lead.businessName} | ${lead.website} | ${lead.city}${lead.region ? `, ${lead.region}` : ""} | tz ${lead.timezone}`,
      `# Fit score: ${lead.score ?? "-"} | ad quality: ${lead.qualityScore ?? "-"}/10 (${lead.qualityNotes ?? ""})`,
      `# Arms: ${keys.map((k) => `${k.dimension}=${k.key}`).sort().join(", ")}`,
      `# Email found on: ${lead.emailFoundOn}`,
      `# Claim page: ${cfg.base}/gift/${lead.giftToken ?? "?"} (via ${c.ctx.claimUrl})`,
      `From: "${fromName}" <${fromAddr}>`,
      `To: ${lead.email}`,
      `Subject: ${c.subject}`,
      ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
      "",
      c.text,
      "",
      `# Follow-up (step 2, only if no reply/click after the follow-up delay), threaded:`,
      `Subject: ${buildOutboundEmail({ ...c.ctx, step: 2, firstSubject: c.subject }).subject}`,
      buildOutboundEmail({ ...c.ctx, step: 2, firstSubject: c.subject }).text,
      "",
    ].join("\n");
    await writeFile(file, doc);
    if (c.html) await writeFile(file.replace(/\.txt$/, ".html"), c.html);
    files.push(file);
  }
  return files;
}

export type Transport = (m: { from: string; to: string; subject: string; text: string; html?: string | null; messageId: string; headers: Record<string, string> }) => Promise<void>;

export function smtpTransport(m: MailboxEnv): Transport {
  return async (mail) => {
    const t = nodemailer.createTransport({
      host: m.smtpHost,
      port: m.smtpPort,
      secure: m.smtpPort === 465,
      auth: { user: m.user, pass: m.appPassword },
      connectionTimeout: 20_000,
      greetingTimeout: 20_000,
      socketTimeout: 60_000,
    });
    try {
      await t.sendMail({ from: mail.from, to: mail.to, subject: mail.subject, text: mail.text, ...(mail.html ? { html: mail.html } : {}), messageId: mail.messageId, headers: mail.headers });
    } finally {
      t.close();
    }
  };
}

export interface SenderDeps {
  db: Db;
  provider: AIProvider | null;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  transport?: (m: MailboxEnv) => Transport;
  /** Warm-up tag secret: when set, ~1 in 10 cold sends from rented mailboxes is copied to our own inbox (probe.ts). */
  probeSecret?: string;
  rng: Rng;
  /** Effective daily volume across all mailboxes (autoscale). */
  dailyVolume: number;
  followUpDays: number;
  maxSteps: number;
  explorationPct: number;
  /** Preloaded mailboxes (env + DB store); loaded here when absent. */
  mailboxes?: StoredMailbox[];
  /** Kly warm-up knobs: rented mailboxes in warm-up send cold only once warmupReadiness passes (policy.ts). */
  warmup?: WarmupSettings | KlySettingsRow;
  /** Mailbox id -> consecutive SMTP login failures (MailRuntime.smtpAuthFails); at MAILBOX_FAIL_LIMIT the box is auto-paused. */
  authFails?: Map<string, number>;
}

/** An SMTP error that means the mailbox's login is bad (not the recipient's fault). */
export function isSmtpAuthError(e: unknown): boolean {
  const x = e as { code?: unknown; responseCode?: unknown } | null;
  if (x && (x.code === "EAUTH" || x.responseCode === 535 || x.responseCode === 534)) return true;
  return /\b(535|534)\b|authentication (failed|unsuccessful|credentials invalid)|invalid login|username and password not accepted|auth(entication)? required/i.test(errMsg(e));
}

/** Sends started per tick (all mailboxes together) and how many SMTP sends run at once. */
export const MAX_SENDS_PER_TICK = 25;
export const SEND_CONCURRENCY = 5;
const DAY_MS = 86_400_000;

/**
 * One sender tick, bounded for hundreds of mailboxes: a handful of batched queries, health/auto-pause only for mailboxes
 * with recent bounces/complaints, a fair rotation across domains + mailboxes (per-domain daily cap), then at most
 * MAX_SENDS_PER_TICK sends with SEND_CONCURRENCY in flight. Follow-ups always go out from the lead's own mailbox.
 */
export async function senderTick(deps: SenderDeps): Promise<Array<{ mailbox: string; result: string }>> {
  const cfg = outboundEnv(deps.env);
  const now = deps.now?.() ?? new Date();
  if (!cfg.enabled || cfg.dryRun) return [];
  if (cfg.mailboxError) log("warn", "kly mailboxes", { error: cfg.mailboxError });
  const boxes = deps.mailboxes ?? (await loadMailboxes(deps.db, deps.env));
  if (boxes.length === 0) return [];
  const { db } = deps;
  const out: Array<{ mailbox: string; result: string }> = [];
  const ids = boxes.map((b) => b.id);
  const dayStart = sendDayStart(now);

  // Health: only mailboxes with a bounce/complaint in the last week can change state; paused-auto ones may resume.
  const flagged = new Set((await db.outboundSend.groupBy({ by: ["mailboxId"], where: { mailboxId: { in: ids }, dryRun: false, kind: { in: CAPPED_KINDS }, sentAt: { gte: new Date(now.getTime() - 7 * DAY_MS) }, OR: [{ bounced: true }, { complained: true }] } })).map((g) => g.mailboxId));
  for (const b of boxes) {
    const autoPaused = b.row.paused && Boolean(b.row.pausedReason?.startsWith("auto:"));
    if (!flagged.has(b.id) && !autoPaused) continue;
    const r = await mailboxHealth(db, b, now);
    if (r) out.push({ mailbox: b.address, result: r });
  }

  const domainRows = await db.outboundDomain.findMany({ where: { domain: { in: [...new Set(boxes.map((b) => b.domain))] } } });
  const domainOf = new Map(domainRows.map((d) => [d.domain, d]));
  const counts = await db.outboundSend.groupBy({ by: ["mailboxId"], where: { mailboxId: { in: ids }, dryRun: false, kind: { in: CAPPED_KINDS }, sentAt: { gte: dayStart } }, _count: { _all: true } });
  const sentBy = new Map(counts.map((c) => [c.mailboxId, c._count._all]));
  const totalToday = [...sentBy.values()].reduce((a, n) => a + n, 0);
  const left = Math.min(MAX_SENDS_PER_TICK, deps.dailyVolume - totalToday);
  if (left <= 0) return [...out, { mailbox: "*", result: "daily_volume" }];

  const lastIds = boxes.map((b) => b.row.lastSentAt).some(Boolean)
    ? typeof (db as { $queryRaw?: unknown }).$queryRaw === "function"
      ? await db.$queryRaw<Array<{ id: string; mailboxId: string }>>`
          SELECT DISTINCT ON ("mailboxId") id, "mailboxId"
          FROM "OutboundSend"
          WHERE "mailboxId" = ANY(${ids}::text[])
            AND "dryRun" = false
            AND kind = ANY(${[...CAPPED_KINDS]}::text[])
            AND "sentAt" >= ${dayStart}
          ORDER BY "mailboxId", "sentAt" DESC
        `
      : await db.outboundSend.findMany({ where: { mailboxId: { in: ids }, dryRun: false, kind: { in: CAPPED_KINDS }, sentAt: { gte: dayStart } }, orderBy: { sentAt: "desc" }, distinct: ["mailboxId"], select: { id: true, mailboxId: true } })
    : [];
  const lastSendId = new Map(lastIds.map((s) => [s.mailboxId, s.id]));
  const gates = deps.warmup ? await warmupGates(db, deps.warmup, boxes, now) : new Map();
  const cands: RotationCandidate[] = [];
  const byId = new Map(boxes.map((b) => [b.id, b]));
  for (const b of boxes) {
    if (domainOf.get(b.domain)?.paused) continue;
    const last = lastSendId.get(b.id);
    const warmup = gates.get(b.id) ?? null;
    const pace = canSendNow({ warmup, paused: b.row.paused, dailyCap: b.row.dailyCap, warmupStartedAt: b.row.warmupStartedAt, provider: b.provider, readyAt: warmup ? null : b.row.readyAt, lastSentAt: b.row.lastSentAt, sentToday: sentBy.get(b.id) ?? 0, gapMs: last ? sendGapMs(fraction(last)) : 0 }, now);
    if (!pace.ok) continue;
    cands.push({ id: b.id, domain: b.domain, limit: mailboxDayLimit({ ...b.row, provider: b.provider, warmup }, now), sentToday: sentBy.get(b.id) ?? 0, lastSentAt: b.row.lastSentAt });
  }
  const domainSent = new Map<string, number>();
  for (const b of boxes) domainSent.set(b.domain, (domainSent.get(b.domain) ?? 0) + (sentBy.get(b.id) ?? 0));
  const budgets = new Map([...domainSent].map(([d, n]) => [d, { cap: domainOf.get(d)?.dailyCap ?? DEFAULT_DOMAIN_DAILY_CAP, sentToday: n }]));
  const chosen = planRotation(cands, budgets, left, dayStart.toISOString());
  if (!chosen.length) return out;

  const plan = await assignLeads(db, chosen.map((c) => c.id), now, deps.followUpDays, deps.maxSteps);
  const jobs = chosen.flatMap((c) => {
    const p = plan.get(c.id);
    const b = byId.get(c.id);
    return p && b ? [{ b, p }] : [];
  });
  const results = await mapPool(jobs, SEND_CONCURRENCY, ({ b, p }) => sendOne(deps, cfg, b, b.id, p.lead, p.step, now, boxes));
  jobs.forEach((j, i) => {
    const r = results[i];
    out.push({ mailbox: j.b.address, result: r instanceof Error ? `error: ${r.message}` : (r ?? "") });
  });
  for (const c of chosen) if (!plan.has(c.id)) out.push({ mailbox: byId.get(c.id)?.address ?? c.id, result: "no lead due" });
  return out;
}

/** Per-mailbox auto-resume / auto-pause (unchanged rules from policy.ts). Returns a result line when it paused. */
async function mailboxHealth(db: Db, b: StoredMailbox, now: Date): Promise<string | null> {
  const row = b.row;
  const m = b;
  // Warm-up spam pauses are lifted by warmup.ts on a clean placement rate, not by the bounce cool-down.
  if (row.paused && row.pausedReason?.startsWith("auto:") && !row.pausedReason.startsWith(WARMUP_PAUSE_PREFIX)) {
    const lastPause = await db.klyDecision.findFirst({ where: { kind: "pause", data: { path: ["mailbox"], equals: m.address } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (autoResumeDue(row.pausedReason, lastPause?.createdAt ?? null, now)) {
      await db.outboundMailbox.update({ where: { id: row.id }, data: { paused: false, pausedReason: null } });
      await db.klyDecision.create({ data: { kind: "resume", summary: `Resumed ${m.address} after its cool-down (it was paused for: ${row.pausedReason.slice(6)}).`, data: { mailbox: m.address } } });
      log("info", "kly mailbox auto-resumed", { mailbox: m.address });
      row.paused = false;
      row.pausedReason = null;
    }
  }
  if (row.paused) return null;
  const recent = await db.outboundSend.findMany({ where: { mailboxId: row.id, dryRun: false, kind: { in: CAPPED_KINDS } }, orderBy: { sentAt: "desc" }, take: HEALTH_WINDOW, select: { id: true, bounced: true, complained: true, sentAt: true } });
  // Sends from before a resume don't count again, or the same old bounces would re-pause it at once.
  const lastResume = await db.klyDecision.findFirst({ where: { kind: "resume", data: { path: ["mailbox"], equals: m.address } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  const pause = autoPauseReason(lastResume ? recent.filter((s) => s.sentAt > lastResume.createdAt) : recent);
  if (!pause) return null;
  await db.outboundMailbox.update({ where: { id: row.id }, data: { paused: true, pausedReason: `auto: ${pause}` } });
  await db.klyDecision.create({ data: { kind: "pause", summary: `Paused mailbox ${m.address}: ${pause}.`, data: { mailbox: m.address } } });
  log("warn", "kly mailbox auto-paused", { mailbox: m.address, reason: pause });
  row.paused = true;
  return `auto-paused: ${pause}`;
}

/**
 * One lead per chosen mailbox from one candidate query: its own due follow-up first (same mailbox), else the oldest
 * fresh lead nobody else has claimed. Business hours, suppression and the voice stop list still apply.
 */
export async function assignLeads(db: Db, mailboxIds: string[], now: Date, followUpDays: number, maxSteps: number): Promise<Map<string, { lead: LeadRow; step: 1 | 2 }>> {
  // Hard rule (autopilot plan): every email, first or follow-up, goes only to an address our own checker marked
  // "valid" (kly/src/verify.ts). catch_all / unknown / unchecked never get mail. With checking off, nothing is sent.
  if (!verifyEnabled()) return new Map();
  const where = {
    purgedAt: null,
    email: { not: "" },
    emailCheck: SENDABLE_CHECK,
    OR: [
      { status: { in: ["ad_made", "queued"] }, step: 0, AND: [{ OR: [{ mailboxId: null }, { mailboxId: { in: mailboxIds } }] }, { OR: [{ nextSendAt: null }, { nextSendAt: { lte: now } }] }] },
      {
        status: "sent",
        step: 1,
        mailboxId: { in: mailboxIds },
        clickedAt: null,
        repliedAt: null,
        lastSentAt: { lte: new Date(now.getTime() - followUpDays * 86_400_000) },
        OR: [{ nextSendAt: null }, { nextSendAt: { lte: now } }],
      },
    ],
    AND: [{ OR: [{ voiceStatus: null }, { voiceStatus: { notIn: [...VOICE_STOP_STATUSES] } }] }],
  };
  // Growth-system leads (time-sensitive: new sites, ready review videos) first, then the oldest classic leads.
  // Active-audience leads (online sellers since 3 Dec 2026) come next; older local/agency leads use the capacity left.
  const active = activeNiches();
  const take = Math.max(200, mailboxIds.length * 20);
  const [sysLeads, activeLeads, classic] = await Promise.all([
    db.outboundLead.findMany({ where: { ...where, system: { not: null } }, orderBy: [{ step: "desc" }, { createdAt: "desc" }], take: 50 }),
    db.outboundLead.findMany({ where: { ...where, niche: { in: active } }, orderBy: [{ step: "desc" }, { createdAt: "asc" }], take }),
    db.outboundLead.findMany({ where: { ...where, system: null, niche: { notIn: active } }, orderBy: [{ step: "desc" }, { createdAt: "asc" }], take }),
  ]);
  const seenIds = new Set<string>();
  const candidates = [...(sysLeads ?? []), ...(activeLeads ?? []), ...(classic ?? [])].filter((l) => !seenIds.has(l.id) && Boolean(seenIds.add(l.id)));
  const supValues = [...new Set(candidates.flatMap((l) => [l.email.toLowerCase(), l.domain.toLowerCase()]).filter(Boolean))];
  const sup = new Set(
    supValues.length
      ? (await db.outboundSuppression.findMany({ where: { value: { in: supValues, mode: "insensitive" } }, select: { value: true } })).map((s) => s.value.toLowerCase())
      : [],
  );
  const out = new Map<string, { lead: LeadRow; step: 1 | 2 }>();
  const taken = new Set<string>();
  const ready: Array<{ lead: LeadRow; step: 1 | 2 }> = [];
  const suppressedIds: string[] = [];
  for (const l of candidates) {
    if (inMonthlyTest(l.systemData)) continue; // one shot, even after an ambiguous SMTP result
    if (!isSendableCheck(l.emailCheck)) continue; // belt and braces on top of the query filter
    const step = nextStep(l, now, followUpDays * 86_400_000);
    if (!step || step > maxSteps || !inBusinessHours(now, l.timezone)) continue;
    if (sup.has(l.email.toLowerCase()) || sup.has(l.domain.toLowerCase())) {
      suppressedIds.push(l.id);
      continue;
    }
    ready.push({ lead: l, step });
  }
  if (suppressedIds.length) {
    await db.outboundLead.updateMany({ where: { id: { in: suppressedIds }, status: { notIn: ["signed_up", "paid"] } }, data: { status: "unsubscribed" } });
  }
  // Two passes: first growth-system + active-audience (online) leads, then the rest with the mailboxes left over, so
  // every due online lead goes out before an older local/agency one and no mailbox idles while any lead is due.
  // In each pass, pinned leads (follow-ups, or a step-0 lead already claimed by a mailbox) go to their own mailbox.
  const first = (l: LeadRow) => Boolean(l.system) || active.includes(l.niche);
  const pinnedLater = new Set(ready.filter((r) => !first(r.lead) && r.lead.mailboxId).map((r) => r.lead.mailboxId as string));
  for (const tier of [ready.filter((r) => first(r.lead)), ready.filter((r) => !first(r.lead))]) {
    for (const r of tier) {
      if (r.lead.mailboxId && mailboxIds.includes(r.lead.mailboxId) && !out.has(r.lead.mailboxId)) {
        out.set(r.lead.mailboxId, r);
        taken.add(r.lead.id);
      }
    }
    const fresh = tier.filter((r) => !r.lead.mailboxId && !taken.has(r.lead.id)).sort((a, b) => (a.lead.system ? 0 : 1) - (b.lead.system ? 0 : 1));
    // Mailboxes with no later pinned follow-up first, so an online lead doesn't push a local follow-up to the next tick.
    const free = [...mailboxIds.filter((id) => !pinnedLater.has(id)), ...mailboxIds.filter((id) => pinnedLater.has(id))];
    for (const id of free) {
      if (out.has(id)) continue;
      const r = fresh.shift();
      if (!r) break;
      out.set(id, r);
      taken.add(r.lead.id);
    }
  }
  return out;
}

async function sendOne(deps: SenderDeps, cfg: OutboundEnv, m: StoredMailbox, mailboxId: string, lead: LeadRow, step: 1 | 2, now: Date, all: readonly StoredMailbox[] = []): Promise<string> {
  const { db } = deps;
  // Growth-system kill switch (sys_<key>) on top of Kly's own gates; the lead just waits while it is off.
  if (!isSendableCheck(lead.emailCheck)) return "refused: email not verified";
  if (!(await leadSystemAllowed(db, lead.system))) return `system ${lead.system} off`;
  const arms = await copyArms(db, lead, deps.rng, deps.explorationPct);
  // Claim the lead for this mailbox (sticky: the follow-up comes from the same person) and pin its arms.
  const claimed = await db.outboundLead.updateMany({ where: { id: lead.id, step: lead.step, OR: [{ mailboxId: null }, { mailboxId }] }, data: { mailboxId, armIds: lead.system ? lead.armIds : arms.armIds, status: step === 1 ? "queued" : lead.status } });
  if (claimed.count !== 1) return "lead taken";
  const prev = step === 2 ? await db.outboundSend.findFirst({ where: { leadId: lead.id, step: 1, kind: "sequence" }, select: { subject: true, messageId: true } }) : null;
  let c = await composeFor(db, deps.provider, cfg, lead, step, m.name, arms, prev?.subject ?? null);
  await addCost(db, lead.id, c.costMicros, now);
  if (c.error) {
    await db.outboundLead.update({
      where: { id: lead.id },
      data: { error: `copy: ${c.error}`, nextSendAt: new Date(now.getTime() + 60 * 60_000), ...(step === 1 ? { mailboxId: null } : {}) },
    });
    return `refused: ${c.error}`;
  }
  let monthly = false;
  if (step === 1 && monthlyFit(lead, now)) {
    const experiment = monthlyMail(c.ctx);
    if (experiment) {
      const status = await reserveMonthly(db,lead,mailboxId,now);
      if (status === 'skip') {
        await db.outboundLead.updateMany({ where: { id: lead.id, mailboxId, step: 0 }, data: { mailboxId: null, nextSendAt: new Date(now.getTime() + 60 * 60_000) } });
        return 'held: monthly contact guard';
      }
      if (status === 'reserved') { monthly = true; c = experiment; }
    }
  }
  const messageId = `<${randomUUID()}@${m.address.split("@")[1] ?? "getkomendly.com"}>`;
  const headers = { ...unsubscribeHeaders(c.ctx.unsubscribeUrl, m.address), ...(prev ? { "In-Reply-To": prev.messageId, References: prev.messageId } : {}) };
  try {
    await (deps.transport ?? smtpTransport)(m)({ from: `"${m.name}" <${m.address}>`, to: lead.email, subject: c.subject, text: c.text, html: c.html, messageId, headers });
  } catch (e) {
    const err = errMsg(e).slice(0, 300);
    const backoffAt = new Date(now.getTime() + 60 * 60_000);
    const isAuth = isSmtpAuthError(e);
    await db.outboundLead.update({
      where: { id: lead.id },
      data: { error: `smtp: ${err}`, ...(!isAuth ? { nextSendAt: backoffAt, ...(step === 1 ? { mailboxId: null } : {}) } : {}) },
    });
    if (!isAuth) return `smtp error: ${err}`;
    // The mailbox's login is bad, not the lead: give a first email back to the pool so another mailbox sends it.
    if (step === 1) await db.outboundLead.updateMany({ where: { id: lead.id, mailboxId, step: 0 }, data: { mailboxId: null } });
    const fails = (deps.authFails?.get(mailboxId) ?? 0) + 1;
    deps.authFails?.set(mailboxId, fails);
    if (fails >= MAILBOX_FAIL_LIMIT && !m.row.paused) {
      const released = await autoPauseMailbox(db, m, `smtp login failed ${fails} times in a row (${err.slice(0, 200)})`);
      deps.authFails?.delete(mailboxId);
      return `auth-paused after ${fails} smtp login failures (${released} leads released): ${err}`;
    }
    return `smtp error (login failure ${fails}/${MAILBOX_FAIL_LIMIT}): ${err}`;
  }
  deps.authFails?.delete(mailboxId);
  // Growth-system emails use fixed copy: they don't count toward the copy experiments.
  const sendArms = monthly || lead.system ? [] : step === 1 ? [arms.used.subject, arms.used.body, arms.used.format] : [arms.used.followup, arms.used.format];
  await db.$transaction([
    db.outboundSend.create({ data: { leadId: lead.id, mailboxId, step, messageId, toEmail: lead.email, subject: c.subject, body: c.text, copySource: monthly ? "monthly-fit-dec26" : c.source, sentAt: now, kind: "sequence", armIds: sendArms.filter((x): x is string => Boolean(x)) } }),
    db.outboundLead.update({ where: { id: lead.id }, data: { step, status: lead.status === "clicked" ? "clicked" : "sent", lastSentAt: now, nextSendAt: null, error: null } }),
    db.outboundMailbox.update({ where: { id: mailboxId }, data: { lastSentAt: now, sentTotal: { increment: 1 } } }),
    // First cold send starts the 5 -> 10 -> 15 cold ramp (policy.ts coldRampLimit).
    db.outboundMailbox.updateMany({ where: { id: mailboxId, coldStartedAt: null }, data: { coldStartedAt: now } }),
  ]);
  await extendAssets(db, lead.adId, now);
  if (isKlySystem(lead.system)) await systemEvent(db, SYSTEM_EVENTS.sent, lead.system, { leadId: lead.id, step });
  if (!monthly && deps.probeSecret) {
    const to = await maybeProbe(db, { from: m, boxes: all, mail: { subject: c.subject, text: c.text, html: c.html, headers }, format: c.html ? "html" : "plain", secret: deps.probeSecret, send: deps.transport ?? smtpTransport, rng: deps.rng, now }).catch((e: unknown) => (log("warn", "kly probe failed", { mailbox: m.address, error: errMsg(e).slice(0, 200) }), null));
    if (to) log("info", "kly probe", { from: m.address, to });
  }
  return `sent step ${step} to ${lead.domain}`;
}
