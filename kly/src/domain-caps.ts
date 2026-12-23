// Self-raising per-domain cold caps. Once per ET send day each auto-managed domain is graded on its last 7 days:
// clean (bounces < 2%, no complaints, warm-up spam < 10%) and busy (yesterday used >= 80% of the cap) -> +30%;
// unhealthy (bounces > 2%, any complaint, or warm-up spam > 20%) -> cut to 60%. Never above what its live mailboxes
// can send, never below the floor. Admin-fixed domains (capAuto=false) are left alone.
import { MAX_BOUNCE_RATE, sendDayStart, spamPlacementRate } from "../../src/lib/ads/outbound/policy";
import type { Db } from "./db";
import { CAPPED_KINDS } from "./send-kinds";

export const CAP_FLOOR = 20;
export const CAP_STEP = 1.3;
export const CAP_CUT = 0.6;
export const CAP_MIN_SAMPLE = 30;
/** Hard top per domain per day (env KLY_DOMAIN_CAP_MAX). Blocklists judge whole domains, so volume is spread across
 * more domains instead of pushing a few hard. Read per call (not a module constant). */
export function domainCapMax(env: NodeJS.ProcessEnv = process.env): number {
  const v = Number(env.KLY_DOMAIN_CAP_MAX);
  return Number.isFinite(v) && v >= CAP_FLOOR ? Math.floor(v) : 750;
}
const DAY_MS = 86_400_000;

export interface CapStats {
  cap: number;
  ceiling: number;
  sends7d: number;
  bounces7d: number;
  complaints7d: number;
  sentYesterday: number;
  warmupInbox: number;
  warmupSpam: number;
}

export function nextDomainCap(s: CapStats): { cap: number; why: string } | null {
  const bounceRate = s.sends7d ? s.bounces7d / s.sends7d : 0;
  const spam = spamPlacementRate(s.warmupInbox, s.warmupSpam);
  const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
  const bad = s.complaints7d > 0 ? `${s.complaints7d} complaint(s)` : s.sends7d >= CAP_MIN_SAMPLE && bounceRate > MAX_BOUNCE_RATE ? `bounces ${pct(bounceRate)}` : spam !== null && spam > 0.2 ? `warm-up spam ${pct(spam)}` : null;
  if (bad) {
    const cap = Math.max(CAP_FLOOR, Math.floor(s.cap * CAP_CUT));
    return cap < s.cap ? { cap, why: `cut: ${bad}` } : null;
  }
  const clean = s.sends7d >= CAP_MIN_SAMPLE && bounceRate < MAX_BOUNCE_RATE && (spam === null || spam < 0.1);
  const busy = s.sentYesterday >= s.cap * 0.8;
  if (clean && busy) {
    const cap = Math.min(Math.max(s.ceiling, CAP_FLOOR), Math.ceil(s.cap * CAP_STEP));
    return cap > s.cap ? { cap, why: `raised: ${s.sends7d} sends, bounces ${pct(bounceRate)}, no complaints${spam === null ? "" : `, warm-up spam ${pct(spam)}`}, used ${s.sentYesterday}/${s.cap} yesterday` } : null;
  }
  return null;
}

type Box = { id: string; domain: string; row: { paused: boolean; dailyCap: number } };

export async function domainCapTick(db: Db, boxes: readonly Box[], now: Date): Promise<string[]> {
  const today = sendDayStart(now);
  const domains = [...new Set(boxes.map((b) => b.domain))];
  const due = await db.outboundDomain.findMany({ where: { domain: { in: domains }, capAuto: true, OR: [{ capCheckedAt: null }, { capCheckedAt: { lt: today } }] } });
  if (!due.length) return [];
  const out: string[] = [];
  const yStart = sendDayStart(new Date(today.getTime() - DAY_MS / 2));
  const since = new Date(now.getTime() - 7 * DAY_MS);
  const maxCap = domainCapMax();
  const dueDomains = due.map((d) => d.domain);
  const dueDomainSet = new Set(dueDomains);
  const boxesByDomain = new Map<string, Box[]>();
  const allBoxIds: string[] = [];
  const boxDomain = new Map<string, string>();
  for (const b of boxes) {
    if (!dueDomainSet.has(b.domain)) continue;
    let bucket = boxesByDomain.get(b.domain);
    if (!bucket) { bucket = []; boxesByDomain.set(b.domain, bucket); }
    bucket.push(b);
    allBoxIds.push(b.id);
    boxDomain.set(b.id, b.domain);
  }
  const statsByDomain = new Map<string, { sends7d: number; bounces7d: number; complaints7d: number; sentYesterday: number; wIn: number; wSpam: number }>();
  for (const dom of dueDomains) statsByDomain.set(dom, { sends7d: 0, bounces7d: 0, complaints7d: 0, sentYesterday: 0, wIn: 0, wSpam: 0 });
  const warmupPromise = db.klyWarmupMessage.groupBy({
    by: ["senderDomain", "placement"],
    where: { senderDomain: { in: dueDomains }, sentAt: { gte: since }, placement: { in: ["inbox", "spam"] } },
    _count: { _all: true },
  });
  const sendAggPromise = allBoxIds.length && typeof (db as { $queryRaw?: unknown }).$queryRaw === "function"
    ? db.$queryRaw<Array<{ mailboxId: string; sends7d: number; bounces7d: number; complaints7d: number; sentYesterday: number }>>`
        SELECT
          "mailboxId",
          COUNT(*) FILTER (WHERE "sentAt" >= ${since})::int AS "sends7d",
          COUNT(*) FILTER (WHERE "sentAt" >= ${since} AND bounced = true)::int AS "bounces7d",
          COUNT(*) FILTER (WHERE "sentAt" >= ${since} AND complained = true)::int AS "complaints7d",
          COUNT(*) FILTER (WHERE "sentAt" >= ${yStart} AND "sentAt" < ${today})::int AS "sentYesterday"
        FROM "OutboundSend"
        WHERE "dryRun" = false AND kind = ANY(${[...CAPPED_KINDS]}::text[]) AND "mailboxId" = ANY(${allBoxIds}::text[])
          AND "sentAt" >= ${since < yStart ? since : yStart}
        GROUP BY "mailboxId"
      `
    : null;
  const [warmupRows, sendRows] = await Promise.all([warmupPromise, sendAggPromise]);
  for (const w of warmupRows) {
    const st = statsByDomain.get(w.senderDomain);
    if (!st) continue;
    if (w.placement === "inbox") st.wIn += w._count._all;
    else if (w.placement === "spam") st.wSpam += w._count._all;
  }
  if (sendRows) {
    for (const s of sendRows) {
      const dom = boxDomain.get(s.mailboxId);
      const st = dom ? statsByDomain.get(dom) : undefined;
      if (!st) continue;
      st.sends7d += Number(s.sends7d ?? 0);
      st.bounces7d += Number(s.bounces7d ?? 0);
      st.complaints7d += Number(s.complaints7d ?? 0);
      st.sentYesterday += Number(s.sentYesterday ?? 0);
    }
  }
  for (const d of due) {
    const mine = boxesByDomain.get(d.domain) ?? [];
    const st = statsByDomain.get(d.domain)!;
    if (!sendRows && mine.length) {
      const cold = { mailboxId: { in: mine.map((b) => b.id) }, dryRun: false, kind: { in: CAPPED_KINDS } };
      [st.sends7d, st.bounces7d, st.complaints7d, st.sentYesterday] = await Promise.all([
        db.outboundSend.count({ where: { ...cold, sentAt: { gte: since } } }),
        db.outboundSend.count({ where: { ...cold, sentAt: { gte: since }, bounced: true } }),
        db.outboundSend.count({ where: { ...cold, sentAt: { gte: since }, complained: true } }),
        db.outboundSend.count({ where: { ...cold, sentAt: { gte: yStart, lt: today } } }),
      ]);
    }
    const ceiling = Math.min(maxCap, mine.filter((b) => !b.row.paused).reduce((a, b) => a + b.row.dailyCap, 0));
    const next = nextDomainCap({ cap: d.dailyCap, ceiling, sends7d: st.sends7d, bounces7d: st.bounces7d, complaints7d: st.complaints7d, sentYesterday: st.sentYesterday, warmupInbox: st.wIn, warmupSpam: st.wSpam });
    await db.outboundDomain.update({ where: { domain: d.domain }, data: { capCheckedAt: now, ...(next ? { dailyCap: next.cap } : {}) } });
    if (next) {
      await db.klyDecision.create({ data: { kind: "scale", summary: `${d.domain} daily cold cap ${d.dailyCap} -> ${next.cap} (${next.why}).`, data: { domain: d.domain, from: d.dailyCap, to: next.cap } } });
      out.push(`${d.domain}: ${d.dailyCap} -> ${next.cap}`);
    }
  }
  return out;
}
