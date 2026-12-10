// Web side of the lead inbox: MetaLead rows (stored by the leadgen webhook) with a status per lead and the ad each came from.
import { prisma } from "@/lib/prisma";
import { AdsHttpError } from "@/lib/ads/workspace";
import { LEAD_STATUS_EVENT, isLeadStatus, latestStatuses, newCount, parseAnswers, type LeadStatus, type LeadView } from "./lead-inbox";
import type { RunningAccess } from "./server";

export interface LeadsView { leads: LeadView[]; newCount: number }

/** The newest 100 leads that haven't been deleted, each with its status and "From your ad …" line. */
export async function loadLeads(workspaceId: string): Promise<LeadsView> {
  const rows = await prisma.metaLead.findMany({ where: { workspaceId, deletedAt: null }, orderBy: { receivedAt: "desc" }, take: 100 });
  const ids = rows.map((r) => r.id);
  const adIds = [...new Set(rows.map((r) => r.metaAdId).filter((x): x is string => !!x))];
  const [events, published] = await Promise.all([
    ids.length ? prisma.adsEvent.findMany({ where: { name: LEAD_STATUS_EVENT, workspaceId, createdAt: { gte: rows.reduce((m, r) => (r.receivedAt < m ? r.receivedAt : m), new Date()) } }, select: { createdAt: true, props: true }, take: 2000 }) : Promise.resolve([]),
    adIds.length ? prisma.metaPublish.findMany({ where: { metaAdId: { in: adIds }, ad: { workspaceId } }, select: { metaAdId: true, ad: { select: { headline: true } } } }) : Promise.resolve([]),
  ]);
  const status = latestStatuses(events);
  const headline = new Map(published.map((p) => [p.metaAdId, p.ad.headline]));
  const leads: LeadView[] = rows.map((r) => {
    const h = r.metaAdId ? headline.get(r.metaAdId) : null;
    return {
      id: r.id, name: r.name?.trim() || null, phone: r.phone?.trim() || null, email: r.email?.trim() || null, zip: r.zip?.trim() || null,
      answers: parseAnswers(r.answers), receivedAt: r.receivedAt.toISOString(), status: status.get(r.id) ?? "new",
      source: h ? `From your ad “${h}”` : r.metaAdId ? "From one of your ads" : null,
    };
  });
  return { leads, newCount: newCount(leads) };
}

/** How many leads are still "New" (the sidebar and tab badge): ids and statuses only. Never throws. */
export async function countNewLeads(workspaceId: string): Promise<number> {
  try {
    const rows = await prisma.metaLead.findMany({ where: { workspaceId, deletedAt: null }, orderBy: { receivedAt: "desc" }, take: 100, select: { id: true, receivedAt: true } });
    if (!rows.length) return 0;
    const oldest = rows.reduce((m, r) => (r.receivedAt < m ? r.receivedAt : m), new Date());
    const status = latestStatuses(await prisma.adsEvent.findMany({ where: { name: LEAD_STATUS_EVENT, workspaceId, createdAt: { gte: oldest } }, select: { createdAt: true, props: true }, take: 2000 }));
    return rows.filter((r) => (status.get(r.id) ?? "new") === "new").length;
  } catch {
    return 0;
  }
}

export async function setLeadStatus(a: RunningAccess, leadId: string, status: unknown): Promise<LeadStatus> {
  if (!isLeadStatus(status)) throw new AdsHttpError(400, "invalid", "Pick New, Called, Booked or Not interested.");
  const lead = await prisma.metaLead.findFirst({ where: { id: leadId, workspaceId: a.workspace.id, deletedAt: null }, select: { id: true } });
  if (!lead) throw new AdsHttpError(404, "not_found", "We can't find that lead.");
  await prisma.adsEvent.create({ data: { name: LEAD_STATUS_EVENT, workspaceId: a.workspace.id, userId: a.userId, props: { leadId, status } } });
  return status;
}
