// Daily summary sender (once per ET day after 8am; idempotent on AdsEvent ops_agent_summary props.key).
// Dry mode records the summary but only emails it with OPS_AGENT_SUMMARY_IN_DRY=1.
import type { Prisma } from "@prisma/client";
import { NOLAN_EMAIL, OPS_ACTION_EVENT, OPS_AGENT_RUN_EVENT, OPS_MAIL_HEADER, OPS_SUMMARY_EVENT, OPS_TASK_EVENT, OPS_TASK_UPDATE_EVENT, parseTask } from "../../../src/lib/ops/agent/contract";
import { buildSummary, doneActions, etParts, summaryDue, type ActionRow } from "../../../src/lib/ops/agent/summary";
import { currentBuild } from "./build";
import type { Db } from "../db";
import type { SendMail } from "../lifecycle/mail";

const DAY = 86_400_000;
const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Open escalations: tasks whose newest agent run (this mode) escalated, still open at the source. */
export async function waitingOnNolan(db: Db, dry: boolean, openKeys: ReadonlySet<string>, now: Date): Promise<{ key: string; title: string; reason: string; since: string }[]> {
  const runs = await db.adsEvent.findMany({ where: { name: OPS_AGENT_RUN_EVENT, createdAt: { gte: new Date(now.getTime() - 30 * DAY) } }, orderBy: { createdAt: "desc" }, select: { props: true, createdAt: true } });
  const latest = new Map<string, Record<string, unknown>>();
  for (const r of runs) { const p = o(r.props); if ((p.dry === true) !== dry) continue; const k = str(p.key); if (!latest.has(k)) latest.set(k, p); }
  const tasks = await db.adsEvent.findMany({ where: { name: OPS_TASK_EVENT, createdAt: { gte: new Date(now.getTime() - 45 * DAY) } }, select: { props: true, createdAt: true } });
  const out: { key: string; title: string; reason: string; since: string }[] = [];
  for (const t of tasks) {
    const task = parseTask(t.props);
    if (!task || task.kind === "code_fix") continue;
    const run = latest.get(task.key);
    if (!run || run.status !== "escalated" || !openKeys.has(task.key)) continue;
    const esc = o(run.escalation);
    const since = task.refs.detectedAt || task.refs.receivedAt || t.createdAt.toISOString();
    out.push({ key: task.key, title: `${task.title}${task.email ? ` (${task.email})` : ""}`, reason: str(esc.reason) || str(run.summary), since: since.slice(0, 10) });
  }
  return out;
}

export async function dailySummaryTick(d: { db: Db; send: SendMail; dry: boolean; env: NodeJS.ProcessEnv; now: Date; openKeys: ReadonlySet<string> }): Promise<string | null> {
  const key = summaryDue(d.now);
  if (!key) return null;
  if (await d.db.adsEvent.findFirst({ where: { name: OPS_SUMMARY_EVENT, props: { path: ["key"], equals: key } }, select: { id: true } })) return null;
  const since = new Date(d.now.getTime() - DAY);
  const [tasks, runs, refills, updates, waiting] = await Promise.all([
    d.db.adsEvent.findMany({ where: { name: OPS_TASK_EVENT, createdAt: { gte: since } }, select: { props: true } }),
    d.db.adsEvent.findMany({ where: { name: OPS_AGENT_RUN_EVENT, createdAt: { gte: since } }, select: { props: true, createdAt: true } }),
    d.db.adsEvent.findMany({ where: { name: OPS_ACTION_EVENT, createdAt: { gte: since }, props: { path: ["tool"], equals: "requeue_ad" } }, select: { props: true, createdAt: true } }),
    d.db.adsEvent.findMany({ where: { name: OPS_TASK_UPDATE_EVENT, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, select: { props: true } }),
    waitingOnNolan(d.db, d.dry, d.openKeys, d.now),
  ]);
  // DONE: today's actions of the current build, from each task's newest run; refill re-renders once per ad.
  const build = currentBuild(d.env);
  const latestRunAt = new Map<string, Date>();
  const rows: ActionRow[] = [];
  for (const r of runs) {
    const p = o(r.props);
    if ((p.dry === true) !== d.dry) continue;
    const k = str(p.key);
    const prev = latestRunAt.get(k);
    if (!prev || r.createdAt > prev) latestRunAt.set(k, r.createdAt);
    for (const a of Array.isArray(p.actions) ? (p.actions as unknown[]) : []) {
      const x = o(a);
      rows.push({ key: k, at: r.createdAt, build: str(p.build) || null, tool: str(x.tool), ok: x.ok === true, dry: x.dry === true || d.dry, blocked: x.blocked ?? null, args: o(x.args), result: str(x.result), runAt: r.createdAt });
    }
  }
  for (const r of refills) {
    const p = o(r.props);
    if (!str(p.key).startsWith("qc:") || (p.dry === true) !== d.dry) continue;
    rows.push({ key: str(p.key), at: r.createdAt, build: str(p.build) || null, tool: "requeue_ad", ok: p.ok === true, dry: p.dry === true, blocked: p.blocked ?? null, args: o(p.args), result: str(p.result), runAt: null });
  }
  const acts = doneActions(rows, { build, now: d.now, latestRunAt }).map((r) => ({ tool: r.tool, dry: r.dry, args: r.args, result: r.result }));
  const m = buildSummary({
    dry: d.dry, dateLabel: key.slice(8),
    cameIn: tasks.map((t) => o(t.props)).filter((p) => p.kind !== "code_fix").map((p) => ({ kind: str(p.kind), title: str(p.title) })),
    actions: acts,
    coder: updates.map((u) => o(u.props)).map((p) => ({ key: str(p.key), status: str(p.status), note: str(p.note), commit: str(p.commit) || undefined })),
    waiting, adminUrl: (d.env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, ""),
  });
  const send = !d.dry || d.env.OPS_AGENT_SUMMARY_IN_DRY === "1";
  const row = await d.db.adsEvent.create({ data: { name: OPS_SUMMARY_EVENT, props: { key, dry: d.dry, sent: false, subject: m.subject, text: m.text, waiting: waiting.length, etDate: etParts(d.now).date } as unknown as Prisma.InputJsonValue } });
  if (send) {
    try {
      await d.send({ to: NOLAN_EMAIL, subject: m.subject, text: m.text, html: "", headers: { [OPS_MAIL_HEADER]: "summary" } });
      await d.db.adsEvent.update({ where: { id: row.id }, data: { props: { key, dry: d.dry, sent: true, subject: m.subject, text: m.text, waiting: waiting.length } as unknown as Prisma.InputJsonValue } });
    } catch (e) {
      await d.db.adsEvent.delete({ where: { id: row.id } }); // retry next tick
      throw e;
    }
  }
  return key;
}
