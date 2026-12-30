// Live Ozzy follow-up (Shopify reference setup). Runs with no browser session:
//  - scheduleFollowUpSync (runner tick, 5 min): one follow_up_sync AdJob per active workflow per 5-min bucket (id-deduped).
//  - follow_up_sync: read checkouts/orders since activation, record buyer activity, queue due actions (AdJob id per
//    action key => duplicates/retries/restarts give at most one action), record order outcomes with decideOutcome
//    (src/lib/follow-up/outcomes.ts): results need source evidence; same-customer timing is an association only.
//  - follow_up_action: dispatchFollowUp (src/lib/follow-up/dispatch.ts) with a fresh provider check right before send,
//    a durable attempt row before any I/O (a crash mid-send goes to review, never resend), single sending path.
// Kill switch: AdsFeatureFlag sys_follow_up (EMERGENCY_FLAGS). Test mode: recipients must be allowlisted.
import { withHome } from "../../../src/lib/ads/client-workspaces";
import nodemailer from "nodemailer";
import type { Prisma } from "@prisma/client";
import { dispatchFollowUp, type DispatchResult } from "../../../src/lib/follow-up/dispatch";
import { decideOutcome, isInternalShop, type SentFollowUp } from "../../../src/lib/follow-up/outcomes";
import { withFollowUpTag } from "../../../src/lib/ads/attribution";
import type { DeliveryObservation, FollowUpAction } from "../../../src/lib/follow-up/policy";
import {
  actionId, actionPayload, contactCapped, FU_CONTACT_COOLDOWN_MS, quietUntil, actionProps, attemptId, customerRef, emptySync, firstHandledId, LIVE, LOOKBACK_MS, optOutId, outcomeId,
  nextCreative, storeConstraints, planFromRecords, recipientAllowed, summarize, weekStart, renderFollowUp, signOptOut, snapshotFor, sourceEvents, subscriptionState, syncJobId, workflowId, workflowState,
  type ActionPayload, type ActionProps, type FreshRecord, type OrderRecord, type WorkflowState,
} from "../../../src/lib/follow-up/live";
import { clientCredentialsToken, freshCheckout, freshCustomer, readCheckouts, readOrders, readStoreName, readStoreTimezone, shopifyClient, ShopifySourceError, type ShopifyClient } from "../../../src/lib/shopify/follow-up-source";
import type { Db } from "../db";
import type { ClaimedJob } from "../queue/queue";

type Env = Record<string, string | undefined>;
export type SendFn = (m: { to: string; from: string; replyTo: string | null; subject: string; text: string; html: string; headers: Record<string, string> }) => Promise<DeliveryObservation>;
export interface LiveDeps { env?: Env; now?: () => number; client?: (shop: string) => Promise<ShopifyClient>; send?: SendFn }

const asJson = (v: unknown) => v as Prisma.InputJsonObject;

async function flagOn(db: Db) {
  return Boolean((await db.adsFeatureFlag.findUnique({ where: { key: LIVE.FLAG } }))?.enabled);
}
async function loadState(db: Pick<Db, "adsEvent">, ws: string): Promise<WorkflowState | null> {
  const row = await db.adsEvent.findUnique({ where: { id: workflowId(ws) }, select: { props: true, name: true, workspaceId: true } });
  if (!row || row.name !== LIVE.STATE || row.workspaceId !== ws) return null;
  const p = workflowState.safeParse(row.props);
  return p.success ? p.data : null;
}
const defaultClient = (env: Env) => async (shop: string) => shopifyClient(shop, await clientCredentialsToken(shop, env));

const followUpTransportCache = new Map<string, nodemailer.Transporter>();

export function smtpSend(env: Env): SendFn {
  const url = env.FOLLOW_UP_SMTP_URL;
  const timeouts = { pool: true, maxConnections: 2, connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000 };
  const key = url ? `url:${url}` : env.SMTP_HOST ? JSON.stringify([env.SMTP_HOST, Number(env.SMTP_PORT || 587), env.SMTP_USER, env.SMTP_PASS]) : null;
  let transport: nodemailer.Transporter | null = null;
  if (key) {
    transport = followUpTransportCache.get(key) ?? null;
    if (!transport) {
      transport = url
        ? nodemailer.createTransport(url, timeouts)
        : nodemailer.createTransport({ host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: Number(env.SMTP_PORT) === 465, ...timeouts, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } });
      followUpTransportCache.set(key, transport);
    }
  }
  return async (m) => {
    if (!transport) return { status: "definitely_not_sent", retryAt: Date.now() + 15 * 60_000 };
    try {
      const info = await transport.sendMail({ from: m.from, to: m.to, replyTo: m.replyTo ?? undefined, subject: m.subject, text: m.text, html: m.html, headers: m.headers });
      return info.messageId ? { status: "accepted", providerReceiptId: String(info.messageId) } : { status: "uncertain" };
    } catch (e) {
      // Failed before the server took the message (connect/auth/greeting): definitely not sent. Anything later is uncertain.
      const code = (e as { code?: string }).code;
      return code && ["ECONNECTION", "ECONNREFUSED", "EAUTH", "ETIMEDOUT", "EDNS", "ESOCKET"].includes(code) && !(e as { responseCode?: number }).responseCode
        ? { status: "definitely_not_sent", retryAt: Date.now() + 15 * 60_000 } : { status: "uncertain" };
    }
  };
}

/** Runner tick: queue one sync per active workflow per 5-minute bucket. */
export async function scheduleFollowUpSync(db: Db, now = Date.now()) {
  if (!(await flagOn(db))) return 0;
  const rows = await db.adsEvent.findMany({ where: { name: LIVE.STATE }, select: { workspaceId: true, props: true }, take: 500 });
  const data = rows.flatMap((r) => {
    const s = workflowState.safeParse(r.props);
    return r.workspaceId && s.success && s.data.status === "active" ? [{ id: syncJobId(r.workspaceId, now), type: LIVE.SYNC_JOB, workspaceId: r.workspaceId, payload: {}, runAt: new Date(now) }] : [];
  });
  if (!data.length) return 0;
  return (await db.adJob.createMany({ data, skipDuplicates: true })).count;
}

async function setSync(db: Db, ws: string, patch: Partial<WorkflowState["sync"]>) {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "AdsWorkspace" WHERE id = ${ws} FOR UPDATE`;
    const s = await loadState(tx, ws);
    if (!s) return;
    await tx.adsEvent.update({ where: { id: workflowId(ws) }, data: { props: asJson({ ...s, sync: { ...emptySync, ...s.sync, ...patch } }) } });
  });
}

export async function runFollowUpSync(db: Db, job: Pick<ClaimedJob, "id" | "workspaceId">, deps: LiveDeps = {}) {
  const env = deps.env ?? process.env; const now = (deps.now ?? Date.now)();
  const ws = job.workspaceId;
  if (!ws) return { status: "skipped", reason: "no_workspace" };
  if (!(await flagOn(db))) return { status: "skipped", reason: "kill_switch" };
  const state = await loadState(db, ws);
  if (!state || state.status !== "active") return { status: "skipped", reason: "not_active" };
  await setSync(db, ws, { lastAttemptAt: now });
  let checkouts, orders;
  try {
    const c = await (deps.client ?? defaultClient(env))(state.shopDomain);
    const since = Math.max(state.activatedAt - 24 * 3_600_000, now - LOOKBACK_MS);
    [checkouts, orders] = [await readCheckouts(c, since), await readOrders(c, now - LOOKBACK_MS)];
  } catch (e) {
    const err = e instanceof ShopifySourceError ? e : new ShopifySourceError("store", "Couldn't reach Shopify.");
    await setSync(db, ws, { failingStep: err.step, error: err.message });
    return { status: "failed", step: err.step, permanent: err.permanent };
  }
  const internal = isInternalShop(state.shopDomain);
  const src = sourceEvents(ws, checkouts, orders, internal);
  const owner = (await db.adsWorkspace.findUnique({ where: { id: ws }, select: { ownerId: true } }))?.ownerId ?? null;
  const recorded = src.length ? (await db.adsEvent.createMany({ data: src.map((r) => ({ id: r.id, name: LIVE.SOURCE, workspaceId: ws, userId: owner, props: asJson(r.props), createdAt: new Date(r.props.occurredAt) })), skipDuplicates: true })).count : 0;

  const planned = planFromRecords(ws, state, checkouts, orders, now);
  let queued = 0;
  for (const p of planned) {
    const id = actionId(p.action.key);
    const ref = customerRef(ws, p.payload.customerGid);
    const created = await db.$transaction(async (tx) => {
      // Test mode sends only to allowlisted (internal) inboxes and the pilot store is internal: label those actions test.
      const hist: ActionProps = { status: "queued", kind: p.payload.kind, ruleVersion: p.payload.ruleVersion, recordId: p.payload.recordId, customerRef: ref, dueAt: p.payload.dueAt, at: now, reason: null, receiptId: null, test: p.payload.test || state.testMode || internal };
      const n = (await tx.adsEvent.createMany({ data: [{ id, name: LIVE.ACTION, workspaceId: ws, userId: owner, props: asJson(hist) }], skipDuplicates: true })).count;
      if (n) await tx.adJob.createMany({ data: [{ id, type: LIVE.ACTION_JOB, workspaceId: ws, payload: asJson(p.payload), runAt: new Date(p.payload.dueAt), maxAttempts: 1 }], skipDuplicates: true });
      return n;
    });
    queued += created;
  }
  const outcomes = await recordOutcomes(db, ws, owner, orders, now, internal);
  await setSync(db, ws, { lastOkAt: now, failingStep: null, error: null });
  return { status: "synced", checkouts: checkouts.length, orders: orders.length, recorded, queued, outcomes };
}

/** One outcome row per paid order (id from the order id, so an order with both a Komendly-ad acquisition and a later
 *  follow-up assist is stored and counted once). What it may claim is decided by the shared decideOutcome. */
async function recordOutcomes(db: Db, ws: string, owner: string | null, orders: OrderRecord[], now: number, internal: boolean) {
  let n = 0;
  for (const o of orders) {
    if (o.cancelled || !["PAID", "PARTIALLY_REFUNDED", "REFUNDED"].includes(o.financial)) continue;
    const ref = o.customerGid ? customerRef(ws, o.customerGid) : null;
    const or: Prisma.AdsEventWhereInput[] = [];
    if (ref) or.push({ props: { path: ["customerRef"], equals: ref } });
    if (o.followUpActionId) or.push({ id: o.followUpActionId });
    if (!o.komendlyAdId && !or.length) continue;
    const rows = or.length ? await db.adsEvent.findMany({ where: { workspaceId: ws, name: LIVE.ACTION, props: { path: ["status"], equals: "sent" }, OR: or }, select: { id: true, props: true }, take: 50 }) : [];
    const sent: SentFollowUp[] = rows.flatMap((r) => { const p = actionProps.safeParse(r.props); return p.success ? [{ id: r.id, at: p.data.at, customerRef: p.data.customerRef, test: p.data.test }] : []; });
    const props = decideOutcome({ ...o, customerRef: ref }, sent, { internal });
    if (!props) continue;
    await db.adsEvent.upsert({ where: { id: outcomeId(ws, o.id) }, create: { id: outcomeId(ws, o.id), name: LIVE.OUTCOME, workspaceId: ws, userId: owner, props: asJson(props), createdAt: new Date(Math.min(now, o.createdAt)) }, update: { props: asJson(props) } });
    n++;
  }
  return n;
}

async function setAction(db: Db, id: string, from: ActionProps["status"][], patch: Partial<ActionProps>) {
  const row = await db.adsEvent.findUnique({ where: { id }, select: { props: true } });
  const p = row && actionProps.safeParse(row.props);
  if (!p?.success || !from.includes(p.data.status)) return false;
  // Compare-and-set on the status the row had when read.
  const n = await db.adsEvent.updateMany({ where: { id, props: { path: ["status"], equals: p.data.status } }, data: { props: asJson({ ...p.data, ...patch }) } });
  return n.count === 1;
}

export async function runFollowUpAction(db: Db, job: Pick<ClaimedJob, "id" | "workspaceId" | "payload">, deps: LiveDeps = {}) {
  const env = deps.env ?? process.env; const clock = deps.now ?? Date.now;
  const payload: ActionPayload = actionPayload.parse(job.payload);
  const ws = job.workspaceId;
  const id = actionId(payload.key);
  if (!ws || !(job.id === id || job.id.startsWith(`${id}:r`))) throw new Error("Invalid follow-up action job.");
  const action: FollowUpAction = { key: payload.key, ruleVersion: payload.ruleVersion, dueAt: payload.dueAt,
    opportunity: { workspaceId: ws, offerId: payload.offerUrl, kind: payload.kind, source: LIVE.SOURCE_NAME, sourceRecordId: payload.recordId, occurredAt: payload.occurredAt } };
  const ref = customerRef(ws, payload.customerGid);
  let fresh: (FreshRecord & { recoverUrl?: string | null }) | null = null;
  let detail: string | null = null;
  let shop: { client: ShopifyClient; name: string; timezone: string | null } | null = null;

  const result: DispatchResult = await dispatchFollowUp(payload.key, {
    now: clock,
    queue: {
      async claimDue() {
        const row = await db.adsEvent.findUnique({ where: { id }, select: { props: true } });
        const p = row && actionProps.safeParse(row.props);
        return p?.success && p.data.status === "queued" ? { claimId: job.id, action } : null;
      },
      async beginAttempt() {
        return db.$transaction(async (tx) => {
          const tries = await tx.adsEvent.findMany({ where: { workspaceId: ws, name: LIVE.ATTEMPT, id: { in: [1, 2, 3, 4].map((n) => attemptId(`${id}:${n}`)) } }, select: { props: true } });
          // A started attempt without a definite "not sent" means a send may have happened: never retry it.
          if (tries.some((t) => (t.props as { status?: string } | null)?.status !== "not_sent")) return null;
          const st = await loadState(tx, ws);
          if (!st || st.status !== "active" || st.rules[payload.kind]?.version !== payload.ruleVersion) return null;
          const attempt = tries.length + 1;
          await tx.adsEvent.create({ data: { id: attemptId(`${id}:${attempt}`), name: LIVE.ATTEMPT, workspaceId: ws, props: { status: "started", at: clock() } } });
          return { attempt };
        });
      },
      async finish() { /* recorded below from the returned result */ },
    },
    async getFreshState() {
      const [state, wsRow, opt, on] = await Promise.all([loadState(db, ws), db.adsWorkspace.findUnique({ where: { id: ws }, select: { subscriptionStatus: true, suspendedAt: true, parentWorkspaceId: true } }).then((w) => (w ? withHome(db, w) : null)),
        db.adsEvent.findUnique({ where: { id: optOutId(ws, ref) }, select: { id: true } }), flagOn(db)]);
      let connected: boolean | null = null;
      if (state && state.status === "active" && on) {
        try {
          const client = await (deps.client ?? defaultClient(env))(state.shopDomain);
          shop = { client, name: await readStoreName(client), timezone: await readStoreTimezone(client) };
          fresh = payload.kind === "conversion" ? await freshCheckout(client, payload.recordId) : await freshCustomer(client, payload.customerGid, payload.occurredAt);
          connected = true;
        } catch (e) {
          if (e instanceof ShopifySourceError && e.permanent) connected = false;
          detail = e instanceof Error ? e.message : "Shopify check failed.";
        }
      }
      const sub = wsRow ? subscriptionState(wsRow) : "unknown";
      if (sub !== "active") detail = sub === "ended" ? "Your Komendly plan has ended, so Ozzy stopped sending." : "Ozzy sends follow-ups once your Komendly plan is active. Nothing was sent.";
      if (fresh?.email && !recipientAllowed(fresh.email, env)) { detail = "Test mode: this buyer isn't on the allowlist, so nothing was sent."; fresh = { ...fresh, email: null }; }
      if (fresh && fresh.marketing === "SUBSCRIBED" && !fresh.email && !detail) detail = "Shopify didn't return the buyer's email.";
      // Per-contact cap: any follow-up already SENT to this buyer inside the cooldown (either rule) = no second one.
      const sentRows = await db.adsEvent.findMany({ where: { workspaceId: ws, name: LIVE.ACTION, id: { not: id }, AND: [{ props: { path: ["customerRef"], equals: ref } }, { props: { path: ["status"], equals: "sent" } }] }, select: { props: true }, take: 20 });
      const sentAts = sentRows.flatMap((r) => { const p = actionProps.safeParse(r.props); return p.success ? [p.data.at] : []; });
      return snapshotFor(ws, action, { state, subscription: wsRow ? subscriptionState(wsRow) : "unknown", connected, optedOut: Boolean(opt), flagOn: on, fresh,
        quietUntil: shop ? quietUntil(clock(), shop.timezone) : null, contactCapped: contactCapped(sentAts, clock(), FU_CONTACT_COOLDOWN_MS) });
    },
    async send(_a, idempotencyKey) {
      const st = await loadState(db, ws);
      const rule = st?.rules[payload.kind];
      const f = fresh;
      if (!st || !rule || !f?.email || !shop) return { status: "definitely_not_sent", retryAt: 0 };
      // Never send a buyer email whose unsubscribe link can't work.
      if (!env.LIFECYCLE_EMAIL_SECRET?.trim()) return { status: "definitely_not_sent", retryAt: clock() + 60 * 60_000 };
      const ownerEmail = (await db.adsWorkspace.findUnique({ where: { id: ws }, select: { ownerId: true } }).then((w) => w && db.user.findUnique({ where: { id: w.ownerId }, select: { email: true } })))?.email ?? null;
      const base = (env.LIFECYCLE_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "");
      const optOutUrl = `${base}/api/follow-up/opt-out?t=${signOptOut(ws, ref, env.LIFECYCLE_EMAIL_SECRET ?? "")}`;
      // Tagged with this action so a later Shopify order can show it came through Ozzy's email (assist evidence).
      const link = withFollowUpTag(payload.kind === "conversion" && f.recoverUrl ? f.recoverUrl : rule.url, id);
      const mail = renderFollowUp({ message: rule.message, offer: rule.offer, storeName: shop.name, link, optOutUrl });
      const from = `"${shop.name.replace(/["\\]/g, "")}" <${env.FOLLOW_UP_FROM_ADDRESS ?? env.SMTP_FROM?.match(/<([^>]+)>/)?.[1] ?? env.SMTP_FROM ?? "ozzy@komendly.com"}>`;
      return (deps.send ?? smtpSend(env))({ to: f.email, from, replyTo: ownerEmail, ...mail,
        headers: { "List-Unsubscribe": `<${optOutUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "X-Komendly-Follow-Up": idempotencyKey.slice(0, 200) } });
    },
  });

  const now = clock();
  if (result.status === "not_claimed") {
    // A prior attempt may have sent (crash/restart mid-send): route to review instead of sending again.
    const moved = await setAction(db, id, ["queued"], { status: "needs_review", reason: "delivery_uncertain", at: now });
    return { status: moved ? "needs_review" : "skipped", reason: moved ? "prior_attempt_unresolved" : "already_handled" };
  }
  const attempts = await db.adsEvent.findMany({ where: { workspaceId: ws, name: LIVE.ATTEMPT, id: { in: [1, 2, 3, 4].map((n) => attemptId(`${id}:${n}`)) } }, select: { id: true, props: true } });
  const open = attempts.find((a) => (a.props as { status?: string })?.status === "started");
  if (result.status === "queued") {
    if (open) await db.adsEvent.update({ where: { id: open.id }, data: { props: { status: "not_sent", at: now } } });
    const n = attempts.length + 1;
    await db.adJob.createMany({ data: [{ id: `${id}:r${n}:${result.dueAt}`, type: LIVE.ACTION_JOB, workspaceId: ws, payload: asJson(payload), runAt: new Date(result.dueAt), maxAttempts: 1 }], skipDuplicates: true });
    return { status: "queued", dueAt: result.dueAt };
  }
  if (result.status === "accepted" || result.status === "delivered") {
    if (open) await db.adsEvent.update({ where: { id: open.id }, data: { props: { status: "accepted", at: now } } });
    await setAction(db, id, ["queued"], { status: "sent", receiptId: result.providerReceiptId, at: now, reason: null });
    const owner = (await db.adsWorkspace.findUnique({ where: { id: ws }, select: { ownerId: true } }))?.ownerId ?? null;
    await db.adsEvent.createMany({ data: [{ id: firstHandledId(ws), name: LIVE.FIRST_HANDLED, workspaceId: ws, userId: owner, props: { actionId: id, kind: payload.kind, at: now } }], skipDuplicates: true });
    return { status: "sent" };
  }
  if (result.status === "stopped") {
    await setAction(db, id, ["queued"], { status: "stopped", reason: result.reason, at: now });
    return { status: "stopped", reason: result.reason };
  }
  if (result.status !== "review") throw new Error(`Unexpected follow-up result ${result.status}`);
  const handoff = detail !== null && result.reason === "state_unknown";
  await setAction(db, id, ["queued"], { status: handoff ? "handoff" : "needs_review", reason: detail ?? result.reason, at: now });
  return { status: "needs_review", reason: detail ?? result.reason };
}

/** Monday owner email: last week's verified results + the one next ad. Once per workspace per week (claim row first);
 *  skipped for owners who unsubscribed from Komendly emails (AdsEvent email_unsubscribed) and for paused workflows. */
export async function sendWeeklyDigests(db: Db, deps: { env?: Env; now?: () => number; send?: (m: { to: string; subject: string; text: string; html: string; headers: Record<string, string> }) => Promise<void> } = {}) {
  const env = deps.env ?? process.env; const now = (deps.now ?? Date.now)();
  if (!(await flagOn(db))) return 0;
  const thisWeek = weekStart(now); const lastWeek = thisWeek - 7 * 864e5;
  const states = await db.adsEvent.findMany({ where: { name: LIVE.STATE }, select: { workspaceId: true, props: true }, take: 500 });
  let sent = 0;
  const fmts = new Map<string, Intl.NumberFormat>();
  const fmtFor = (currency: string) => {
    let f = fmts.get(currency);
    if (!f) {
      f = new Intl.NumberFormat("en", { style: "currency", currency });
      fmts.set(currency, f);
    }
    return f;
  };
  let transport: ReturnType<typeof nodemailer.createTransport> | null = null;
  try {
    const activeStates = states.flatMap((s) => {
      const st = workflowState.safeParse(s.props);
      return s.workspaceId && st.success && st.data.status === "active" && st.data.activatedAt < thisWeek
        ? [{ ws: s.workspaceId, shopDomain: st.data.shopDomain }]
        : [];
    });
    if (!activeStates.length) return 0;
    const wsIds = [...new Set(activeStates.map((s) => s.ws))];
    const wsRows = await db.adsWorkspace.findMany({ where: { id: { in: wsIds } }, select: { id: true, ownerId: true } });
    const ownerByWs = new Map(wsRows.map((w) => [w.id, w.ownerId]));
    const ownerIds = [...new Set(wsRows.map((w) => w.ownerId))];
    const [ownerRows, unsubRows] = ownerIds.length
      ? await Promise.all([
          db.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, email: true } }),
          db.adsEvent.findMany({ where: { name: "email_unsubscribed", userId: { in: ownerIds } }, select: { userId: true } }),
        ])
      : [[], []];
    const owners = new Map(ownerRows.map((u) => [u.id, u]));
    const unsubscribed = new Set(unsubRows.map((u) => u.userId).filter((id): id is string => Boolean(id)));
    for (const { ws, shopDomain } of activeStates) {
      const ownerId = ownerByWs.get(ws);
      const owner = ownerId ? owners.get(ownerId) : undefined;
      if (!owner?.email || unsubscribed.has(owner.id)) continue;
      const claimed = await db.adsEvent.createMany({ data: [{ id: `fu-week:${ws}:${thisWeek}`, name: "follow_up_digest", workspaceId: ws, userId: owner.id, props: { week: lastWeek, at: now } }], skipDuplicates: true });
      if (!claimed.count) continue;
      const [rawRows, rawHist] = await Promise.all([
        db.adsEvent.findMany({ where: { workspaceId: ws, name: { in: [LIVE.SOURCE, LIVE.ACTION, LIVE.OUTCOME] }, createdAt: { gte: new Date(lastWeek), lt: new Date(thisWeek) } }, select: { id: true, name: true, createdAt: true, props: true }, take: 1000 }),
        db.adsEvent.findMany({ where: { workspaceId: ws, name: LIVE.SOURCE, createdAt: { gte: new Date(thisWeek - 92 * 864e5), lt: new Date(thisWeek) } }, select: { id: true, name: true, createdAt: true, props: true }, take: 3000 }),
      ]);
      const rows = rawRows.map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt.getTime(), props: r.props }));
      const sum = summarize(rows, lastWeek);
      const next = nextCreative(rows, thisWeek, `https://${shopDomain}`);
      const hist = rawHist.map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt.getTime(), props: r.props }));
      const focus = storeConstraints(hist, thisWeek)[0];
      const base = (env.LIFECYCLE_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "");
      const nf = fmtFor(sum.currency ?? "USD");
      const fmt = (m: number) => nf.format(m / 100);
      const lines = [
        sum.adOrders ? `Your Komendly ads brought ${sum.adOrders} Shopify-confirmed order${sum.adOrders === 1 ? "" : "s"} (${fmt(sum.adRevenueMinor)}).` : "No Shopify-confirmed orders came through your Komendly ads last week.",
        sum.assistOrders ? `${sum.assistOrders} order${sum.assistOrders === 1 ? "" : "s"} (${fmt(sum.matchedRevenueMinor)}) came back through Ozzy's follow-up link, confirmed by Shopify.` : null,
        sum.associatedOrders ? `${sum.associatedOrders} buyer${sum.associatedOrders === 1 ? "" : "s"} Ozzy emailed ordered again within 14 days (${fmt(sum.associatedRevenueMinor)}). That's timing only, not counted as Ozzy's result.` : null,
        `Ozzy saw ${sum.opportunities} buyer event${sum.opportunities === 1 ? "" : "s"}, sent ${sum.delivered} follow-up${sum.delivered === 1 ? "" : "s"} and stopped ${sum.stopped}.`,
        sum.needsReview ? `${sum.needsReview} item${sum.needsReview === 1 ? " needs" : "s need"} you.` : null,
        focus ? `What's holding sales back: ${focus.label.toLowerCase()}. ${focus.evidence}` : null,
        next ? `Your next ad: ${next.reason}` : "Your next ad: make a fresh version of what's selling.",
      ].filter((l): l is string => Boolean(l));
      const link = next ? `${base}/studio?${new URLSearchParams({ prompt: next.prompt })}` : `${base}/ads/app/follow-up`;
      const esc = (x: string) => x.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
      const settings = `${base}/ads/app/follow-up`;
      const text = [...lines, `Make it: ${link}`, `See everything: ${settings}`, "--", "Ozzy from Komendly", `To stop this weekly email, pause Ozzy or unsubscribe from Komendly emails: ${settings}`].join("\n\n");
      const html = `<!DOCTYPE html><html><body style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1a1530;padding:24px"><div style="max-width:560px">${lines.map((l) => `<p style="font-size:16px;line-height:1.6">${esc(l)}</p>`).join("")}<p><a href="${esc(link)}" style="display:inline-block;background:#6038c5;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">Make my next ad</a></p><p style="color:#625970;font-size:13px"><a href="${esc(settings)}" style="color:#625970">See what Ozzy did</a> · To stop this weekly email, pause Ozzy or unsubscribe from Komendly emails.</p></div></body></html>`;
      const mail = { to: owner.email, subject: sum.adOrders ? `Your ads brought ${fmt(sum.adRevenueMinor)} last week` : "Your week with Ozzy, and your next ad", text, html, headers: { "X-Komendly-Notice": "follow-up-weekly" } };
      if (deps.send) await deps.send(mail);
      else if (env.SMTP_HOST) {
        transport ??= nodemailer.createTransport({ host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: Number(env.SMTP_PORT) === 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } });
        await transport.sendMail({ from: env.SMTP_FROM || env.SMTP_USER, ...mail });
      }
      sent++;
    }
  } finally {
    transport?.close();
  }
  return sent;
}
