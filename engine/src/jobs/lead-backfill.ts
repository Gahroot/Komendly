// Lead reconciliation job (growth system lead_alerts; emergency flag sys_lead_alerts): every 30 min, page
// GET {form_id}/leads for the lead form of each team MarketingMandate and store the leads the webhook missed
// (src/lib/ads/leads/backfill.ts). Old leads are stored silently; only leads from the last 2 hours can still email the owner,
// and only while sys_lead_alerts is on. Single replica (the engine ticks never overlap); the unique leadgenId + notifiedAt
// claim keep a webhook that races with this job from double-sending.
import { withHomes } from "../../../src/lib/ads/client-workspaces";
import { Prisma } from "@prisma/client";
import { fetchLead, leadActionKey, LEAD_ALERTED_EVENT, pageAccessToken, type FetchLike, type LeadAlertDeps, type LeadOwner } from "../../../src/lib/ads/leads/alert";
import { backfillLeads, emptyBackfill, type BackfillResult } from "../../../src/lib/ads/leads/backfill";
import { signEmailToken } from "../../../src/lib/ads/lifecycle/tokens";
import { hasTeam } from "../../../src/lib/ads/billing-config";
import { TEAM_EVENTS } from "../../../src/lib/ads/team/contracts";
import { systemEnabled } from "../../../src/lib/growth/systems";
import type { Db } from "../db";
import { createSmtpSender, smtpConfigured, type SendMail } from "../lifecycle/mail";
import { errMsg, log } from "../log";
import { workspaceToken } from "./publish-meta";

const fetcher: FetchLike = (u, init) => {
  const timeout = AbortSignal.timeout(30_000);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(u, { ...init, signal, cache: "no-store" } as RequestInit);
};
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
const graphVersion = () => process.env.META_GRAPH_VERSION || "v25.0";
const appUrlOf = (env: NodeJS.ProcessEnv) => (env.LIFECYCLE_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "");

/** The engine's LeadAlertDeps (the web twin is src/lib/ads/leads/server.ts leadAlertDeps). */
export function engineLeadDeps(db: Db, send: SendMail, now: () => Date, env: NodeJS.ProcessEnv = process.env): LeadAlertDeps {
  const appUrl = appUrlOf(env);
  return {
    appUrl,
    now,
    async ownerForChange() { return null; }, // the backfill supplies the owner itself
    async findLead(leadgenId) {
      const row = await db.metaLead.findUnique({ where: { leadgenId }, select: { id: true, notifiedAt: true, workspaceId: true, deletedAt: true } });
      if (row) return row;
      const legacy = await db.adsEvent.findFirst({ where: { name: LEAD_ALERTED_EVENT, props: { path: ["leadgenId"], equals: leadgenId } }, select: { id: true, createdAt: true, workspaceId: true } });
      return legacy ? { id: legacy.id, notifiedAt: legacy.createdAt, workspaceId: legacy.workspaceId, deletedAt: null } : null;
    },
    async storeLead(r) {
      try {
        return await db.metaLead.create({
          data: { workspaceId: r.workspaceId, leadgenId: r.leadgenId, metaAdId: r.metaAdId, formId: r.formId, pageId: r.pageId, name: r.name, email: r.email, phone: r.phone, zip: r.zip, answers: r.answers, receivedAt: r.receivedAt },
          select: { id: true, notifiedAt: true, workspaceId: true, deletedAt: true },
        });
      } catch (e) {
        if (isUnique(e)) return null;
        throw e;
      }
    },
    async claimNotify(id, workspaceId) {
      return (await db.metaLead.updateMany({ where: { id, workspaceId, notifiedAt: null, deletedAt: null }, data: { notifiedAt: now() } })).count === 1;
    },
    async releaseNotify(id) {
      await db.metaLead.updateMany({ where: { id }, data: { notifiedAt: null } });
    },
    async recordTeamLead({ workspaceId, leadgenId, summary }) {
      try {
        await db.marketingAction.create({ data: { workspaceId, role: "leads", kind: "lead_received", summary, dedupeKey: leadActionKey(leadgenId), evidence: { leadgenId } } });
      } catch (e) {
        if (!isUnique(e)) throw e;
      }
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`team_first_lead:${workspaceId}`}))`;
        const prior = await tx.adsEvent.findFirst({ where: { name: TEAM_EVENTS.firstLead, workspaceId }, select: { id: true } });
        if (!prior) await tx.adsEvent.create({ data: { name: TEAM_EVENTS.firstLead, workspaceId, props: { leadgenId } } });
      });
    },
    async optedOut(userId) {
      return Boolean(await db.adsEvent.findFirst({ where: { name: "email_unsubscribed", userId }, select: { id: true } }));
    },
    async getLead(owner, change) {
      const v = graphVersion();
      const pageToken = await pageAccessToken(fetcher, { userToken: owner.userToken, pageId: change.pageId, graphVersion: v });
      return fetchLead(fetcher, { pageToken, leadgenId: change.leadgenId, graphVersion: v });
    },
    unsubscribeUrl(userId) {
      const secret = env.LIFECYCLE_EMAIL_SECRET;
      return secret ? `${appUrl}/api/ads/email-unsubscribe?t=${signEmailToken({ p: "unsub", u: userId }, secret)}` : null;
    },
    async send(m) { await send(m); },
  };
}

export interface BackfillTarget { owner: LeadOwner; forms: Array<{ formId: string; pageId: string }>; pageToken: string }
export interface BackfillSource {
  /** Mandates with a lead form whose workspace may still receive the service. Errors per target are skipped by the caller. */
  targets(): Promise<Array<() => Promise<BackfillTarget | null>>>;
}

/** Reconcile every target. `emailsAllowed` = sys_lead_alerts on. Never throws on one owner's failure. */
export async function reconcileLeads(src: BackfillSource, deps: LeadAlertDeps, o: { now: Date; fetch?: FetchLike; emailsAllowed: boolean; graph?: string }): Promise<BackfillResult & { owners: number }> {
  const total = { ...emptyBackfill(), owners: 0 };
  for (const make of await src.targets()) {
    let t: BackfillTarget | null;
    try {
      t = await make();
    } catch (e) {
      total.errors.push(errMsg(e).slice(0, 200));
      continue;
    }
    if (!t) continue;
    total.owners++;
    const r = await backfillLeads(t.owner, t.forms, deps, { now: o.now, graphVersion: o.graph ?? graphVersion(), fetch: o.fetch ?? fetcher, emailsAllowed: o.emailsAllowed, pageToken: t.pageToken });
    total.forms += r.forms; total.seen += r.seen; total.stored += r.stored; total.silent += r.silent; total.emailed += r.emailed; total.skipped += r.skipped;
    total.truncated ||= r.truncated;
    total.errors.push(...r.errors);
  }
  return total;
}

export function prismaBackfillSource(db: Db, now: Date): BackfillSource {
  return {
    async targets() {
      const mandates = await withHomes(db, await db.marketingMandate.findMany({
        where: { leadFormId: { not: null }, launchedAt: { not: null } },
        include: { workspace: { select: { ownerId: true, adsPlan: true, subscriptionStatus: true, suspendedAt: true, parentWorkspaceId: true } } },
        orderBy: { updatedAt: "desc" }, take: 200,
      }));
      return mandates
        .filter((m) => !m.workspace.suspendedAt && hasTeam({ adsPlan: m.workspace.adsPlan, subscriptionStatus: m.workspace.subscriptionStatus, suspendedAt: null }))
        .map((m) => async (): Promise<BackfillTarget | null> => {
          const user = await db.user.findUnique({ where: { id: m.workspace.ownerId }, select: { email: true } });
          const email = m.leadEmail?.trim() || user?.email;
          if (!email) return null;
          const token = await workspaceToken(db, m.workspaceId, now.getTime());
          const brand = await db.brandProfile.findFirst({ where: { workspaceId: m.workspaceId, name: { not: null } }, orderBy: { createdAt: "desc" }, select: { name: true } }).catch(() => null);
          const pageToken = await pageAccessToken(fetcher, { userToken: token.accessToken, pageId: m.pageId, graphVersion: graphVersion() });
          return {
            owner: { workspaceId: m.workspaceId, userId: m.workspace.ownerId, email, businessName: brand?.name ?? null, userToken: token.accessToken, mandate: true },
            forms: [{ formId: m.leadFormId!, pageId: m.pageId }], pageToken,
          };
        });
    },
  };
}

export async function leadBackfillTick(d: { db: Db; send: SendMail; now?: () => Date; fetch?: FetchLike }): Promise<(BackfillResult & { owners: number }) | null> {
  const now = d.now?.() ?? new Date();
  // Runs whenever the ad team or lead alerts are on; emailing needs sys_lead_alerts itself.
  const emailsAllowed = await systemEnabled(d.db, "lead_alerts");
  if (!emailsAllowed && !(await systemEnabled(d.db, "team_ops"))) return null;
  return reconcileLeads(prismaBackfillSource(d.db, now), engineLeadDeps(d.db, d.send, () => d.now?.() ?? new Date()), { now, fetch: d.fetch, emailsAllowed });
}

export function startLeadBackfillLoop(d: { db: Db; send?: SendMail; fetch?: FetchLike }, everyMs = 30 * 60_000): () => void {
  const send: SendMail = d.send ?? (smtpConfigured() ? createSmtpSender() : async (m) => log("info", "lead alert (SMTP not configured, logged)", { to: m.to, subject: m.subject }));
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    leadBackfillTick({ db: d.db, send, fetch: d.fetch })
      .then((r) => r && (r.stored || r.errors.length) && log("info", "lead backfill", { owners: r.owners, forms: r.forms, seen: r.seen, stored: r.stored, silent: r.silent, emailed: r.emailed, errors: r.errors.slice(0, 3) }))
      .catch((e) => log("warn", "lead backfill failed", { error: errMsg(e) }))
      .finally(() => { running = false; });
  };
  const first = setTimeout(tick, 150_000);
  const t = setInterval(tick, everyMs);
  return () => { clearTimeout(first); clearInterval(t); };
}
