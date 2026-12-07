// Local-only drill for live Ozzy follow-up against the disposable database. Scripted Shopify + capture sender cover
// duplicates, retry/restart, payment, opt-out, Shopify's own email, pause, disconnect, test-mode allowlist, outcomes.
// `--real-shopify` also runs one read-only sync against the dev store (client-credentials env required).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createDb } from "../src/db";
import { runFollowUpAction, runFollowUpSync, scheduleFollowUpSync, type SendFn } from "../src/jobs/follow-up-live";
import { actionId, attemptId, customerRef, LIVE, optOutId, summarize, workflowId, type WorkflowState } from "../../src/lib/follow-up/live";
import { ShopifySourceError, type ShopifyClient } from "../../src/lib/shopify/follow-up-source";

const url = "postgresql://ozzy_preview@127.0.0.1:54539/postgres";
if (process.env.DATABASE_URL !== url) throw new Error("Use only the designated disposable preview database.");
const db = createDb();
const HOUR = 3_600_000;
const T0 = Date.now() - 2 * HOUR;
const iso = (t: number) => new Date(t).toISOString();
const product = "refill-pack";
type C = { id: string; at: number; cust: string; completed?: boolean; mkt?: string; existing?: string; email: string };
const checkouts: C[] = [
  { id: "gid://shopify/AbandonedCheckout/101", at: T0 + 60_000, cust: "gid://shopify/Customer/1", email: "buyer@team.test" },
  { id: "gid://shopify/AbandonedCheckout/102", at: T0 + 60_000, cust: "gid://shopify/Customer/2", existing: "SCHEDULED", email: "buyer@team.test" },
  { id: "gid://shopify/AbandonedCheckout/103", at: T0 + 60_000, cust: "gid://shopify/Customer/3", email: "buyer@team.test" },
  { id: "gid://shopify/AbandonedCheckout/104", at: T0 + 60_000, cust: "gid://shopify/Customer/4", email: "stranger@else.test" },
  { id: "gid://shopify/AbandonedCheckout/105", at: T0 + 60_000, cust: "gid://shopify/Customer/5", email: "buyer@team.test" },
  { id: "gid://shopify/AbandonedCheckout/106", at: T0 + 60_000, cust: "gid://shopify/Customer/6", email: "buyer@team.test" },
  { id: "gid://shopify/AbandonedCheckout/107", at: T0 + 60_000, cust: "gid://shopify/Customer/7", mkt: "NOT_SUBSCRIBED", email: "buyer@team.test" },
  { id: "gid://shopify/AbandonedCheckout/099", at: T0 - HOUR, cust: "gid://shopify/Customer/9", email: "buyer@team.test" }, // before activation
];
type O = { id: string; name: string; at: number; cust: string | null; utm?: { source: string; content: string } };
const orders: O[] = [];
let tokenBroken = false;
const fake: ShopifyClient = {
  async query<T>(step: ShopifySourceError["step"], q: string, v?: Record<string, unknown>): Promise<T> {
    if (tokenBroken) throw new ShopifySourceError(step, "Shopify access was revoked.", true);
    const money = (a: number) => ({ shopMoney: { amount: String(a), currencyCode: "USD" } });
    const items = { nodes: [{ product: { handle: product } }] };
    if (q.includes("FuCheckouts")) return { abandonedCheckouts: { nodes: checkouts.map((c) => ({ id: c.id, createdAt: iso(c.at), completedAt: c.completed ? iso(c.at + 1000) : null, abandonedCheckoutUrl: `https://store.test/recover/${c.id.split("/").pop()}`, totalPriceSet: money(25), customer: { id: c.cust }, lineItems: items })) } } as T;
    if (q.includes("FuOrders")) return { orders: { nodes: orders.map((o) => ({ id: o.id, name: o.name, createdAt: iso(o.at), test: false, displayFinancialStatus: "PAID", cancelledAt: null, customer: o.cust ? { id: o.cust } : null, totalPriceSet: money(25), totalRefundedSet: money(0), lineItems: items, customerJourneySummary: o.utm ? { lastVisit: { utmParameters: o.utm } } : null })) } } as T;
    if (q.includes("shop { name }")) return { shop: { name: "Drill Store" } } as T;
    if (q.includes("FuFresh")) {
      const c = checkouts.find((x) => x.id === v?.id)!;
      return { node: { completedAt: c.completed ? iso(c.at + 1000) : null, abandonedCheckoutUrl: "https://store.test/recover", customer: { defaultEmailAddress: { emailAddress: c.email, marketingState: c.mkt ?? "SUBSCRIBED" } } },
        abandonmentByAbandonedCheckoutId: { emailState: c.existing ?? "NOT_SENT", customerHasNoOrderSinceAbandonment: !orders.some((o) => o.cust === c.cust && o.at > c.at) } } as T;
    }
    throw new Error(`unexpected query ${q.slice(0, 40)}`);
  },
};
const sent: Parameters<SendFn>[0][] = [];
const send: SendFn = async (m) => { sent.push(m); return { status: "accepted", providerReceiptId: `<drill-${sent.length}@capture>` }; };
const env = { FOLLOW_UP_RECIPIENT_ALLOWLIST: "buyer@team.test", LIFECYCLE_EMAIL_SECRET: "drill-secret", NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3412" };

async function main() {
  const uid = randomUUID().slice(0, 8);
  const user = await db.user.create({ data: { email: `drill-${uid}@komendly.test`, name: "Drill owner", passwordHash: "x" } as never });
  const ws = await db.adsWorkspace.create({ data: { name: `Drill ${uid}`, ownerId: user.id, subscriptionStatus: "active", adsPlan: "ad_department" } });
  await db.adsFeatureFlag.upsert({ where: { key: LIVE.FLAG }, create: { key: LIVE.FLAG, enabled: true }, update: { enabled: true } });
  const state: WorkflowState = { revision: 1, status: "active", shopDomain: "drill-store.myshopify.com", activatedAt: T0, testMode: false,
    rules: { conversion: { kind: "conversion", url: `https://store.test/products/${product}`, offer: "Refill pack", message: "Still thinking it over? Your refill pack is waiting.", delayHours: 1, version: "1", approvedAt: T0, productHandle: product } },
    sync: { lastAttemptAt: null, lastOkAt: null, failingStep: null, error: null } };
  await db.adsEvent.create({ data: { id: workflowId(ws.id), name: LIVE.STATE, workspaceId: ws.id, userId: user.id, props: state as never } });
  const deps = (now: number) => ({ env, now: () => now, client: async () => fake, send });
  const now = Date.now();

  assert.ok((await scheduleFollowUpSync(db, now)) >= 1, "tick queues a sync for the active workflow");
  const s1 = await runFollowUpSync(db, { id: "s1", workspaceId: ws.id }, deps(now));
  const s2 = await runFollowUpSync(db, { id: "s2", workspaceId: ws.id }, deps(now));
  assert.equal((s1 as { queued: number }).queued, 7, "7 fresh checkouts queue (pre-activation one ignored)");
  assert.equal((s2 as { queued: number }).queued, 0, "duplicate sync queues nothing");
  const jobs = await db.adJob.findMany({ where: { workspaceId: ws.id, type: LIVE.ACTION_JOB } });
  assert.equal(jobs.length, 7);
  const byCheckout = (n: string) => jobs.find((j) => (j.payload as { recordId: string }).recordId.endsWith(n))!;

  // Paid before due, Komendly opt-out, and a crash after a send attempt started.
  checkouts.find((c) => c.id.endsWith("103"))!.completed = true;
  await db.adsEvent.create({ data: { id: optOutId(ws.id, customerRef(ws.id, "gid://shopify/Customer/5")), name: LIVE.OPT_OUT, workspaceId: ws.id, props: { at: now } } });
  const j6 = byCheckout("106");
  await db.adsEvent.create({ data: { id: attemptId(`${j6.id}:1`), name: LIVE.ATTEMPT, workspaceId: ws.id, props: { status: "started", at: now } } });

  const due = T0 + 60_000 + HOUR + 1000;
  const results: Record<string, unknown> = {};
  for (const j of jobs) results[(j.payload as { recordId: string }).recordId.split("/").pop()!] = await runFollowUpAction(db, j as never, deps(due));
  console.log(JSON.stringify(results));
  assert.deepEqual(results["101"], { status: "sent" });
  assert.deepEqual(results["102"], { status: "stopped", reason: "existing_flow_acted" });
  assert.deepEqual(results["103"], { status: "stopped", reason: "paid" });
  assert.equal((results["104"] as { status: string }).status, "needs_review");
  assert.deepEqual(results["105"], { status: "stopped", reason: "opted_out" });
  assert.equal((results["106"] as { status: string; reason: string }).reason, "prior_attempt_unresolved");
  assert.deepEqual(results["107"], { status: "stopped", reason: "opted_out" });
  assert.equal(sent.length, 1, "exactly one email, to the allowlisted inbox");
  assert.equal(sent[0]!.to, "buyer@team.test");
  assert.ok(sent[0]!.headers["List-Unsubscribe"]?.includes("/api/follow-up/opt-out?t="));

  // Retry / restart of an already-handled action sends nothing.
  assert.deepEqual(await runFollowUpAction(db, byCheckout("101") as never, deps(due + 1000)), { status: "skipped", reason: "already_handled" });
  assert.equal(sent.length, 1);

  // Buyer orders after the email; another order arrived through a Komendly-tagged ad.
  orders.push({ id: "gid://shopify/Order/9001", name: "#9001", at: due + HOUR, cust: "gid://shopify/Customer/1" });
  orders.push({ id: "gid://shopify/Order/9002", name: "#9002", at: due + HOUR, cust: null, utm: { source: "komendly", content: "ad_drill_1" } });
  const s3 = await runFollowUpSync(db, { id: "s3", workspaceId: ws.id }, deps(due + 2 * HOUR));
  assert.equal((s3 as { outcomes: number }).outcomes, 2);

  // Pause: no new sync, and a queued action stops.
  checkouts.push({ id: "gid://shopify/AbandonedCheckout/108", at: due + 3 * HOUR, cust: "gid://shopify/Customer/8", email: "buyer@team.test" });
  const paused = { ...state, status: "paused" as const };
  await db.adsEvent.update({ where: { id: workflowId(ws.id) }, data: { props: paused as never } });
  assert.deepEqual(await runFollowUpSync(db, { id: "s4", workspaceId: ws.id }, deps(due + 4 * HOUR)), { status: "skipped", reason: "not_active" });
  await db.adsEvent.update({ where: { id: workflowId(ws.id) }, data: { props: state as never } });
  await runFollowUpSync(db, { id: "s5", workspaceId: ws.id }, deps(due + 4 * HOUR));
  const j8 = (await db.adJob.findMany({ where: { workspaceId: ws.id, type: LIVE.ACTION_JOB } })).find((j) => (j.payload as { recordId: string }).recordId.endsWith("108"))!;
  await db.adsEvent.update({ where: { id: workflowId(ws.id) }, data: { props: paused as never } });
  assert.deepEqual(await runFollowUpAction(db, j8 as never, deps(due + 6 * HOUR)), { status: "stopped", reason: "paused" });

  // Disconnect: sync records the failing step; a queued action stops as disconnected.
  await db.adsEvent.update({ where: { id: workflowId(ws.id) }, data: { props: state as never } });
  checkouts.push({ id: "gid://shopify/AbandonedCheckout/109", at: due + 3 * HOUR, cust: "gid://shopify/Customer/10", email: "buyer@team.test" });
  await runFollowUpSync(db, { id: "s6", workspaceId: ws.id }, deps(due + 4 * HOUR));
  const j9 = (await db.adJob.findMany({ where: { workspaceId: ws.id, type: LIVE.ACTION_JOB } })).find((j) => (j.payload as { recordId: string }).recordId.endsWith("109"))!;
  tokenBroken = true;
  const s7 = await runFollowUpSync(db, { id: "s7", workspaceId: ws.id }, deps(due + 5 * HOUR));
  assert.equal((s7 as { step: string }).step, "checkouts");
  const after = await db.adsEvent.findUnique({ where: { id: workflowId(ws.id) } });
  assert.ok((after!.props as WorkflowState).sync.error?.includes("revoked"));
  assert.deepEqual(await runFollowUpAction(db, j9 as never, deps(due + 6 * HOUR)), { status: "stopped", reason: "disconnected" });
  assert.equal(sent.length, 1, "still only one email");

  const rows = await db.adsEvent.findMany({ where: { workspaceId: ws.id }, select: { id: true, name: true, createdAt: true, props: true } });
  const summary = summarize(rows.map((r) => ({ ...r, createdAt: r.createdAt.getTime() })), Date.now());
  console.log(JSON.stringify({ summary, firstHandled: rows.some((r) => r.name === LIVE.FIRST_HANDLED), actionHistory: rows.filter((r) => r.name === LIVE.ACTION).length, noContactInHistory: !JSON.stringify(rows).includes("buyer@team.test") }));
  assert.ok(!JSON.stringify(rows).includes("buyer@team.test"), "history stores no buyer email");
  // Weekly owner email: once per week, with last week's verified results and the next ad.
  const { sendWeeklyDigests } = await import("../src/jobs/follow-up-live");
  const mails: { subject: string; text: string; to: string }[] = [];
  const nextWeek = Date.now() + 8 * 864e5;
  const n1 = await sendWeeklyDigests(db, { env, now: () => nextWeek, send: async (m) => { mails.push(m); } });
  const n2 = await sendWeeklyDigests(db, { env, now: () => nextWeek + 60_000, send: async (m) => { mails.push(m); } });
  const mine = mails.filter((m) => m.to === user.email);
  assert.equal(mine.length, 1, "one weekly email per owner per week");
  assert.ok(n1 >= 1 && n2 === 0);
  console.log(JSON.stringify({ weekly: mine[0]!.subject, firstLine: mine[0]!.text.split("\n")[0] }));
  assert.equal(actionId("x"), actionId("x"));
  console.log("DRILL PASSED");
}
async function realShopify() {
  // Read-only: the real dev store through the client-credentials grant (FOLLOW_UP_SHOPIFY_CLIENT_ID/SECRET). Nothing is sent.
  const uid = randomUUID().slice(0, 8);
  const user = await db.user.create({ data: { email: `real-${uid}@komendly.test`, name: "Real store drill", passwordHash: "x" } as never });
  const ws = await db.adsWorkspace.create({ data: { name: `Real ${uid}`, ownerId: user.id, subscriptionStatus: "active", adsPlan: "ad_department" } });
  await db.adsFeatureFlag.upsert({ where: { key: LIVE.FLAG }, create: { key: LIVE.FLAG, enabled: true }, update: { enabled: true } });
  const now = Date.now();
  const state: WorkflowState = { revision: 1, status: "active", shopDomain: "komendly-test-store.myshopify.com", activatedAt: now - 30 * 24 * HOUR, testMode: true,
    rules: { conversion: { kind: "conversion", url: "https://komendly-test-store.myshopify.com/", offer: "Test store", message: "Test", delayHours: 1, version: "1", approvedAt: now, productHandle: null } },
    sync: { lastAttemptAt: null, lastOkAt: null, failingStep: null, error: null } };
  await db.adsEvent.create({ data: { id: workflowId(ws.id), name: LIVE.STATE, workspaceId: ws.id, userId: user.id, props: state as never } });
  const r = await runFollowUpSync(db, { id: "real", workspaceId: ws.id }, { send: async () => { throw new Error("no sends in real-store drill"); } });
  const rows = await db.adsEvent.findMany({ where: { workspaceId: ws.id, name: LIVE.SOURCE }, select: { props: true } });
  const after = (await db.adsEvent.findUnique({ where: { id: workflowId(ws.id) } }))!.props as WorkflowState;
  console.log(JSON.stringify({ result: r, sourceEvents: rows.map((x) => { const p = x.props as { type: string; test: boolean; label: string }; return [p.type, p.label, p.test]; }), sync: after.sync }));
  assert.equal((r as { status: string }).status, "synced");
  console.log("REAL SHOPIFY SYNC PASSED");
}
async function watchLive() {
  // Local live worker: real Shopify reads (client credentials), real SMTP to FOLLOW_UP_SMTP_URL (use a capture service),
  // test-mode allowlist. Mirrors the runner: 5-min sync tick + claim/run follow_up_* jobs.
  const { claimJobs, completeJob, failJob } = await import("../src/queue/queue");
  if (!process.env.FOLLOW_UP_SMTP_URL?.includes("ethereal")) throw new Error("Local live worker only sends through a capture SMTP (Ethereal).");
  console.log("Ozzy local live worker ready.");
  let lastTick = 0;
  for (;;) {
    if (Date.now() - lastTick > 60_000) { lastTick = Date.now(); const n = await scheduleFollowUpSync(db); if (n) console.log(JSON.stringify({ tick: n })); }
    const [job] = await claimJobs(db, "follow-up-local-worker", [LIVE.SYNC_JOB, LIVE.ACTION_JOB], 1);
    if (!job) { await new Promise((r) => setTimeout(r, 1500)); continue; }
    try {
      const result = job.type === LIVE.SYNC_JOB ? await runFollowUpSync(db, job) : await runFollowUpAction(db, job);
      await completeJob(db, job.id, { result, durationMs: 0, costMicros: 0 });
      console.log(JSON.stringify({ type: job.type, result }));
    } catch (e) {
      await failJob(db, job, e instanceof Error ? e.message : "failed", { durationMs: 0, costMicros: 0 });
      console.log(JSON.stringify({ type: job.type, error: e instanceof Error ? e.message : String(e) }));
    }
  }
}
(process.argv.includes("--watch-live") ? watchLive() : process.argv.includes("--real-shopify") ? realShopify() : main()).finally(() => db.$disconnect()).catch((e) => { console.error(e); process.exit(1); });
