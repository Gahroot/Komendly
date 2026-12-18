// Growth system "kly_refill" (flag sys_kly_refill, default OFF): once a week, count the unused Ad Library places and the
// unsent verified adlib leads for the top trades. When a trade runs low, write an AdsEvent `kly_refill_needed` so the
// coordinator knows to run the Ad Library pull (scripts/import-adlib.ts). Kly never scrapes the Ad Library itself.
import type { Prisma } from "@prisma/client";
import { parseBeat, recordSystemRun, systemEnabled, systemHeartbeatId } from "../../src/lib/growth/systems";
import type { Db } from "./db";
import { errMsg, log } from "./log";
import { founderNotice, readNotices } from "./notices";
import type { AlertFn } from "./replies";

export const REFILL_SYSTEM = "kly_refill" as const;
/** Kly niches of the top trades (same as the /free-ads trade pages). */
export const TOP_NICHES = ["roofers", "plumbers", "hvac", "landscapers", "house cleaners", "electricians", "pest control", "painters"] as const;
/** Alert when unused adlib places + unsent verified adlib leads for a trade drop below this. */
export const REFILL_THRESHOLD = 150;
export const REFILL_EVERY_MS = 7 * 24 * 3_600_000;
export const REFILL_EVENT = "kly_refill_needed";

export interface NicheStock { niche: string; unusedPlaces: number; verifiedLeads: number }

/** Pure: niches whose stock is below the threshold, lowest first. */
export function lowNiches(stock: readonly NicheStock[], threshold = REFILL_THRESHOLD): NicheStock[] {
  return stock.filter((s) => s.unusedPlaces + s.verifiedLeads < threshold).sort((a, b) => a.unusedPlaces + a.verifiedLeads - (b.unusedPlaces + b.verifiedLeads));
}

/** Pure: is the weekly check due (last heartbeat run older than a week, or never)? */
export function refillDue(lastRunAt: string | null, now: Date): boolean {
  return !lastRunAt || now.getTime() - new Date(lastRunAt).getTime() >= REFILL_EVERY_MS;
}

export async function stockFor(db: Db, niches: readonly string[] = TOP_NICHES): Promise<NicheStock[]> {
  const list = [...niches];
  if (!list.length) return [];
  const hasGroupBy = typeof (db.klyPlace as { groupBy?: unknown }).groupBy === "function" && typeof (db.outboundLead as { groupBy?: unknown }).groupBy === "function";
  if (hasGroupBy) {
    const [places, leads] = await Promise.all([
      db.klyPlace.groupBy({ by: ["niche"], where: { source: "adlib", niche: { in: list }, usedAt: null }, _count: { _all: true } }).catch(() => null),
      db.outboundLead.groupBy({ by: ["niche"], where: { source: "adlib", niche: { in: list }, emailCheck: "valid", status: "found" }, _count: { _all: true } }).catch(() => null),
    ]);
    if (Array.isArray(places) && Array.isArray(leads)) {
      const pMap = new Map(places.map((r) => [r.niche, r._count._all]));
      const lMap = new Map(leads.map((r) => [r.niche, r._count._all]));
      return list.map((niche) => ({ niche, unusedPlaces: pMap.get(niche) ?? 0, verifiedLeads: lMap.get(niche) ?? 0 }));
    }
  }
  return Promise.all(
    list.map(async (niche) => {
      const [unusedPlaces, verifiedLeads] = await Promise.all([
        db.klyPlace.count({ where: { source: "adlib", niche, usedAt: null } }),
        db.outboundLead.count({ where: { source: "adlib", niche, emailCheck: "valid", status: "found" } }),
      ]);
      return { niche, unusedPlaces, verifiedLeads };
    }),
  );
}

/** Pure: the founder email for low trades: what is low and the exact refill step. */
export function refillNotice(low: readonly NicheStock[], threshold = REFILL_THRESHOLD): { subject: string; text: string } {
  return {
    subject: `[Kly] Lead stock low for ${low.length} trade(s): refill the Ad Library list`,
    text: [
      `These trades have fewer than ${threshold} unused Ad Library places + unsent verified leads:`,
      ...low.map((n) => `- ${n.niche}: ${n.unusedPlaces} unused places, ${n.verifiedLeads} verified leads`),
      "",
      "Fix (source: Meta Ad Library, KlyPlace source \"adlib\"):",
      `1. Pull fresh Meta Ad Library advertisers for these trades into ~/.ezcoder/goals/paying-custys/adlib/*.jsonl (one advertiser per line).`,
      "2. Preview, then import: cd kly && set -a; . ../.env.local; set +a; npx tsx scripts/import-adlib.ts --dry && npx tsx scripts/import-adlib.ts",
      "Kly keeps finding leads from its other sources (KlySettings.sources) meanwhile; it never scrapes the Ad Library itself.",
    ].join("\n"),
  };
}

/** A refill email that failed is retried every tick until it goes out (for the latest flag in the last week). */
export async function retryRefillNotice(db: Db, alert: AlertFn, now: Date): Promise<boolean> {
  const ev = await db.adsEvent.findFirst({ where: { name: REFILL_EVENT, createdAt: { gte: new Date(now.getTime() - REFILL_EVERY_MS) } }, orderBy: { createdAt: "desc" }, select: { createdAt: true, props: true } });
  if (!ev) return false;
  const sentAt = (await readNotices(db)).sent?.[REFILL_EVENT];
  if (sentAt && new Date(sentAt) >= ev.createdAt) return false;
  const low = (ev.props as { niches?: NicheStock[] } | null)?.niches ?? [];
  if (!low.length) return false;
  const n = refillNotice(low);
  return founderNotice(db, alert, REFILL_EVENT, n.subject, n.text, now, 0);
}

/** One weekly check. Returns the niches flagged (null when off / not due). Never sends or scrapes anything. */
export async function refillCycle(db: Db, now: Date, alert?: AlertFn): Promise<NicheStock[] | null> {
  if (!(await systemEnabled(db, REFILL_SYSTEM))) return null;
  const beat = parseBeat((await db.engineHeartbeat.findUnique({ where: { id: systemHeartbeatId(REFILL_SYSTEM) } }).catch(() => null))?.meta);
  if (!refillDue(beat.lastRunAt, now)) {
    if (alert) await retryRefillNotice(db, alert, now);
    return null;
  }
  try {
    const low = lowNiches(await stockFor(db));
    if (low.length) {
      await db.adsEvent.create({ data: { name: REFILL_EVENT, props: { threshold: REFILL_THRESHOLD, niches: low, action: "Run the Ad Library pull (scripts/import-adlib.ts) for these niches", system: REFILL_SYSTEM } as unknown as Prisma.InputJsonValue } });
      log("warn", "kly refill needed", { niches: low.map((n) => n.niche) });
      if (alert) {
        const n = refillNotice(low);
        await founderNotice(db, alert, REFILL_EVENT, n.subject, n.text, now);
      }
    }
    await recordSystemRun(db, REFILL_SYSTEM, { ok: true, outputs: low.length }, now);
    return low;
  } catch (e) {
    await recordSystemRun(db, REFILL_SYSTEM, { ok: false, error: errMsg(e) }, now);
    throw e;
  }
}
