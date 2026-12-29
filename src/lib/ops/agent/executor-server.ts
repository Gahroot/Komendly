// Executes the ops agent's money requests (web only: Stripe + credits.ts live here). The engine writes
// AdsEvent `ops_refund_request` / `ops_goodwill_request`; this re-checks every policy gate against the DB, executes
// once (a `*_result` row claims the request first: a crash leaves it "pending", never a double execution) and records
// the outcome. Refunds go through runSelfRefund (the customer's own 30-day guarantee path: eligibility, one refund per
// card, Stripe refund with metadata.product "ads", plan cancel); anything else is left for Nolan (needs_human).
import { prisma } from "@/lib/prisma";
import { adminAdjustCredits } from "@/lib/ads/credits";
import { runSelfRefund } from "@/lib/ads/self-refund";
import { OPS_AGENT_FLAG, OPS_REFUND_REQUEST_EVENT, OPS_REFUND_RESULT_EVENT } from "./contract";
import { goodwillAllowed, goodwillNote, LIMITS, REFUND_WORDS } from "./policy";

export const OPS_GOODWILL_REQUEST_EVENT = "ops_goodwill_request";
export const OPS_GOODWILL_RESULT_EVENT = "ops_goodwill_result";
export const OPS_AGENT_ACTOR = "ops-agent";
const DAY = 86_400_000;
const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

type Outcome = { status: "done" | "refused" | "needs_human" | "failed"; note: string };

async function claim(resultEvent: string, requestId: string, workspaceId: string | null): Promise<string | null> {
  const id = `${resultEvent}:${requestId}`;
  const prior = await prisma.adsEvent.findFirst({ where: { name: resultEvent, props: { path: ["requestId"], equals: requestId } }, select: { id: true } });
  if (prior) return null;
  try {
    await prisma.adsEvent.create({ data: { id, name: resultEvent, workspaceId, props: { requestId, status: "pending" } } });
    return id;
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return null;
    throw e;
  }
}
async function finish(id: string, requestId: string, out: Outcome & Record<string, unknown>): Promise<void> {
  await prisma.adsEvent.update({ where: { id }, data: { props: { requestId, ...out } as object } });
}

/** The customer asked in writing: the quote is verbatim in a reply from the account owner's own address. */
async function writtenRequest(ownerEmail: string, quote: string, since: Date): Promise<boolean> {
  const q = norm(quote);
  if (q.length < 6 || !REFUND_WORDS.test(q)) return false;
  const replies = await prisma.adsEvent.findMany({ where: { name: "email_replied", createdAt: { gte: since }, props: { path: ["from"], equals: ownerEmail.trim().toLowerCase() } }, select: { props: true } });
  return replies.some((r) => norm(str(o(r.props).text)).includes(q));
}

export async function executeRefund(req: { id: string; createdAt: Date; props: unknown }, now: Date): Promise<Outcome> {
  const p = o(req.props);
  const ws = await prisma.adsWorkspace.findUnique({ where: { id: str(p.workspaceId) } });
  if (!ws) return { status: "refused", note: "workspace not found" };
  const owner = await prisma.user.findUnique({ where: { id: ws.ownerId }, select: { id: true, email: true } });
  if (!owner) return { status: "refused", note: "no owner" };
  if (!(await writtenRequest(owner.email, str(p.quote), new Date(req.createdAt.getTime() - 30 * DAY)))) return { status: "refused", note: "no written refund request from the account owner matches the quote" };
  const doneToday = await prisma.adsEvent.count({ where: { name: OPS_REFUND_RESULT_EVENT, createdAt: { gte: new Date(now.getTime() - DAY) }, props: { path: ["status"], equals: "done" } } });
  if (doneToday >= LIMITS.maxRefundsPerDay) return { status: "needs_human", note: "daily refund cap reached" };
  // runSelfRefund re-checks the guarantee (30 days from the first payment, nothing refunded yet, one per card) and
  // refunds exactly the first payment's charge. Outside 30 days (live-in-7-days refunds of later months): Nolan.
  const r = await runSelfRefund(ws, owner, null);
  if (!r.ok) return { status: str(p.basis) === "live_7_day" ? "needs_human" : "refused", note: r.error };
  return { status: "done", note: `refunded $${(r.amountCents / 100).toFixed(2)} and canceled the plan` };
}

export async function executeGoodwill(req: { id: string; createdAt: Date; props: unknown }, now: Date): Promise<Outcome> {
  const p = o(req.props);
  const wsId = str(p.workspaceId), key = str(p.key), taskKey = str(p.taskKey);
  const amount = Number(p.amount);
  const sameIncident = await prisma.creditLedger.count({ where: { workspaceId: wsId, stripeRef: `admin:${key}` } });
  const todayRows = await prisma.adsEvent.findMany({ where: { name: OPS_GOODWILL_RESULT_EVENT, createdAt: { gte: new Date(now.getTime() - DAY) }, props: { path: ["status"], equals: "done" } }, select: { props: true } });
  const grantedToday = todayRows.reduce((n, r) => n + Number(o(r.props).amount ?? 0), 0);
  const gate = goodwillAllowed({ amount, grantedThisIncident: sameIncident, grantedToday, workspaceId: wsId || null, paying: true });
  if (!gate.ok) return { status: "refused", note: gate.reason };
  if (!key.startsWith(`ops-goodwill:${wsId}:`)) return { status: "refused", note: "bad ledger key" };
  const r = await adminAdjustCredits(wsId, gate.amount, OPS_AGENT_ACTOR, goodwillNote(taskKey, str(p.reason)), key);
  return r.applied ? { status: "done", note: `+${r.delta} credits, balance ${r.balance}` } : { status: "refused", note: "already granted (idempotent replay)" };
}

export async function opsExecutorTick(now = new Date()): Promise<{ refunds: Outcome[]; goodwill: Outcome[]; skipped?: string }> {
  const flag = await prisma.adsFeatureFlag.findUnique({ where: { key: OPS_AGENT_FLAG }, select: { enabled: true } });
  if (!flag?.enabled) return { refunds: [], goodwill: [], skipped: "flag ops_agent off" };
  const since = new Date(now.getTime() - 7 * DAY);
  const out = { refunds: [] as Outcome[], goodwill: [] as Outcome[] };
  for (const [reqEvent, resEvent, run, list] of [
    [OPS_REFUND_REQUEST_EVENT, OPS_REFUND_RESULT_EVENT, executeRefund, out.refunds],
    [OPS_GOODWILL_REQUEST_EVENT, OPS_GOODWILL_RESULT_EVENT, executeGoodwill, out.goodwill],
  ] as const) {
    const reqs = await prisma.$queryRaw<Array<{ id: string; workspaceId: string | null; createdAt: Date; props: unknown }>>`
      SELECT r."id", r."workspaceId", r."createdAt", r."props"
      FROM "AdsEvent" r
      WHERE r."name" = ${reqEvent}
        AND r."createdAt" >= ${since}
        AND NOT EXISTS (
          SELECT 1 FROM "AdsEvent" res
          WHERE res."name" = ${resEvent}
            AND (res."id" = ${resEvent} || ':' || r."id" OR res."props"->>'requestId' = r."id")
        )
      ORDER BY r."createdAt" ASC
      LIMIT 10
    `;
    for (const r of reqs) {
      const id = await claim(resEvent, r.id, r.workspaceId);
      if (!id) continue;
      let res: Outcome;
      try { res = await run(r, now); } catch (e) { res = { status: "failed", note: e instanceof Error ? e.message.slice(0, 300) : String(e) }; }
      await finish(id, r.id, { ...res, amount: o(r.props).amount ?? null, taskKey: o(r.props).taskKey ?? null });
      list.push(res);
    }
  }
  return out;
}
