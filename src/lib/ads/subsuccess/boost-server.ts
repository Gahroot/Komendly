// Web side of Subscriber Success usage boosts (Prisma; credits.ts lives here). Vercel Cron /api/cron/subsuccess-boosts:
//  - executes the engine's `subsuccess_boost_request` rows after re-checking every rule (boostRequestAllowed), once
//    (a `subsuccess_boost_result` row claims the request first). Honours SUBSCRIBER_SUCCESS_DRY (default dry: no grant,
//    no claim) and the `subscriber_success` flag.
//  - sweeps expired boosts: removes only the unused remainder (expireBoostCredits), idempotent per grant.
//  - activeBoosts(): what the billing page shows ("Bonus boost: +600 credits, expires 14 Dec").
import { prisma } from "@/lib/prisma";
import { getPlan } from "@/lib/ads/billing-config";
import { isPaidWorkspace } from "@/lib/ads/billing-gates";
import { expireBoostCredits, grantBoostCredits } from "@/lib/ads/credits";
import { BOOST_EXPIRE_NOTE, BOOST_REF_PREFIX, boostNote, boostRef, boostRequestAllowed, type BoostMoment } from "./boost";
import { isSuccessDry, SS_BOOST_REQUEST_EVENT, SS_BOOST_RESULT_EVENT, SUBSCRIBER_SUCCESS_FLAG } from "./contract";

const DAY = 86_400_000;
const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");
type Outcome = { requestId: string; status: "done" | "refused" | "failed"; note: string };

async function claim(requestId: string, workspaceId: string | null): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    const prior = await tx.adsEvent.findFirst({ where: { name: SS_BOOST_RESULT_EVENT, props: { path: ["requestId"], equals: requestId } }, select: { id: true } });
    if (prior) return null;
    return (await tx.adsEvent.create({ data: { name: SS_BOOST_RESULT_EVENT, workspaceId, props: { requestId, status: "pending" } } })).id;
  }, { isolationLevel: "Serializable" }).catch(() => null);
}

export async function executeBoost(req: { id: string; props: unknown }, now: Date): Promise<Omit<Outcome, "requestId">> {
  const p = o(req.props);
  const wsId = str(p.workspaceId);
  const ws = await prisma.adsWorkspace.findUnique({ where: { id: wsId } });
  if (!ws) return { status: "refused", note: "workspace not found" };
  const plan = getPlan(ws.adsPlan);
  const [grants, planGrant] = await Promise.all([
    prisma.creditLedger.findMany({ where: { workspaceId: wsId, stripeRef: { startsWith: `${BOOST_REF_PREFIX}${wsId}:` } }, select: { createdAt: true, delta: true } }),
    prisma.creditLedger.findFirst({ where: { workspaceId: wsId, reason: "subscription_grant" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);
  const r = { workspaceId: wsId, key: str(p.key), moment: str(p.moment) as BoostMoment, pct: Number(p.pct), credits: Number(p.credits), expiresAt: new Date(str(p.expiresAt)) };
  if (!r.key || Number.isNaN(r.expiresAt.getTime())) return { status: "refused", note: "malformed request" };
  const gate = boostRequestAllowed(r, { now, paying: isPaidWorkspace(ws), monthlyCredits: plan?.monthlyCredits ?? 0, periodStart: planGrant?.createdAt ?? new Date(now.getTime() - 30 * DAY), grants: grants.map((g) => ({ at: g.createdAt, credits: g.delta })) });
  if (!gate.ok) return { status: "refused", note: gate.reason };
  const res = await grantBoostCredits(wsId, boostRef(wsId, r.key), r.credits, boostNote(r.pct, r.moment), r.expiresAt);
  return res.applied ? { status: "done", note: `+${res.delta} credits until ${r.expiresAt.toISOString()}, balance ${res.balance}` } : { status: "refused", note: "already granted (idempotent replay)" };
}

/** Remove the unused remainder of every expired boost that has no `expire:<id>` row yet. */
export async function sweepExpiredBoosts(now = new Date()): Promise<{ ledgerId: string; expired: number }[]> {
  const prefixLike = `${BOOST_REF_PREFIX}%`;
  const due = typeof prisma.$queryRaw === "function"
    ? await prisma.$queryRaw<{ id: string }[]>`
        SELECT c.id
        FROM "CreditLedger" c
        WHERE c.reason = 'offer_bonus'
          AND c."stripeRef" LIKE ${prefixLike}
          AND c."expiresAt" <= ${now}
          AND NOT EXISTS (
            SELECT 1 FROM "CreditLedger" e WHERE e."stripeRef" = 'expire:' || c.id
          )
        ORDER BY c."expiresAt" ASC
        LIMIT 500
      `
    : await prisma.creditLedger.findMany({ where: { reason: "offer_bonus", stripeRef: { startsWith: BOOST_REF_PREFIX }, expiresAt: { lte: now } }, orderBy: { expiresAt: "asc" }, select: { id: true }, take: 500 });
  if (!due.length) return [];
  const done = typeof prisma.$queryRaw === "function"
    ? new Set<string>()
    : new Set((await prisma.creditLedger.findMany({ where: { stripeRef: { in: due.map((d) => `expire:${d.id}`) } }, select: { stripeRef: true } })).map((r) => r.stripeRef));
  const out: { ledgerId: string; expired: number }[] = [];
  for (const d of due) {
    if (done.has(`expire:${d.id}`)) continue;
    const r = await expireBoostCredits(d.id, BOOST_EXPIRE_NOTE);
    if (r?.applied) out.push({ ledgerId: d.id, expired: -r.delta });
  }
  return out;
}

export async function subsuccessBoostTick(now = new Date(), env: Record<string, string | undefined> = process.env): Promise<{ dry: boolean; results: Outcome[]; pending: number; expired: { ledgerId: string; expired: number }[]; skipped?: string }> {
  const [expired, flag] = await Promise.all([
    sweepExpiredBoosts(now),
    prisma.adsFeatureFlag.findUnique({ where: { key: SUBSCRIBER_SUCCESS_FLAG }, select: { enabled: true } }),
  ]);
  const dry = isSuccessDry(env);
  if (!flag?.enabled) return { dry, results: [], pending: 0, expired, skipped: "flag subscriber_success off" };
  const [reqs, handledRows] = await Promise.all([
    prisma.adsEvent.findMany({ where: { name: SS_BOOST_REQUEST_EVENT, createdAt: { gte: new Date(now.getTime() - 3 * DAY) } }, orderBy: { createdAt: "asc" }, take: 50, select: { id: true, workspaceId: true, props: true } }),
    prisma.adsEvent.findMany({ where: { name: SS_BOOST_RESULT_EVENT, createdAt: { gte: new Date(now.getTime() - 4 * DAY) } }, select: { props: true } }),
  ]);
  const handled = new Set(handledRows.map((r) => str(o(r.props).requestId)));
  const open = reqs.filter((r) => !handled.has(r.id));
  if (dry) return { dry, results: [], pending: open.length, expired, skipped: "dry (SUBSCRIBER_SUCCESS_DRY)" };
  const results: Outcome[] = [];
  for (const req of open) {
    const id = await claim(req.id, req.workspaceId);
    if (!id) continue;
    let out: Omit<Outcome, "requestId">;
    try { out = await executeBoost(req, now); } catch (e) { out = { status: "failed", note: (e instanceof Error ? e.message : String(e)).slice(0, 300) }; }
    await prisma.adsEvent.update({ where: { id }, data: { props: { requestId: req.id, ...out } } });
    results.push({ requestId: req.id, ...out });
  }
  return { dry, results, pending: 0, expired };
}

/** Active (unexpired, not yet swept) boosts for the billing page, soonest expiry first. */
export async function activeBoosts(workspaceId: string, now = new Date()): Promise<{ credits: number; expiresAt: Date }[]> {
  const rows = await prisma.creditLedger.findMany({ where: { workspaceId, reason: "offer_bonus", stripeRef: { startsWith: BOOST_REF_PREFIX }, expiresAt: { gt: now } }, orderBy: { expiresAt: "asc" }, select: { delta: true, expiresAt: true } });
  return rows.flatMap((r) => (r.expiresAt ? [{ credits: r.delta, expiresAt: r.expiresAt }] : []));
}
