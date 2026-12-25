// Conversion + revenue sync. Leads the web app linked at signup (cookie kmd_kly -> userId/workspaceId/signedUpAt)
// get paid status, paidAt and lifetime revenueCents from AdsEvent paid_converted/renewed (props.amountCents) plus the
// workspace plan. Fallback (kept from the engine): a contacted lead whose domain now has its own Komendly brand.
import type { Db } from "./db";
import { bumpDaily } from "./settings";

export const PAID_EVENTS = ["paid_converted", "renewed"] as const;
const PAID_SUBS = new Set(["active", "trialing", "past_due"]);

export interface WorkspaceState {
  adsPlan: string;
  subscriptionStatus: string;
  suspendedAt: Date | null;
}

export function isPaidWorkspace(w: WorkspaceState | null): boolean {
  return Boolean(w && w.adsPlan !== "trial" && PAID_SUBS.has(w.subscriptionStatus) && !w.suspendedAt);
}

/** From the workspace's paid events: total revenue and the first paid time. */
export function revenueFromEvents(events: ReadonlyArray<{ name: string; props: unknown; createdAt: Date }>): { revenueCents: number; firstPaidAt: Date | null } {
  let revenueCents = 0;
  let firstPaidAt: Date | null = null;
  for (const e of events) {
    if (!(PAID_EVENTS as readonly string[]).includes(e.name)) continue;
    const amt = Number((e.props as { amountCents?: unknown } | null)?.amountCents);
    if (Number.isFinite(amt) && amt > 0) revenueCents += Math.round(amt);
    if (!firstPaidAt || e.createdAt < firstPaidAt) firstPaidAt = e.createdAt;
  }
  return { revenueCents, firstPaidAt };
}

export interface LeadConv {
  status: string;
  signedUpAt: Date | null;
  paidAt: Date | null;
  revenueCents: number;
}

/** The lead update for a linked workspace (null = nothing changed). */
export function conversionUpdate(l: LeadConv, ev: ReturnType<typeof revenueFromEvents>, w: WorkspaceState | null, now: Date): { status?: string; paidAt?: Date; revenueCents?: number; signedUpAt?: Date } | null {
  const paid = ev.firstPaidAt !== null || isPaidWorkspace(w);
  const u: { status?: string; paidAt?: Date; revenueCents?: number; signedUpAt?: Date } = {};
  if (!l.signedUpAt) u.signedUpAt = now;
  const status = paid ? "paid" : "signed_up";
  if (l.status !== status && !(l.status === "paid" && status === "signed_up")) u.status = status;
  if (paid && !l.paidAt) u.paidAt = ev.firstPaidAt ?? now;
  if (ev.revenueCents > l.revenueCents) u.revenueCents = ev.revenueCents;
  return Object.keys(u).length ? u : null;
}

/** Pure: the update for a contacted lead whose domain now has a Komendly workspace (null = nothing to change). */
export function domainMatchUpdate(l: { status: string; signedUpAt: Date | null; paidAt: Date | null; workspaceId?: string | null }, status: string, paid: boolean, workspaceId: string, now: Date): { workspaceId?: string; status?: string; signedUpAt?: Date; paidAt?: Date } | null {
  const u: { workspaceId?: string; status?: string; signedUpAt?: Date; paidAt?: Date } = {};
  if (l.workspaceId !== workspaceId) u.workspaceId = workspaceId;
  if (status !== l.status && !(l.status === "paid" && status === "signed_up")) u.status = status;
  if (!l.signedUpAt) u.signedUpAt = now;
  if (paid && !l.paidAt) u.paidAt = now;
  return u.workspaceId || u.status ? u : null;
}

export async function syncConversions(db: Db, now: Date = new Date()): Promise<number> {
  let n = 0;
  const linked = await db.outboundLead.findMany({ where: { workspaceId: { not: null } }, select: { id: true, workspaceId: true, status: true, signedUpAt: true, paidAt: true, revenueCents: true } });
  const wsIds = [...new Set(linked.flatMap((l) => (l.workspaceId ? [l.workspaceId] : [])))];
  let revenueDelta = 0;
  if (wsIds.length === 1) {
    const wsId = wsIds[0]!;
    const [events, w] = await Promise.all([
      db.adsEvent.findMany({ where: { workspaceId: wsId, name: { in: [...PAID_EVENTS] } }, select: { name: true, props: true, createdAt: true } }),
      db.adsWorkspace.findUnique({ where: { id: wsId }, select: { adsPlan: true, subscriptionStatus: true, suspendedAt: true } }),
    ]);
    const rev = revenueFromEvents(events);
    for (const l of linked) {
      if (!l.workspaceId) continue;
      const u = conversionUpdate(l, rev, w, now);
      if (!u) continue;
      await db.outboundLead.update({ where: { id: l.id }, data: u });
      if (u.revenueCents !== undefined) revenueDelta += u.revenueCents - l.revenueCents;
      n++;
    }
  } else if (wsIds.length > 1) {
    const [allEvents, allWorkspaces] = await Promise.all([
      db.adsEvent.findMany({ where: { workspaceId: { in: wsIds }, name: { in: [...PAID_EVENTS] } }, select: { workspaceId: true, name: true, props: true, createdAt: true } }),
      db.adsWorkspace.findMany({ where: { id: { in: wsIds } }, select: { id: true, adsPlan: true, subscriptionStatus: true, suspendedAt: true } }),
    ]);
    const eventsByWs = new Map<string, Array<{ name: string; props: unknown; createdAt: Date }>>();
    for (const e of allEvents) {
      const ws = (e as { workspaceId?: string | null }).workspaceId;
      if (!ws) continue;
      let list = eventsByWs.get(ws);
      if (!list) eventsByWs.set(ws, (list = []));
      list.push(e);
    }
    const wsById = new Map(allWorkspaces.map((w) => [w.id, w]));
    for (const l of linked) {
      if (!l.workspaceId) continue;
      const ev = revenueFromEvents(eventsByWs.get(l.workspaceId) ?? []);
      const u = conversionUpdate(l, ev, wsById.get(l.workspaceId) ?? null, now);
      if (!u) continue;
      await db.outboundLead.update({ where: { id: l.id }, data: u });
      if (u.revenueCents !== undefined) revenueDelta += u.revenueCents - l.revenueCents;
      n++;
    }
  }
  if (revenueDelta !== 0) await bumpDaily(db, now, { revenueCents: revenueDelta });
  // Domain-match fallback for contacted leads the cookie didn't link.
  // Use a single SQL JOIN on Postgres so >32k contacted domains never exceed the 65,535 bind-parameter limit.
  if (typeof (db as { $queryRaw?: unknown }).$queryRaw === "function") {
    type JoinRow = { id: string; status: string; signedUpAt: Date | null; paidAt: Date | null; matchedWorkspaceId: string; adsPlan: string; subscriptionStatus: string; suspendedAt: Date | null };
    const matched = await db.$queryRaw<JoinRow[]>`
      SELECT l.id, l.status, l."signedUpAt", l."paidAt", b."workspaceId" AS "matchedWorkspaceId", w."adsPlan", w."subscriptionStatus", w."suspendedAt"
      FROM "OutboundLead" l
      JOIN "BrandProfile" b ON b.domain IN (l.domain, 'www.' || l.domain)
      JOIN "AdsWorkspace" w ON w.id = b."workspaceId" AND w."createdAt" > l."createdAt"
      WHERE l."workspaceId" IS NULL
        AND l.status IN ('sent', 'opened', 'clicked', 'replied', 'signed_up')
        AND EXISTS (SELECT 1 FROM "AdRun" r WHERE r."brandProfileId" = b.id AND r.kind NOT IN ('gift', 'nurture'))
      ORDER BY w."createdAt" ASC
    `;
    const seen = new Set<string>();
    for (const row of matched) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const paid = isPaidWorkspace(row);
      const data = domainMatchUpdate(row, paid ? "paid" : "signed_up", paid, row.matchedWorkspaceId, now);
      if (!data) continue;
      await db.outboundLead.update({ where: { id: row.id }, data });
      n++;
    }
    return n;
  }
  const leads = await db.outboundLead.findMany({ where: { workspaceId: null, status: { in: ["sent", "opened", "clicked", "replied", "signed_up"] } }, select: { id: true, domain: true, status: true, signedUpAt: true, paidAt: true, createdAt: true } });
  if (leads.length === 1) {
    const l = leads[0]!;
    const brand = await db.brandProfile.findFirst({
      // Only a workspace created after Kly found the lead can be a conversion from it. A brand for the same domain in an
      // older workspace (e.g. Komendly's own comped gift/outreach workspace) once produced a false "paid" lead with $0.
      where: { domain: { in: [l.domain, `www.${l.domain}`] }, runs: { some: { kind: { notIn: ["gift", "nurture"] } } }, workspace: { createdAt: { gt: l.createdAt } } },
      select: { workspaceId: true, workspace: { select: { adsPlan: true, subscriptionStatus: true, suspendedAt: true } } },
    });
    if (brand) {
      const paid = isPaidWorkspace(brand.workspace);
      const data = domainMatchUpdate(l, paid ? "paid" : "signed_up", paid, brand.workspaceId, now);
      if (data) {
        await db.outboundLead.update({ where: { id: l.id }, data });
        n++;
      }
    }
  } else if (leads.length > 1) {
    const minCreatedAt = new Date(Math.min(...leads.map((l) => l.createdAt.getTime())));
    const domains = [...new Set(leads.flatMap((l) => [l.domain, `www.${l.domain}`]))];
    const matches = await db.brandProfile.findMany({
      where: { domain: { in: domains }, runs: { some: { kind: { notIn: ["gift", "nurture"] } } }, workspace: { createdAt: { gt: minCreatedAt } } },
      select: { domain: true, workspaceId: true, workspace: { select: { createdAt: true, adsPlan: true, subscriptionStatus: true, suspendedAt: true } } },
    });
    const byDom = new Map<string, typeof matches>();
    for (const m of matches) {
      const key = m.domain.replace(/^www\./i, "").toLowerCase();
      let list = byDom.get(key);
      if (!list) byDom.set(key, (list = []));
      list.push(m);
    }
    for (const l of leads) {
      const candidates = byDom.get(l.domain.toLowerCase());
      const brand = candidates?.find((b) => b.workspace.createdAt > l.createdAt);
      if (!brand) continue;
      const paid = isPaidWorkspace(brand.workspace);
      const status = paid ? "paid" : "signed_up";
      // Link the workspace too (the scoreboard attributes Kly signups by lead.workspaceId); once linked, the lead leaves
      // this fallback and the linked loop above keeps it in sync, so this runs once per lead.
      const data = domainMatchUpdate(l, status, paid, brand.workspaceId, now);
      if (!data) continue;
      await db.outboundLead.update({ where: { id: l.id }, data });
      n++;
    }
  }
  return n;
}
