// Ozzy Ops agent intake: gathers open work into AdsEvent `ops_task` rows, deduped by props.key.
// Sources: customer email replies (email_replied, with email_needs_human context), failed-job support tickets
// (support_ticket), unhealed delivery_issue rows (grouped per run), open incidents, failed paid runs, checkout sync failures.
// A task row is updated (props.updatedAt) when new evidence arrives for the same key, which re-opens it for the agent.
import type { Prisma } from "@prisma/client";
import { AgentTaskSchema, OPS_TASK_EVENT, type AgentTask } from "../../../src/lib/ops/agent/contract";
import { isInternalEmail, isMachineSender } from "../../../src/lib/ops/agent/policy";
import type { Db } from "../db";
import { paidWorkspaceIds } from "../jobs/paid";
import { adBlocker, handledEarlier, incidentStale, stableJson, STUCK_JOB_MS } from "../../../src/lib/ops/agent/freshness";

export const INTAKE_WINDOW_DAYS = { replies: 14, tickets: 7, delivery: 3, runs: 3 } as const;
const DAY = 86_400_000;
const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const s = (v: unknown): string => (typeof v === "string" ? v : "");

export type TaskDraft = Omit<AgentTask, "createdBy"> & { createdBy?: "ops-agent" };

export interface IntakeResult { created: number; updated: number; skipped: Record<string, number>; keys: string[]; closed: { key: string; reason: string }[] }

/** Candidate tasks from the DB (pure-ish: reads only). */
export async function collectTasks(db: Db, now: Date, env: NodeJS.ProcessEnv = process.env): Promise<{ tasks: TaskDraft[]; skipped: Record<string, number>; closed: { key: string; reason: string }[] }> {
  const tasks: TaskDraft[] = [];
  const closed: { key: string; reason: string }[] = [];
  const skipped: Record<string, number> = {};
  const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  const testing = env.OPS_AGENT_TEST === "1";
  const since = (d: number) => new Date(now.getTime() - d * DAY);

  // 1) Customer replies.
  const [replies, needs, handled] = await Promise.all([
    db.adsEvent.findMany({ where: { name: "email_replied", createdAt: { gte: since(INTAKE_WINDOW_DAYS.replies) } }, orderBy: { createdAt: "asc" }, take: 300 }),
    db.adsEvent.findMany({ where: { name: "email_needs_human", createdAt: { gte: since(INTAKE_WINDOW_DAYS.replies) } }, select: { props: true } }),
    db.adsEvent.findMany({ where: { name: "email_reply_handled", createdAt: { gte: since(INTAKE_WINDOW_DAYS.replies) } }, select: { props: true } }),
  ]);
  const handledIds = new Set(handled.map((e) => s(o(e.props).emailId)));
  // Handled earlier (freshness.handledEarlier): any email we sent that person after their message (email_sent incl.
  // founder notes, auto-replies, kly outreach sends), a newer message from them, or older than 10 days.
  const senders = [...new Set(replies.map((e) => s(o(e.props).from).trim().toLowerCase()).filter(Boolean))];
  const users = senders.length ? await db.user.findMany({ where: { email: { in: senders, mode: "insensitive" } }, select: { id: true, email: true } }) : [];
  const userOf = new Map(users.map((u) => [u.email.toLowerCase(), u.id]));
  const userIds = [...new Set([...users.map((u) => u.id), ...replies.map((e) => e.userId).filter((x): x is string => Boolean(x))])];
  const [sentRows, klySends] = await Promise.all([
    userIds.length ? db.adsEvent.findMany({ where: { userId: { in: userIds }, name: { in: ["email_sent", "email_auto_replied"] } }, select: { userId: true, createdAt: true } }) : [],
    senders.length ? db.outboundSend.findMany({ where: { lead: { email: { in: senders, mode: "insensitive" } } }, select: { sentAt: true, lead: { select: { email: true } } } }).catch(() => []) : [],
  ]);
  const outByUser = new Map<string, Date[]>();
  for (const r of sentRows) if (r.userId) outByUser.set(r.userId, [...(outByUser.get(r.userId) ?? []), r.createdAt]);
  const outByEmail = new Map<string, Date[]>();
  for (const k of klySends) { const em = k.lead.email.toLowerCase(); outByEmail.set(em, [...(outByEmail.get(em) ?? []), k.sentAt]); }
  const inByEmail = new Map<string, Date[]>();
  for (const e of replies) { const f = s(o(e.props).from).trim().toLowerCase(); const at = new Date(s(o(e.props).receivedAt) || e.createdAt.toISOString()); inByEmail.set(f, [...(inByEmail.get(f) ?? []), at]); }
  const needsBy = new Map(needs.map((e) => [s(o(e.props).emailId), o(e.props)]));
  for (const e of replies) {
    const p = o(e.props);
    const emailId = s(p.emailId) || e.id;
    const from = s(p.from).trim().toLowerCase();
    const subject = s(p.subject);
    if (handledIds.has(emailId)) { skip("reply_handled_by_owner"); continue; }
    if (!from) { skip("reply_no_sender"); continue; }
    if (isInternalEmail(from) && !testing) { skip("reply_internal"); continue; }
    if (p.auto === true || isMachineSender(from, subject)) { skip("reply_machine"); continue; }
    // Replies to cold outreach (kly mailboxes) belong to kly's lead follow-up, not support.
    // (kly also reads hello@/ozzy@getkomendly.com: a kly row with no lead is a customer writing to us.)
    if (s(p.source) === "kly" && s(p.leadId)) { skip("reply_kly_outbound"); continue; }
    const receivedAt = new Date(s(p.receivedAt) || e.createdAt.toISOString());
    const uid = e.userId ?? userOf.get(from) ?? null;
    const done = handledEarlier({ receivedAt, outboundAt: [...(uid ? outByUser.get(uid) ?? [] : []), ...(outByEmail.get(from) ?? [])], laterInboundAt: inByEmail.get(from) ?? [], now });
    if (done) { skip("reply_handled_earlier"); closed.push({ key: `support:${emailId}`, reason: done }); continue; }
    const nh = needsBy.get(emailId);
    tasks.push({
      kind: "support", key: `support:${emailId}`, title: subject.slice(0, 200) || "(no subject)",
      detail: s(p.text).slice(0, 4000), severity: nh?.paying === true ? "p2" : "p3",
      email: from, userId: e.userId, workspaceId: e.workspaceId,
      refs: { eventId: e.id, emailId, receivedAt: s(p.receivedAt) || e.createdAt.toISOString(), ...(s(p.inReplyTo) ? { inReplyTo: s(p.inReplyTo) } : {}), ...(s(p.mailbox) ? { mailbox: s(p.mailbox) } : {}), ...(s(p.to) ? { to: s(p.to) } : {}), ...(nh ? { autoReplyCategory: s(nh.category) } : {}) },
    });
  }

  // 2) Failed-job support tickets (engine/src/ops/support.ts), until their run completes.
  const tickets = await db.adsEvent.findMany({ where: { name: "support_ticket", createdAt: { gte: since(INTAKE_WINDOW_DAYS.tickets) } }, take: 100 });
  const runIds = [...new Set(tickets.map((t) => s(o(t.props).runId)).filter(Boolean))];
  const runs = runIds.length ? await db.adRun.findMany({ where: { id: { in: runIds } }, select: { id: true, status: true } }) : [];
  const runOk = new Set(runs.filter((r) => r.status === "completed" || r.status === "partial").map((r) => r.id));
  for (const t of tickets) {
    const p = o(t.props);
    if (s(p.runId) && runOk.has(s(p.runId))) { skip("ticket_run_ok"); continue; }
    tasks.push({ kind: "delivery", key: `ticket:${s(p.jobId) || t.id}`, title: `Failed ${s(p.type) || "job"} for a customer`, detail: `cause: ${s(p.cause)}\n${JSON.stringify(p).slice(0, 1500)}`, severity: "p2", email: null, userId: t.userId, workspaceId: t.workspaceId, refs: { eventId: t.id, ...(s(p.jobId) ? { jobId: s(p.jobId) } : {}), ...(s(p.runId) ? { runId: s(p.runId) } : {}) } });
  }

  // 3) Unhealed delivery issues, one task per run, judged on the CURRENT state of each ad (freshness.ts): issues whose
  // ad is now ready, still in progress, or failed QC (the QC refill re-renders those) are dropped; old dead jobs whose
  // newest attempt succeeded are history, not evidence.
  const issues = await db.adsEvent.findMany({ where: { name: "delivery_issue", createdAt: { gte: since(INTAKE_WINDOW_DAYS.delivery) } }, orderBy: { createdAt: "asc" }, take: 300 });
  const healed = new Set(issues.filter((i) => o(i.props).healed === true).map((i) => s(o(i.props).key)));
  const open = issues.filter((i) => o(i.props).healed !== true && !healed.has(s(o(i.props).key)));
  const adIds = [...new Set(open.map((i) => s(o(i.props).adId)).filter(Boolean))];
  const [ads, adJobs] = adIds.length
    ? await Promise.all([
      db.ad.findMany({ where: { id: { in: adIds } }, select: { id: true, status: true, qcReport: true, _count: { select: { assets: true } } } }),
      db.adJob.findMany({ where: { adId: { in: adIds } }, select: { id: true, type: true, adId: true, status: true, lastError: true, createdAt: true } }),
    ])
    : [[], []];
  const blockerOf = new Map(ads.map((a) => [a.id, adBlocker({ id: a.id, status: a.status, files: a._count.assets, qcReport: a.qcReport }, adJobs)]));
  const byGroup = new Map<string, { i: (typeof issues)[number]; now: string }[]>();
  for (const i of open) {
    const p = o(i.props);
    const b = s(p.adId) ? blockerOf.get(s(p.adId)) : null;
    if (b && b.state !== "render") { skip(`delivery_now_${b.state}`); continue; }
    const g = s(p.runId) || i.workspaceId || s(p.key);
    byGroup.set(g, [...(byGroup.get(g) ?? []), { i, now: b ? b.detail : s(p.detail) }]);
  }
  for (const [g, list] of byGroup) {
    const first = list[0]!.i;
    const keys = [...new Set(list.map((x) => s(o(x.i.props).key)))];
    const lines = [...new Map(list.map(({ i, now: cur }) => { const p = o(i.props); const ad = s(p.adId); return [ad || s(p.key), `- ad ${ad || "-"}: NOW ${cur} (flagged as ${s(p.kind)}: ${s(p.detail).slice(0, 160)})`]; })).values()];
    tasks.push({ kind: "delivery", key: `delivery:${g}`, title: `Paid delivery issue: ${lines.length} ad${lines.length === 1 ? "" : "s"} still blocked`, detail: lines.join("\n").slice(0, 4000), severity: "p2", email: null, userId: first.userId, workspaceId: first.workspaceId, refs: { issueKeys: keys.join(",").slice(0, 1500), ...(s(o(first.props).runId) ? { runId: s(o(first.props).runId) } : {}) } });
  }

  // 4) Open incidents (latest row per incidentId).
  const inc = await db.adsEvent.findMany({ where: { name: "incident", createdAt: { gte: since(30) } }, orderBy: { createdAt: "desc" }, take: 200 });
  const seenInc = new Set<string>();
  for (const i of inc) {
    const p = o(i.props);
    const id = s(p.incidentId) || i.id;
    if (seenInc.has(id)) continue;
    seenInc.add(id);
    if (incidentStale({ status: s(p.status), lastSeenAt: s(p.lastSeenAt) || null }, now)) { skip("incident_cleared"); closed.push({ key: `incident:${id}`, reason: "incident cleared (not seen for 30 min)" }); continue; }
    // Stuck-queue incidents: judged on the LIVE queue, not the alert. Nothing stuck now = resolved.
    let live = "";
    if (/stuck\s+adjobs|stuck jobs|queue (is )?stuck/i.test(`${s(p.title)} ${s(p.key)}`)) {
      const cut = new Date(now.getTime() - STUCK_JOB_MS);
      const stuck = await db.adJob.findMany({ where: { OR: [{ status: "running", lockedAt: { lt: cut } }, { status: "queued", runAt: { lt: cut } }] }, select: { id: true, type: true, status: true }, take: 20 });
      if (!stuck.length) { skip("incident_cleared_live"); closed.push({ key: `incident:${id}`, reason: "live queue checked: nothing running or queued for over 30 min" }); continue; }
      live = `\nLIVE NOW: ${stuck.length} stuck job(s): ${stuck.map((j) => `${j.type} ${j.id} ${j.status}`).join(", ")}. The engine runner recovers stale locks itself (recoverStaleJobs); if they stay stuck, file a code_fix.`;
    }
    const sev = s(p.severity).toLowerCase();
    // Detail without timestamps: a still-firing incident must not look like new evidence every tick.
    const sigs = Array.isArray(p.signals) ? [...new Set((p.signals as unknown[]).map((x) => s(o(x).detail)))].slice(-5).map((d) => `- ${d}`) : [];
    tasks.push({ kind: "incident", key: `incident:${id}`, title: s(p.title).slice(0, 200) || id, detail: ([`type ${s(p.type)}, severity ${s(p.severity)}, detected ${s(p.detectedAt)}`, ...sigs].join("\n") + live).slice(0, 4000), severity: sev === "p1" || sev === "p2" ? sev : "p3", email: null, userId: null, workspaceId: i.workspaceId, refs: { incidentKey: s(p.key), detectedAt: s(p.detectedAt), incidentType: s(p.type) } });
  }

  // 5) Failed paid runs (paying workspaces, non-trial or trial of a paid workspace).
  const paid = await paidWorkspaceIds(db);
  if (paid.length) {
    const failed = await db.adRun.findMany({ where: { workspaceId: { in: paid }, status: "failed", updatedAt: { gte: since(INTAKE_WINDOW_DAYS.runs) }, kind: { not: "gift" } }, select: { id: true, workspaceId: true, userId: true, error: true, url: true, updatedAt: true }, take: 50 });
    for (const r of failed) tasks.push({ kind: "delivery", key: `run:${r.id}`, title: `Paid ad pack failed (${r.url})`.slice(0, 200), detail: `run ${r.id} failed at ${r.updatedAt.toISOString()}: ${r.error ?? "no error recorded"}`, severity: "p2", email: null, userId: r.userId, workspaceId: r.workspaceId, refs: { runId: r.id } });
  }

  // 6) Checkout sync failures (paid but not synced): payment kind. Test sessions are skipped.
  const sync = await db.adsEvent.findMany({ where: { name: "checkout_sync_failed", createdAt: { gte: since(7) } }, take: 50 });
  for (const e of sync) {
    const p = o(e.props);
    if (/cs_test_/.test(s(p.checkoutSessionId))) { skip("payment_test_session"); continue; }
    tasks.push({ kind: "payment", key: `payment:${s(p.checkoutSessionId) || e.id}`, title: "Checkout paid but sync failed", detail: JSON.stringify(p).slice(0, 2000), severity: "p1", email: null, userId: e.userId, workspaceId: e.workspaceId, refs: { eventId: e.id } });
  }
  return { tasks, skipped, closed };
}

/** Insert new task rows; refresh a task whose evidence changed (detail/refs differ). */
export async function upsertTasks(db: Db, drafts: TaskDraft[], now: Date): Promise<{ created: number; updated: number }> {
  let created = 0, updated = 0;
  if (!drafts.length) return { created, updated };
  const existing = await db.adsEvent.findMany({ where: { name: OPS_TASK_EVENT, createdAt: { gte: new Date(now.getTime() - 45 * DAY) } }, select: { id: true, props: true } });
  const byKey = new Map(existing.map((e) => [s(o(e.props).key), e]));
  for (const d of drafts) {
    const task = AgentTaskSchema.parse({ ...d, createdBy: "ops-agent" });
    const prev = byKey.get(task.key);
    if (!prev) {
      await db.adsEvent.create({ data: { name: OPS_TASK_EVENT, workspaceId: task.workspaceId, userId: task.userId, props: task as unknown as Prisma.InputJsonValue } });
      created++;
      continue;
    }
    const pp = o(prev.props);
    // Stable compare: jsonb reorders keys, so a plain JSON.stringify always differed and re-ran every task every tick.
    if (s(pp.detail) === task.detail && stableJson(pp.refs ?? {}) === stableJson(task.refs)) continue;
    await db.adsEvent.update({ where: { id: prev.id }, data: { props: { ...pp, ...task, updatedAt: now.toISOString() } as unknown as Prisma.InputJsonValue } });
    updated++;
  }
  return { created, updated };
}

export async function intakeTick(db: Db, now: Date, env: NodeJS.ProcessEnv = process.env): Promise<IntakeResult> {
  const { tasks, skipped, closed } = await collectTasks(db, now, env);
  const r = await upsertTasks(db, tasks, now);
  return { ...r, skipped, keys: tasks.map((t) => t.key), closed };
}
