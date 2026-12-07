// Live Ozzy follow-up (Shopify reference setup). Runs with no browser session:
//  - scheduleFollowUpSync (runner tick, 5 min): one follow_up_sync AdJob per active workflow per 5-min bucket (id-deduped).
//  - follow_up_sync: read checkouts/orders since activation, record buyer activity, queue due actions (AdJob id per
//    action key => duplicates/retries/restarts give at most one action), record verified/matched outcomes.
//  - follow_up_action: dispatchFollowUp (src/lib/follow-up/dispatch.ts) with a fresh provider check right before send,
//    a durable attempt row before any I/O (a crash mid-send goes to review, never resend), single sending path.
// Kill switch: AdsFeatureFlag sys_follow_up (EMERGENCY_FLAGS). Test mode: recipients must be allowlisted.
import nodemailer from "nodemailer";
import type { Prisma } from "@prisma/client";
import { dispatchFollowUp, type DispatchResult } from "../../../src/lib/follow-up/dispatch";
import type { DeliveryObservation, FollowUpAction } from "../../../src/lib/follow-up/policy";
import {
  actionId, actionPayload, actionProps, attemptId, customerRef, emptySync, firstHandledId, LIVE, LOOKBACK_MS, optOutId, outcomeId, outcomeProps,
  nextCreative, storeConstraints, planFromRecords, recipientAllowed, summarize, weekStart, renderFollowUp, signOptOut, snapshotFor, sourceEvents, subscriptionState, syncJobId, workflowId, workflowState,
  type ActionPayload, type ActionProps, type FreshRecord, type OrderRecord, type WorkflowState,
} from "../../../src/lib/follow-up/live";
import { clientCredentialsToken, freshCheckout, freshCustomer, readCheckouts, readOrders, readStoreName, shopifyClient, ShopifySourceError, type ShopifyClient } from "../../../src/lib/shopify/follow-up-source";
import type { Db } from "../db";
import type { ClaimedJob } from "../queue/queue";

type Env = Record<string, string | undefined>;
export type SendFn = (m: { to: string; from: string; replyTo: string | null; subject: string; text: string; html: string; headers: Record<string, string> }) => Promise<DeliveryObservation>;
export interface LiveDeps { env?: Env; now?: () => number; client?: (shop: string) => Promise<ShopifyClient>; send?: SendFn }

const MATCH_WINDOW_MS = 14 * 24 * 3_600_000;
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

export function smtpSend(env: Env): SendFn {
  const url = env.FOLLOW_UP_SMTP_URL;
  const transport = url ? nodemailer.createTransport(url)
    : env.SMTP_HOST ? nodemailer.createTransport({ host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: Number(env.SMTP_PORT) === 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } }) : null;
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
  const src = sourceEvents(ws, checkouts, orders);
  const owner = (await db.adsWorkspace.findUnique({ where: { id: ws }, select: { ownerId: true } }))?.ownerId ?? null;
  const recorded = src.length ? (await db.adsEvent.createMany({ data: src.map((r) => ({ id: r.id, name: LIVE.SOURCE, workspaceId: ws, userId: owner, props: asJson(r.props), createdAt: new Date(r.props.occurredAt) })), skipDuplicates: true })).count : 0;

  const planned = planFromRecords(ws, state, checkouts, orders, now);
  let queued = 0;
  for (const p of planned) {
    const id = actionId(p.action.key);
    const ref = customerRef(ws, p.payload.customerGid);
    const created = await db.$transaction(async (tx) => {
      const hist: ActionProps = { status: "queued", kind: p.payload.kind, ruleVersion: p.payload.ruleVersion, recordId: p.payload.recordId, customerRef: ref, dueAt: p.payload.dueAt, at: now, reason: null, receiptId: null, test: p.payload.test };
      const n = (await tx.adsEvent.createMany({ data: [{ id, name: LIVE.ACTION, workspaceId: ws, userId: owner, props: asJson(hist) }], skipDuplicates: true })).count;
      if (n) await tx.adJob.createMany({ data: [{ id, type: LIVE.ACTION_JOB, workspaceId: ws, payload: asJson(p.payload), runAt: new Date(p.payload.dueAt), maxAttempts: 1 }], skipDuplicates: true });
      return n;
    });
    queued += created;
  }
  const outcomes = await recordOutcomes(db, ws, owner, orders, now);
  await setSync(db, ws, { lastOkAt: now, failingStep: null, error: null });
  return { status: "synced", checkouts: checkouts.length, orders: orders.length, recorded, queued, outcomes };
}

/** A paid order counts as matched only when Ozzy delivered to that same buyer before the order, within 14 days. */
async function recordOutcomes(db: Db, ws: string, owner: string | null, orders: OrderRecord[], now: number) {
  let n = 0;
  for (const o of orders) {
    if (o.komendlyAdId && !o.cancelled && ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"].includes(o.financial)) {
      // Shopify recorded the buyer's visit arriving through a Komendly-tagged ad link (customerJourneySummary UTM).
      const props = outcomeProps.parse({ orderId: o.id, orderName: o.name, status: o.refundedMinor > 0 ? "refunded" : "verified_paid", matched: true, via: "komendly_ad", adId: o.komendlyAdId, actionId: null,
        matchEvidence: `Shopify order ${o.name}: the buyer's visit came from Komendly ad ${o.komendlyAdId} (utm_source=komendly)`,
        amountMinor: o.total.amountMinor, refundedMinor: o.refundedMinor, currency: o.total.currency, at: o.createdAt, test: o.test });
      await db.adsEvent.upsert({ where: { id: outcomeId(ws, o.id) }, create: { id: outcomeId(ws, o.id), name: LIVE.OUTCOME, workspaceId: ws, userId: owner, props: asJson(props), createdAt: new Date(Math.min(now, o.createdAt)) }, update: { props: asJson(props) } });
      n++;
      continue;
    }
    if (!o.customerGid || o.cancelled || !["PAID", "PARTIALLY_REFUNDED", "REFUNDED"].includes(o.financial)) continue;
    const ref = customerRef(ws, o.customerGid);
    const sent = await db.adsEvent.findMany({ where: { workspaceId: ws, name: LIVE.ACTION, AND: [{ props: { path: ["customerRef"], equals: ref } }, { props: { path: ["status"], equals: "sent" } }] }, select: { id: true, props: true }, take: 20 });
    const match = sent.map((r) => ({ id: r.id, p: actionProps.safeParse(r.props) })).filter((r) => r.p.success && r.p.data.at < o.createdAt && o.createdAt - r.p.data.at <= MATCH_WINDOW_MS)
      .sort((a, b) => (b.p.data!.at - a.p.data!.at))[0];
    if (!match) continue;
    const props = outcomeProps.parse({ orderId: o.id, orderName: o.name, status: o.refundedMinor > 0 ? "refunded" : "verified_paid", matched: true, actionId: match.id,
      matchEvidence: `Shopify order ${o.name} by the same customer ${Math.round((o.createdAt - match.p.data!.at) / 3_600_000)}h after Ozzy's email`,
      amountMinor: o.total.amountMinor, refundedMinor: o.refundedMinor, currency: o.total.currency, at: o.createdAt, test: o.test });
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
  let shop: { client: ShopifyClient; name: string } | null = null;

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
      const [state, wsRow, opt, on] = await Promise.all([loadState(db, ws), db.adsWorkspace.findUnique({ where: { id: ws }, select: { subscriptionStatus: true, suspendedAt: true } }),
        db.adsEvent.findUnique({ where: { id: optOutId(ws, ref) }, select: { id: true } }), flagOn(db)]);
      let connected: boolean | null = null;
      if (state && state.status === "active" && on) {
        try {
          const client = await (deps.client ?? defaultClient(env))(state.shopDomain);
          shop = { client, name: await readStoreName(client) };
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
      return snapshotFor(ws, action, { state, subscription: wsRow ? subscriptionState(wsRow) : "unknown", connected, optedOut: Boolean(opt), flagOn: on, fresh });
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
      const link = payload.kind === "conversion" && f.recoverUrl ? f.recoverUrl : rule.url;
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
  for (const s of states) {
    const st = workflowState.safeParse(s.props);
    const ws = s.workspaceId;
    if (!ws || !st.success || st.data.status !== "active" || st.data.activatedAt >= thisWeek) continue;
    const w = await db.adsWorkspace.findUnique({ where: { id: ws }, select: { ownerId: true } });
    const owner = w && await db.user.findUnique({ where: { id: w.ownerId }, select: { id: true, email: true } });
    if (!owner?.email) continue;
    if (await db.adsEvent.findFirst({ where: { name: "email_unsubscribed", userId: owner.id }, select: { id: true } })) continue;
    const claimed = await db.adsEvent.createMany({ data: [{ id: `fu-week:${ws}:${thisWeek}`, name: "follow_up_digest", workspaceId: ws, userId: owner.id, props: { week: lastWeek, at: now } }], skipDuplicates: true });
    if (!claimed.count) continue;
    const rows = (await db.adsEvent.findMany({ where: { workspaceId: ws, name: { in: [LIVE.SOURCE, LIVE.ACTION, LIVE.OUTCOME] }, createdAt: { gte: new Date(lastWeek), lt: new Date(thisWeek) } }, select: { id: true, name: true, createdAt: true, props: true }, take: 1000 }))
      .map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt.getTime(), props: r.props }));
    const sum = summarize(rows, lastWeek);
    const next = nextCreative(rows, thisWeek, `https://${st.data.shopDomain}`);
    const hist = (await db.adsEvent.findMany({ where: { workspaceId: ws, name: LIVE.SOURCE, createdAt: { gte: new Date(thisWeek - 92 * 864e5), lt: new Date(thisWeek) } }, select: { id: true, name: true, createdAt: true, props: true }, take: 3000 }))
      .map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt.getTime(), props: r.props }));
    const focus = storeConstraints(hist, thisWeek)[0];
    const base = (env.LIFECYCLE_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "");
    const fmt = (m: number) => new Intl.NumberFormat("en", { style: "currency", currency: sum.currency ?? "USD" }).format(m / 100);
    const lines = [
      sum.adOrders ? `Your Komendly ads brought ${sum.adOrders} Shopify-confirmed order${sum.adOrders === 1 ? "" : "s"} (${fmt(sum.adRevenueMinor)}).` : "No Shopify-confirmed orders came through your Komendly ads last week.",
      sum.matchedRevenueMinor ? `Buyers Ozzy followed up with ordered ${fmt(sum.matchedRevenueMinor)}.` : null,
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
    else if (env.SMTP_HOST) await nodemailer.createTransport({ host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: Number(env.SMTP_PORT) === 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } }).sendMail({ from: env.SMTP_FROM || env.SMTP_USER, ...mail });
    sent++;
  }
  return sent;
}
